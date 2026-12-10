//! DSP-ядро TaasLang: генераторы, фильтры, огибающие, эхо и спектр.
//! Сигнал — это `Vec<f64>` отсчётов в диапазоне примерно [-1, 1] с частотой [`SAMPLE_RATE`].

use std::f64::consts::PI;

/// Частота дискретизации всех сигналов, Гц.
pub const SAMPLE_RATE: f64 = 44_100.0;

/// Защита от случайной генерации часов звука (и гигабайтов памяти).
pub const MAX_SECONDS: f64 = 30.0;

fn samples_for(seconds: f64) -> usize {
    (seconds.clamp(0.0, MAX_SECONDS) * SAMPLE_RATE).round() as usize
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Waveform {
    Sine,
    Square,
    Saw,
    Triangle,
    Noise,
}

impl Waveform {
    /// 0 синус, 1 квадрат, 2 пила, 3 треугольник, 4 шум.
    pub fn from_index(i: i64) -> Option<Self> {
        Some(match i {
            0 => Self::Sine,
            1 => Self::Square,
            2 => Self::Saw,
            3 => Self::Triangle,
            4 => Self::Noise,
            _ => return None,
        })
    }
}

/// Генератор: `seconds` секунд волны частоты `freq`.
pub fn oscillator(wave: Waveform, freq: f64, seconds: f64) -> Vec<f64> {
    let n = samples_for(seconds);
    let mut seed: u32 = 0x9E37_79B9;
    (0..n)
        .map(|i| {
            let phase = (freq * i as f64 / SAMPLE_RATE).fract();
            match wave {
                Waveform::Sine => (2.0 * PI * phase).sin(),
                Waveform::Square => {
                    if phase < 0.5 {
                        1.0
                    } else {
                        -1.0
                    }
                }
                Waveform::Saw => 2.0 * phase - 1.0,
                Waveform::Triangle => 1.0 - 4.0 * (phase - 0.5).abs(),
                Waveform::Noise => {
                    // xorshift32: детерминированный шум, одинаковый при каждом запуске
                    seed ^= seed << 13;
                    seed ^= seed >> 17;
                    seed ^= seed << 5;
                    seed as f64 / u32::MAX as f64 * 2.0 - 1.0
                }
            }
        })
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FilterKind {
    LowPass,
    HighPass,
    BandPass,
}

impl FilterKind {
    /// 0 низкие частоты (LP), 1 высокие (HP), 2 полоса (BP).
    pub fn from_index(i: i64) -> Option<Self> {
        Some(match i {
            0 => Self::LowPass,
            1 => Self::HighPass,
            2 => Self::BandPass,
            _ => return None,
        })
    }
}

/// Biquad-фильтр (формулы RBJ Audio EQ Cookbook).
pub fn biquad(signal: &[f64], kind: FilterKind, freq: f64, q: f64) -> Vec<f64> {
    let freq = freq.clamp(10.0, SAMPLE_RATE * 0.49);
    let q = q.max(0.05);
    let w0 = 2.0 * PI * freq / SAMPLE_RATE;
    let (sin, cos) = w0.sin_cos();
    let alpha = sin / (2.0 * q);
    let (b0, b1, b2) = match kind {
        FilterKind::LowPass => ((1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0),
        FilterKind::HighPass => ((1.0 + cos) / 2.0, -(1.0 + cos), (1.0 + cos) / 2.0),
        FilterKind::BandPass => (alpha, 0.0, -alpha),
    };
    let (a0, a1, a2) = (1.0 + alpha, -2.0 * cos, 1.0 - alpha);
    let (b0, b1, b2, a1, a2) = (b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);

    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    signal
        .iter()
        .map(|&x| {
            let y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            (x2, x1, y2, y1) = (x1, x, y1, y);
            y
        })
        .collect()
}

/// ADSR-огибающая (секунды; `sustain` — уровень 0..1). Release заканчивается в конце сигнала.
pub fn adsr(signal: &[f64], attack: f64, decay: f64, sustain: f64, release: f64) -> Vec<f64> {
    let n = signal.len();
    let a = samples_for(attack).max(1);
    let d = samples_for(decay).max(1);
    let r = samples_for(release).max(1).min(n.max(1));
    let release_start = n.saturating_sub(r);
    let level_at = |i: usize| -> f64 {
        if i < a {
            i as f64 / a as f64
        } else if i < a + d {
            1.0 - (1.0 - sustain) * (i - a) as f64 / d as f64
        } else {
            sustain
        }
    };
    let release_from = level_at(release_start);
    signal
        .iter()
        .enumerate()
        .map(|(i, &x)| {
            let env = if i >= release_start {
                release_from * (1.0 - (i - release_start) as f64 / r as f64)
            } else {
                level_at(i)
            };
            x * env.clamp(0.0, 1.0)
        })
        .collect()
}

/// Эхо: задержка `delay` секунд, обратная связь `feedback` (0..0.95), доля эффекта `mix`.
pub fn echo(signal: &[f64], delay: f64, feedback: f64, mix: f64) -> Vec<f64> {
    let d = samples_for(delay).max(1);
    let feedback = feedback.clamp(0.0, 0.95);
    let mut wet = vec![0.0; signal.len()];
    for i in d..signal.len() {
        wet[i] = signal[i - d] + feedback * wet[i - d];
    }
    signal.iter().zip(&wet).map(|(x, w)| x + mix * w).collect()
}

/// Сумма двух сигналов (короткий дополняется тишиной).
pub fn mix(a: &[f64], b: &[f64]) -> Vec<f64> {
    (0..a.len().max(b.len()))
        .map(|i| a.get(i).unwrap_or(&0.0) + b.get(i).unwrap_or(&0.0))
        .collect()
}

pub fn gain(signal: &[f64], k: f64) -> Vec<f64> {
    signal.iter().map(|x| x * k).collect()
}

pub fn concat(a: &[f64], b: &[f64]) -> Vec<f64> {
    [a, b].concat()
}

pub fn slice(signal: &[f64], start: usize, len: usize) -> Vec<f64> {
    let start = start.min(signal.len());
    let end = start.saturating_add(len).min(signal.len());
    signal[start..end].to_vec()
}

/// Номер MIDI-ноты → частота (69 = ля первой октавы, 440 Гц).
pub fn midi_to_hz(note: f64) -> f64 {
    440.0 * 2f64.powf((note - 69.0) / 12.0)
}

/// Быстрое преобразование Фурье на месте (radix-2, длина — степень двойки).
pub fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    debug_assert!(n.is_power_of_two() && im.len() == n);
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * PI / len as f64;
        let (w_im, w_re) = ang.sin_cos();
        for start in (0..n).step_by(len) {
            let (mut cur_re, mut cur_im) = (1.0, 0.0);
            for k in 0..len / 2 {
                let (a, b) = (start + k, start + k + len / 2);
                let t_re = re[b] * cur_re - im[b] * cur_im;
                let t_im = re[b] * cur_im + im[b] * cur_re;
                re[b] = re[a] - t_re;
                im[b] = im[a] - t_im;
                re[a] += t_re;
                im[a] += t_im;
                (cur_re, cur_im) = (cur_re * w_re - cur_im * w_im, cur_re * w_im + cur_im * w_re);
            }
        }
        len <<= 1;
    }
}

/// Амплитудный спектр первых `n` отсчётов (окно Ханна), `n/2` полос, максимум = 1.
/// Полоса `k` соответствует частоте `k * SAMPLE_RATE / n`.
pub fn spectrum(signal: &[f64], n: usize) -> Vec<f64> {
    let n = n.clamp(2, 1 << 16);
    let n = if n.is_power_of_two() {
        n
    } else {
        n.next_power_of_two() >> 1
    };
    let mut re: Vec<f64> = (0..n)
        .map(|i| {
            let hann = 0.5 - 0.5 * (2.0 * PI * i as f64 / (n - 1) as f64).cos();
            signal.get(i).copied().unwrap_or(0.0) * hann
        })
        .collect();
    let mut im = vec![0.0; n];
    fft(&mut re, &mut im);
    let mags: Vec<f64> = (0..n / 2).map(|k| re[k].hypot(im[k])).collect();
    let max = mags.iter().cloned().fold(0.0, f64::max);
    if max > 0.0 {
        mags.iter().map(|m| m / max).collect()
    } else {
        mags
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rms(s: &[f64]) -> f64 {
        (s.iter().map(|x| x * x).sum::<f64>() / s.len() as f64).sqrt()
    }

    fn peak_bin(s: &[f64]) -> usize {
        s.iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map(|(i, _)| i)
            .unwrap()
    }

    #[test]
    fn oscillator_length_and_range() {
        for i in 0..5 {
            let s = oscillator(Waveform::from_index(i).unwrap(), 440.0, 0.5);
            assert_eq!(s.len(), 22_050);
            assert!(s.iter().all(|x| (-1.0..=1.0).contains(x)));
        }
        assert_eq!(oscillator(Waveform::Sine, 440.0, 1e9).len(), (MAX_SECONDS * SAMPLE_RATE) as usize);
    }

    #[test]
    fn spectrum_peaks_at_sine_frequency() {
        let n = 4096;
        let s = oscillator(Waveform::Sine, 1000.0, 0.2);
        let spec = spectrum(&s, n);
        assert_eq!(spec.len(), n / 2);
        let expected = (1000.0 * n as f64 / SAMPLE_RATE).round() as usize;
        assert!(peak_bin(&spec).abs_diff(expected) <= 1);
    }

    #[test]
    fn lowpass_cuts_high_and_keeps_low() {
        let low = oscillator(Waveform::Sine, 200.0, 0.3);
        let high = oscillator(Waveform::Sine, 8000.0, 0.3);
        let lp = |s: &[f64]| rms(&biquad(s, FilterKind::LowPass, 1000.0, 0.707)[2000..]);
        assert!(lp(&low) > 0.6);
        assert!(lp(&high) < 0.05);
        let hp = rms(&biquad(&low, FilterKind::HighPass, 4000.0, 0.707)[2000..]);
        assert!(hp < 0.05);
    }

    #[test]
    fn adsr_starts_and_ends_silent() {
        let s = oscillator(Waveform::Square, 100.0, 0.5);
        let e = adsr(&s, 0.05, 0.05, 0.5, 0.1);
        assert_eq!(e[0], 0.0);
        assert!(e.last().unwrap().abs() < 1e-3);
        let mid = e[e.len() / 2].abs();
        assert!((mid - 0.5).abs() < 1e-9);
    }

    #[test]
    fn echo_repeats_after_delay() {
        let mut s = vec![0.0; 10_000];
        s[0] = 1.0;
        let e = echo(&s, 0.1, 0.5, 1.0);
        let d = (0.1 * SAMPLE_RATE) as usize;
        assert_eq!(e[d], 1.0);
        assert_eq!(e[2 * d], 0.5);
    }

    #[test]
    fn helpers() {
        assert!((midi_to_hz(69.0) - 440.0).abs() < 1e-9);
        assert!((midi_to_hz(81.0) - 880.0).abs() < 1e-9);
        assert_eq!(mix(&[1.0, 1.0], &[0.5]), vec![1.5, 1.0]);
        assert_eq!(concat(&[1.0], &[2.0]), vec![1.0, 2.0]);
        assert_eq!(slice(&[1.0, 2.0, 3.0], 1, 10), vec![2.0, 3.0]);
        assert_eq!(gain(&[0.5], 2.0), vec![1.0]);
    }
}
