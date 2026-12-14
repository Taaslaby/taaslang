//! Cooperative callbacks with zero or one argument. Only the guest execution stack
//! moves; globals, modules, host callbacks and output stay on the same VM.
//! The caller owns the schedule and the meaning of the opaque pause tag.
use super::{CallFrame, UpvalueObj, UpvalueRef, Value, Vm};
use std::sync::Arc;

const MAX_FRAMES: usize = 128;
const MAX_SLOTS: usize = 4096;

#[derive(Default)]
pub(super) struct CallbackState {
    owner: Arc<()>,
    running: bool,
    allowed: bool,
    pub(super) tag: Option<u32>,
}

/// Neither cloneable nor serializable. Dropping this value cancels the stack.
pub struct Continuation {
    owner: Arc<()>,
    stack: Box<[Value]>,
    frames: Box<[CallFrame]>,
    captures: Vec<(usize, UpvalueRef)>,
}

pub enum Callback {
    Start(Value),
    StartWith(Value, Value),
    Resume(Continuation),
}

impl Vm {
    // Constructor initializers, module initialization and callbacks re-entered
    // through Rust have native work left after the inner VM call. Their Rust
    // stack isn't resumable, so explicitly reject suspension on those paths.
    pub(super) fn call_host(
        &mut self,
        id: usize,
        args: &[Value],
        outer: bool,
    ) -> Result<Value, String> {
        let cb = self.host_fns[id].clone();
        let allowed = self.callback.allowed;
        self.callback.allowed = self.callback.running && outer;
        let result = cb(self, args);
        self.callback.allowed = allowed;
        result
    }

    /// Request a pause just after this host call has put its result back on
    /// the operand stack. Never re-enter the VM from the pause hook itself.
    pub fn suspend_callback(&mut self, tag: u32) -> Result<(), String> {
        if !self.callback.allowed || self.callback.tag.is_some() {
            return Err(
                "Пауза недоступна в конструкторе, загрузке модуля или вложенном вызове из Rust."
                    .into(),
            );
        }
        self.callback.tag = Some(tag);
        Ok(())
    }

    /// Run one callback until return or pause. The caller supplies one shared
    /// budget for all slices in a batch, in addition to the VM's own limit.
    pub fn run_callback(
        &mut self,
        callback: Callback,
        budget: &mut u64,
    ) -> Result<Option<(Continuation, u32)>, String> {
        if !self.frames.is_empty() || !self.stack.is_empty() || self.callback.running {
            return Err("Вызов события возможен только из свободной ВМ.".into());
        }
        self.last_diagnostic = None;
        match callback {
            Callback::Start(Value::Closure(closure)) if closure.func.arity == 0 => {
                self.stack.push(Value::Closure(closure.clone()));
                self.frames.push(CallFrame {
                    closure,
                    ip: 0,
                    slot_base: 1,
                });
            }
            Callback::Start(_) => return Err("Событию нужна функция без аргументов.".into()),
            Callback::StartWith(Value::Closure(closure), arg) if closure.func.arity == 1 => {
                self.stack.push(Value::Closure(closure.clone()));
                self.stack.push(arg);
                self.frames.push(CallFrame {
                    closure,
                    ip: 0,
                    slot_base: 1,
                });
            }
            Callback::StartWith(_, _) => {
                return Err("Событию нужна функция с одним аргументом.".into())
            }
            Callback::Resume(saved) => {
                if !Arc::ptr_eq(&self.callback.owner, &saved.owner) {
                    return Err("Эта стопка принадлежит другому запуску.".into());
                }
                self.stack = saved.stack.into_vec();
                self.frames = saved.frames.into_vec();
                // Another callback may have changed a captured local in the
                // meantime. Rebind the *same* shared cell, not a stale copy.
                for (slot, cell) in saved.captures {
                    let mut guard = cell.lock().unwrap();
                    let UpvalueObj::Closed(value) = &*guard else {
                        unreachable!("parked capture must be closed")
                    };
                    self.stack[slot] = value.clone();
                    *guard = UpvalueObj::Open(slot);
                    drop(guard);
                    self.open_upvalues.push(cell);
                }
            }
        }

        let limit = self.step_limit;
        let slice = (*budget).min(limit.unwrap_or(u64::MAX));
        self.step_limit = Some(slice);
        self.steps = 0;
        self.callback.running = true;
        let mut result = self.run_until_depth(0);
        self.callback.running = false;
        self.step_limit = limit;
        if self.steps > *budget {
            result = Err("Слишком много команд в событиях за один шаг.".into());
        }
        *budget = budget.saturating_sub(self.steps);
        let tag = self.callback.tag.take();
        if let (Ok(_), Some(tag)) = (&result, tag) {
            if self.frames.len() <= MAX_FRAMES && self.stack.len() <= MAX_SLOTS {
                return Ok(Some((self.park(), tag)));
            }
            result = Err("Стопка слишком глубока для паузы.".into());
        }
        if let Err(message) = &result {
            self.capture_diagnostic(message);
            self.close_upvalues(0);
            self.frames.clear();
        }
        self.stack.clear();
        result.map(|_| None)
    }

    fn park(&mut self) -> Continuation {
        // An open upvalue is a slot index in *this* stack. While another
        // script runs, escaped closures need a normal closed cell instead.
        let mut captures = Vec::with_capacity(self.open_upvalues.len());
        for cell in self.open_upvalues.drain(..) {
            let mut guard = cell.lock().unwrap();
            let UpvalueObj::Open(slot) = *guard else {
                continue;
            };
            *guard = UpvalueObj::Closed(self.stack[slot].clone());
            drop(guard);
            captures.push((slot, cell));
        }
        Continuation {
            owner: self.callback.owner.clone(),
            stack: std::mem::take(&mut self.stack).into_boxed_slice(),
            frames: std::mem::take(&mut self.frames).into_boxed_slice(),
            captures,
        }
    }
}
