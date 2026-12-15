//! Only debug launch collects calls. The VM exposes the line of its
//! existing instruction, not the stack, values, objects or source text.
use super::descriptor::Command;
use std::collections::VecDeque;
use std::fmt::Write as _;
use std::sync::Arc;
use taas_frontend::diagnostic::SourceFile;
use taas_vm::Vm;

const LIMIT: usize = 64;

pub(crate) struct Trace {
    source: Arc<SourceFile>,
    calls: VecDeque<(u32, usize, &'static str)>,
    omitted: usize,
}

impl Trace {
    pub(crate) fn new(source: Arc<SourceFile>) -> Self {
        Self { source, calls: VecDeque::new(), omitted: 0 }
    }

    pub(super) fn record(&mut self, vm: &Vm, cmd: &Command, owner: Option<u32>) {
        // Installing an event is not the same thing as executing its body.
        let Some((block, _, _)) = cmd.block else { return };
        if cmd.args.iter().any(|a| a.kind.callback_arity().is_some()) {
            return;
        }
        let Some(line) = vm.current_line_in(&self.source) else { return };
        if self.calls.len() == LIMIT {
            self.calls.pop_front();
            self.omitted += 1;
        }
        self.calls.push_back((owner.unwrap_or(0), line, block));
    }

    pub(super) fn write(&mut self, out: &mut String) {
        let _ = write!(out, r#""omitted":{},"trace":["#, self.omitted);
        self.omitted = 0;
        for (i, (owner, line, block)) in self.calls.drain(..).enumerate() {
            if i != 0 { out.push(','); }
            let _ = write!(out, r#"{{"owner":{owner},"line":{line},"block":"{block}"}}"#);
        }
        out.push_str("],");
    }
}
