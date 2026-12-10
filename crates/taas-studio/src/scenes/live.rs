use std::fs;
use std::path::PathBuf;
use std::time::SystemTime;

use taas_bytecode::value::Value;
use taas_vm::{compile, Vm};

#[derive(Clone)]
pub struct LiveSlider {
    pub var_name: String,
    pub label: String,
    pub value: f64,
    pub min: f64,
    pub max: f64,
    pub line_idx: usize,
}

impl LiveSlider {
    pub fn norm(&self) -> f64 {
        ((self.value - self.min) / (self.max - self.min)).clamp(0.0, 1.0)
    }
    pub fn set_norm(&mut self, t: f64) {
        self.value = self.min + t.clamp(0.0, 1.0) * (self.max - self.min);
    }
}

pub enum LiveOutput {
    Curves(Vec<Vec<f64>>),
    Heatmap(Vec<Vec<f64>>),
    Error(String),
}

pub struct LiveScript {
    pub path: PathBuf,
    pub lines: Vec<String>,
    pub sliders: Vec<LiveSlider>,
    pub last_modified: Option<SystemTime>,
}

impl LiveScript {
    pub fn load(path: PathBuf) -> Result<Self, String> {
        let mut script = Self {
            path,
            lines: Vec::new(),
            sliders: Vec::new(),
            last_modified: None,
        };
        script.reload(true)?;
        Ok(script)
    }

    pub fn check_hot_reload(&mut self) -> bool {
        let mtime = fs::metadata(&self.path).and_then(|m| m.modified()).ok();
        if mtime.is_some() && mtime != self.last_modified {
            let _ = self.reload(false);
            return true;
        }
        false
    }

    pub fn reload(&mut self, reset_values: bool) -> Result<(), String> {
        let content = fs::read_to_string(&self.path)
            .map_err(|e| format!("Файлы ааҕарга сыыһа: {}", e))?;
        self.last_modified = fs::metadata(&self.path).and_then(|m| m.modified()).ok();
        let old_vals: Vec<(String, f64)> = self
            .sliders
            .iter()
            .map(|s| (s.var_name.clone(), s.value))
            .collect();

        self.lines = content.lines().map(|l| l.to_string()).collect();
        self.sliders.clear();

        for (idx, line) in self.lines.iter().enumerate() {
            if let Some(comment_pos) = line.find("// slider") {
                let range_part = line[comment_pos + 9..].trim();
                let mut parts = range_part.split("..");
                let min = parts.next().and_then(|s| s.trim().parse::<f64>().ok());
                let max = parts.next().and_then(|s| s.trim().parse::<f64>().ok());
                let code_part = line[..comment_pos].trim();
                if let (Some(min), Some(max), Some(eq_pos)) = (min, max, code_part.find('=')) {
                    let lhs = code_part[..eq_pos].trim();
                    let var_name = lhs.split_whitespace().last().unwrap_or("x").to_string();
                    let default_val = code_part[eq_pos + 1..]
                        .trim()
                        .parse::<f64>()
                        .unwrap_or((min + max) * 0.5);
                    let value = if reset_values {
                        default_val
                    } else {
                        old_vals
                            .iter()
                            .find(|(n, _)| n == &var_name)
                            .map(|(_, v)| *v)
                            .unwrap_or(default_val)
                    };
                    self.sliders.push(LiveSlider {
                        label: var_name.to_uppercase(),
                        var_name,
                        value,
                        min,
                        max,
                        line_idx: idx,
                    });
                }
            }
        }
        Ok(())
    }

    pub fn eval(&self) -> LiveOutput {
        let mut patched = self.lines.clone();
        for sl in &self.sliders {
            patched[sl.line_idx] = format!("баар {} = {:.6}", sl.var_name, sl.value);
        }
        let src = patched.join("\n");
        let func = match compile(&src) {
            Ok(f) => f,
            Err(e) => return LiveOutput::Error(e),
        };
        let mut vm = Vm::new(true);
        let val = match vm.run(func) {
            Ok(v) => v,
            Err(e) => return LiveOutput::Error(e),
        };

        if let Value::Array(arr) = val {
            let items = arr.lock().unwrap();
            if items.is_empty() {
                return LiveOutput::Curves(Vec::new());
            }
            if matches!(items[0], Value::Array(_)) {
                let mut rows = Vec::new();
                for row in items.iter() {
                    if let Value::Array(r) = row {
                        rows.push(r.lock().unwrap().iter().filter_map(Value::as_f64).collect::<Vec<_>>());
                    }
                }
                if rows.len() <= 8 && rows.first().map(|r| r.len()).unwrap_or(0) <= 8 {
                    return LiveOutput::Heatmap(rows);
                }
                return LiveOutput::Curves(rows);
            } else {
                let curve: Vec<f64> = items.iter().filter_map(Value::as_f64).collect();
                return LiveOutput::Curves(vec![curve]);
            }
        }
        LiveOutput::Error("биэр [...] массив наада".to_string())
    }
}
