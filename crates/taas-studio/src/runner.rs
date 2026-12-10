use std::sync::mpsc::{channel, Receiver, Sender};
use std::thread;

use eframe::egui;

use crate::scenes::doldoc::{eval_code, EvalResult};

/// Выполняет код в отдельном потоке, чтобы интерфейс не замирал.
/// Если код меняется быстрее, чем считается, берётся только самая свежая версия.
pub struct Runner {
    jobs: Sender<(u64, String, f64)>,
    results: Receiver<(u64, EvalResult)>,
    last_id: u64,
    pending: bool,
}

impl Runner {
    pub fn new(ctx: egui::Context) -> Self {
        let (jobs, job_rx) = channel::<(u64, String, f64)>();
        let (res_tx, results) = channel();
        thread::spawn(move || {
            while let Ok(mut job) = job_rx.recv() {
                while let Ok(newer) = job_rx.try_recv() {
                    job = newer;
                }
                let res = eval_code(&job.1, job.2);
                if res_tx.send((job.0, res)).is_err() {
                    break;
                }
                ctx.request_repaint();
            }
        });
        Self {
            jobs,
            results,
            last_id: 0,
            pending: false,
        }
    }

    pub fn submit(&mut self, code: &str, time: f64) {
        self.last_id += 1;
        self.pending = true;
        let _ = self.jobs.send((self.last_id, code.to_string(), time));
    }

    /// Самый свежий готовый результат, если он появился.
    pub fn poll(&mut self) -> Option<EvalResult> {
        let mut latest = None;
        while let Ok((id, res)) = self.results.try_recv() {
            if id == self.last_id {
                self.pending = false;
            }
            latest = Some(res);
        }
        latest
    }

    pub fn busy(&self) -> bool {
        self.pending
    }
}
