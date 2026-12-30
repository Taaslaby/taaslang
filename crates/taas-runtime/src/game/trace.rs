//! Only debug launch collects calls. The VM exposes the line of its
//! existing instruction, not the stack, values, objects or source text.
use super::descriptor::Command;
use std::collections::VecDeque;
use std::fmt::Write as _;
use std::sync::Arc;
use taas_bytecode::value::Value;
use taas_frontend::diagnostic::SourceFile;
use taas_vm::Vm;

const LIMIT: usize = 64;
const VAR_LIMIT: usize = 32;
const VALUE_CHARS: usize = 40;

fn format_var(value: &Value) -> Option<String> {
    let raw = match value {
        Value::Int(n) => n.to_string(),
        Value::Float(n) => {
            if n.fract() == 0.0 && n.abs() < 1e12 {
                format!("{n:.0}")
            } else {
                format!("{n:.2}")
                    .trim_end_matches('0')
                    .trim_end_matches('.')
                    .to_string()
            }
        }
        Value::Float32(n) => format!("{n}"),
        Value::Bool(b) => (if *b { "кырдьык" } else { "сымыйа" }).into(),
        Value::Nil => "кураанах".into(),
        Value::Str(s) => format!("«{s}»"),
        Value::Array(_) | Value::Dict(_) | Value::Range(_, _, _) | Value::Handle(_) => {
            value.to_string()
        }
        _ => return None,
    };
    let mut chars = raw.chars();
    let head: String = chars.by_ref().take(VALUE_CHARS).collect();
    Some(if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    })
}

pub(crate) struct Trace {
    source: Arc<SourceFile>,
    calls: VecDeque<(u32, usize, &'static str)>,
    omitted: usize,
}

impl Trace {
    pub(crate) fn new(source: Arc<SourceFile>) -> Self {
        Self {
            source,
            calls: VecDeque::new(),
            omitted: 0,
        }
    }

    pub(super) fn record(&mut self, vm: &Vm, cmd: &Command, owner: Option<u32>) {
        // Installing an event is not the same thing as executing its body.
        let Some((block, _, _)) = cmd.block else {
            return;
        };
        if cmd.args.iter().any(|a| a.kind.callback_arity().is_some()) {
            return;
        }
        let Some(line) = vm.current_line_in(&self.source) else {
            return;
        };
        if self.calls.len() == LIMIT {
            self.calls.pop_front();
            self.omitted += 1;
        }
        self.calls.push_back((owner.unwrap_or(0), line, block));
    }

    pub(super) fn write(&mut self, vm: &Vm, out: &mut String) {
        let _ = write!(out, r#""omitted":{},"trace":["#, self.omitted);
        self.omitted = 0;
        for (i, (owner, line, block)) in self.calls.drain(..).enumerate() {
            if i != 0 {
                out.push(',');
            }
            let _ = write!(
                out,
                r#"{{"owner":{owner},"line":{line},"block":"{block}"}}"#
            );
        }
        out.push_str(r#"],"vars":["#);
        let mut count = 0;
        for (name, val) in vm.declared_global_values() {
            if count >= VAR_LIMIT {
                break;
            }
            let Some(formatted) = format_var(&val) else {
                continue;
            };
            if count != 0 {
                out.push(',');
            }
            let _ = write!(
                out,
                r#"{{"name":{},"value":{}}}"#,
                crate::json_str(&name),
                crate::json_str(&formatted)
            );
            count += 1;
        }
        out.push_str("],");
    }
}
