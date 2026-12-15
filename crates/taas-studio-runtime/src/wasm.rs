use std::cell::RefCell;

use crate::StudioRuntime;

const MAX_PAYLOAD: usize = 1_048_576;
const BAD_PAYLOAD: &str = r#"{"ok":false,"error":"Недопустимый размер запроса"}"#;

#[derive(Default)]
struct Bridge {
    runtime: StudioRuntime,
    input: Vec<u8>,
    output: String,
}

thread_local! {
    static BRIDGE: RefCell<Bridge> = RefCell::new(Bridge::default());
}

/// The Worker writes U8 bytes into the initialized input buffer before dispatch.
#[no_mangle]
pub extern "C" fn taas_input(len: usize) -> *mut u8 {
    if len > MAX_PAYLOAD {
        return std::ptr::null_mut();
    }
    BRIDGE.with(|bridge| {
        let mut bridge = bridge.borrow_mut();
        bridge.input.resize(len, 0);
        bridge.input.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn taas_dispatch(op: u32) {
    BRIDGE.with(|bridge| {
        let mut bridge = bridge.borrow_mut();
        let Bridge {
            runtime,
            input,
            output,
        } = &mut *bridge;
        *output = if op == 5 {
            runtime.install_module(input)
        } else if op == 9 {
            crate::inspect_module(input)
        } else if let Ok(text) = std::str::from_utf8(input) {
            match op {
                0 => StudioRuntime::highlight(text),
                1 => runtime.execute(text),
                2 => runtime.start(text),
                3 => runtime.step(text),
                4 => runtime.stop(),
                6 => StudioRuntime::check(text),
                7 => runtime.story_start(text),
                8 => runtime.story_next(text),
                10 => runtime.debug_start(text),
                _ => r#"{"ok":false,"error":"Неизвестная команда Studio"}"#.into(),
            }
        } else {
            BAD_PAYLOAD.into()
        };
    });
}

/// Copy output immediately; the next command can replace this buffer.
#[no_mangle]
pub extern "C" fn taas_output() -> *const u8 {
    BRIDGE.with(|bridge| bridge.borrow().output.as_ptr())
}

#[no_mangle]
pub extern "C" fn taas_output_len() -> usize {
    BRIDGE.with(|bridge| bridge.borrow().output.len())
}
