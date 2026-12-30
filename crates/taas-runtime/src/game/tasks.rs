//! Timed waits belong to one game. No threads, wall clock, JavaScript
//! timers or second interpreter: the VM yields a real continuation.
use super::{number, Scene};
use std::sync::{Arc, Mutex};
use taas_bytecode::value::Value;
use taas_vm::runtime::{Callback, Continuation, Vm};

const LOCK: &str = "Сцена недоступна";
const MAX_PENDING: usize = 256;
const STEP_BUDGET: u64 = 200_000;

struct Sleeping {
    until: u64,
    owner: u32,
    other: Option<u32>,
    is_frame: bool,
    stack: Continuation,
}

#[derive(Default)]
pub(crate) struct Tasks {
    /// Set by a host command; the VM pauses right after that command returns.
    pub(crate) wait_us: Option<u32>,
    /// Set by `о.ыйыт`: the suspended script waits for user input instead of time.
    pub(crate) ask_prompt: Option<String>,
    clock_us: u64,
    // Sorted by deadline, FIFO on ties.
    pending: Vec<Sleeping>,
    waiting_ask: Option<(String, Sleeping)>,
    budget: u64,
}

impl Tasks {
    pub(crate) fn has_pending(&self) -> bool {
        !self.pending.is_empty() || self.waiting_ask.is_some()
    }

    pub(crate) fn active_ask(&self) -> Option<&str> {
        self.waiting_ask.as_ref().map(|(q, _)| q.as_str())
    }

    pub(crate) fn clear(&mut self) {
        self.pending.clear();
        self.waiting_ask = None;
        self.wait_us = None;
        self.ask_prompt = None;
    }

    // Snapshot before resume. Even if this tick finishes a sleeping frame,
    // a new invocation must wait for the next input tick.
    pub(crate) fn frame_busy(&self, id: u32) -> bool {
        self.pending.iter().any(|e| e.is_frame && e.owner == id)
            || self
                .waiting_ask
                .as_ref()
                .is_some_and(|(_, e)| e.is_frame && e.owner == id)
    }

    /// A deleted object never resumes a paused script.
    pub(crate) fn cancel(&mut self, owner: u32) {
        self.pending.retain(|e| e.owner != owner);
        if self
            .waiting_ask
            .as_ref()
            .is_some_and(|(_, e)| e.owner == owner)
        {
            self.waiting_ask = None;
        }
    }

    pub(crate) fn advance(&mut self, elapsed_us: u32) {
        self.clock_us = self.clock_us.saturating_add(elapsed_us.into());
        self.budget = STEP_BUDGET;
    }

    fn due(&mut self) -> Option<Sleeping> {
        (self.pending.first()?.until <= self.clock_us).then(|| self.pending.remove(0))
    }

    fn take_ask(&mut self) -> Option<Sleeping> {
        self.waiting_ask.take().map(|(_, s)| s)
    }
}

pub(crate) fn wait(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    if scene.events.active.is_none() {
        return Err("Пауза работает только внутри события (старт, кадр, клик, сообщение, касание). Не ставьте её в настройку.".into());
    }
    let seconds = number(&args[0])?;
    if !(0.001..=60.0).contains(&seconds) {
        return Err("Пауза: от 0.001 до 60 секунд.".into());
    }
    scene.events.tasks.wait_us = Some((seconds * 1_000_000.0).round() as u32);
    Ok(Value::Nil)
}

pub(crate) fn ask(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    if scene.events.active.is_none() {
        return Err(
            "«Спросить и ждать» работает только внутри события (старт, клик, клавиша, сообщение)."
                .into(),
        );
    }
    let prompt: String = super::hud::display_text(&args[0])
        .chars()
        .take(160)
        .collect();
    scene.events.tasks.ask_prompt = Some(prompt);
    scene.events.tasks.wait_us = Some(0);
    Ok(Value::Nil)
}

pub(crate) fn run(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    owner: u32,
    other: Option<u32>,
    is_frame: bool,
    callback: Callback,
) -> Result<(), String> {
    let mut budget = {
        let mut scene = scene.lock().map_err(|_| LOCK)?;
        if scene.stopped || (owner != 0 && scene.objects.get(owner).is_none()) {
            return Ok(());
        }
        scene.events.active = Some(owner);
        scene.events.other = other;
        scene.events.tasks.budget
    };
    // Never hold the scene lock across VM code, including on resume.
    let result = vm.run_callback(callback, &mut budget);
    let mut scene = scene.lock().map_err(|_| LOCK)?;
    scene.events.active = None;
    scene.events.other = None;
    let stopped = std::mem::take(&mut scene.events.stop) || scene.stopped;
    let alive = owner == 0 || scene.objects.get(owner).is_some();
    let tasks = &mut scene.events.tasks;
    let ask_prompt = tasks.ask_prompt.take();
    tasks.budget = budget;
    if let Some((stack, duration_us)) = result? {
        // "Delete this object" or "Stop all" ends its script: drop the continuation.
        if stopped || !alive {
            return Ok(());
        }
        if let Some(prompt) = ask_prompt {
            tasks.waiting_ask = Some((
                prompt,
                Sleeping {
                    until: 0,
                    owner,
                    other,
                    is_frame,
                    stack,
                },
            ));
            return Ok(());
        }
        if tasks.pending.len() >= MAX_PENDING {
            return Err(format!(
                "Одновременно могут ждать не более {MAX_PENDING} стопок."
            ));
        }
        let until = tasks.clock_us.saturating_add(duration_us.into());
        let index = tasks.pending.partition_point(|entry| entry.until <= until);
        tasks.pending.insert(
            index,
            Sleeping {
                until,
                owner,
                other,
                is_frame,
                stack,
            },
        );
    }
    Ok(())
}

pub(crate) fn resume_ask(vm: &mut Vm, scene: &Arc<Mutex<Scene>>) -> Result<(), String> {
    let next = scene.lock().map_err(|_| LOCK)?.events.tasks.take_ask();
    let Some(next) = next else { return Ok(()) };
    run(
        vm,
        scene,
        next.owner,
        next.other,
        next.is_frame,
        Callback::Resume(next.stack),
    )
}

pub(crate) fn resume(vm: &mut Vm, scene: &Arc<Mutex<Scene>>) -> Result<(), String> {
    loop {
        let next = scene.lock().map_err(|_| LOCK)?.events.tasks.due();
        let Some(next) = next else { return Ok(()) };
        run(
            vm,
            scene,
            next.owner,
            next.other,
            next.is_frame,
            Callback::Resume(next.stack),
        )?;
    }
}
