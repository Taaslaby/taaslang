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
    clock_us: u64,
    // Sorted by deadline, FIFO on ties.
    pending: Vec<Sleeping>,
    budget: u64,
}

impl Tasks {
    pub(crate) fn has_pending(&self) -> bool {
        !self.pending.is_empty()
    }

    // Snapshot before resume. Even if this tick finishes a sleeping frame,
    // a new invocation must wait for the next input tick.
    pub(crate) fn frame_busy(&self, id: u32) -> bool {
        self.pending.iter().any(|e| e.is_frame && e.owner == id)
    }

    /// A deleted object never resumes a paused script.
    pub(crate) fn cancel(&mut self, owner: u32) {
        self.pending.retain(|e| e.owner != owner);
    }

    pub(crate) fn advance(&mut self, elapsed_us: u32) {
        self.clock_us = self.clock_us.saturating_add(elapsed_us.into());
        self.budget = STEP_BUDGET;
    }

    fn due(&mut self) -> Option<Sleeping> {
        (self.pending.first()?.until <= self.clock_us).then(|| self.pending.remove(0))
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
        if owner != 0 && scene.objects.get(owner).is_none() {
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
    let stopped = std::mem::take(&mut scene.events.stop);
    let alive = owner == 0 || scene.objects.get(owner).is_some();
    let tasks = &mut scene.events.tasks;
    tasks.budget = budget;
    if let Some((stack, duration_us)) = result? {
        // "Delete this object" ends its script: drop the continuation.
        if stopped || !alive {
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
