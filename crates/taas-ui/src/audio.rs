//! Воспроизведение сигнала из `иһит(...)`: зацикленно, с громкостью.
//! Новый сигнал подменяет старый без остановки — позиция сохраняется, поэтому
//! при движении ползунков звук меняется вживую.

use std::sync::{Arc, Mutex};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SizedSample, StreamConfig};
use taas_dsp::SAMPLE_RATE;

struct Shared {
    buf: Arc<Vec<f32>>,
    /// Дробная позиция в `buf` (частота устройства может отличаться от 44100)
    pos: f64,
    step: f64,
    volume: f32,
    enabled: bool,
}

pub struct AudioOut {
    shared: Arc<Mutex<Shared>>,
    _stream: Option<cpal::Stream>,
    pub error: Option<String>,
}

impl AudioOut {
    pub fn new() -> Self {
        let shared = Arc::new(Mutex::new(Shared {
            buf: Arc::new(Vec::new()),
            pos: 0.0,
            step: 1.0,
            volume: 0.5,
            enabled: true,
        }));
        match open_stream(shared.clone()) {
            Ok(stream) => Self {
                shared,
                _stream: Some(stream),
                error: None,
            },
            Err(e) => Self {
                shared,
                _stream: None,
                error: Some(e),
            },
        }
    }

    /// Подменяет сигнал; `None` — тишина.
    pub fn set_buffer(&self, buf: Option<Arc<Vec<f32>>>) {
        let mut s = self.shared.lock().unwrap();
        s.buf = buf.unwrap_or_default();
        if !s.buf.is_empty() {
            s.pos %= s.buf.len() as f64;
        }
    }

    pub fn has_sound(&self) -> bool {
        !self.shared.lock().unwrap().buf.is_empty()
    }

    pub fn volume(&self) -> f32 {
        self.shared.lock().unwrap().volume
    }

    pub fn set_volume(&self, v: f32) {
        self.shared.lock().unwrap().volume = v;
    }

    pub fn enabled(&self) -> bool {
        self.shared.lock().unwrap().enabled
    }

    pub fn set_enabled(&self, on: bool) {
        self.shared.lock().unwrap().enabled = on;
    }

    /// `n` отсчётов от текущей позиции с шагом `stride` — для «голоса» на экране.
    pub fn snapshot(&self, n: usize, stride: usize) -> Vec<f32> {
        let s = self.shared.lock().unwrap();
        let len = s.buf.len();
        if len == 0 || !s.enabled {
            return vec![0.0; n];
        }
        let start = s.pos as usize;
        (0..n).map(|i| s.buf[(start + i * stride) % len]).collect()
    }
}

fn open_stream(shared: Arc<Mutex<Shared>>) -> Result<cpal::Stream, String> {
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("дорҕоон тахсар тэрил суох")?;
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let format = supported.sample_format();
    let config: StreamConfig = supported.into();
    shared.lock().unwrap().step = SAMPLE_RATE / config.sample_rate as f64;
    use cpal::SampleFormat as F;
    let stream = match format {
        F::F32 => build::<f32>(&device, config, shared),
        F::F64 => build::<f64>(&device, config, shared),
        F::I16 => build::<i16>(&device, config, shared),
        F::I32 => build::<i32>(&device, config, shared),
        F::U16 => build::<u16>(&device, config, shared),
        other => return Err(format!("формат дорҕоона өйөммөт: {other}")),
    }?;
    stream.play().map_err(|e| e.to_string())?;
    Ok(stream)
}

fn build<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: StreamConfig,
    shared: Arc<Mutex<Shared>>,
) -> Result<cpal::Stream, String> {
    let channels = config.channels as usize;
    device
        .build_output_stream(
            config,
            move |out: &mut [T], _| {
                // В звуковом потоке не ждём: если интерфейс держит замок — короткая тишина
                let Ok(mut s) = shared.try_lock() else {
                    out.fill(T::from_sample(0.0));
                    return;
                };
                let len = s.buf.len();
                for frame in out.chunks_mut(channels) {
                    let v = if s.enabled && len > 0 {
                        let x = s.buf[s.pos as usize % len] * s.volume;
                        s.pos = (s.pos + s.step) % len as f64;
                        x.clamp(-1.0, 1.0)
                    } else {
                        0.0
                    };
                    frame.fill(T::from_sample(v));
                }
            },
            |e| eprintln!("дорҕоон: {e}"),
            None,
        )
        .map_err(|e| e.to_string())
}
