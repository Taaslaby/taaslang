#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn unix_nanos() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};

    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_nanos() as u64)
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn unix_nanos() -> u64 {
    #[link(wasm_import_module = "taas_host")]
    extern "C" {
        fn now_millis() -> f64;
    }
    // The Studio Worker supplies Date.now(). No guest pointers cross this call.
    (unsafe { now_millis() } * 1_000_000.0) as u64
}
