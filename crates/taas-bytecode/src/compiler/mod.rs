use std::sync::Arc;

use taas_frontend::ast::{BinaryOp, Expr, MatchArm, Stmt, UnaryOp};
use crate::chunk::{Chunk, OpCode};
use crate::value::{FunctionObj, Value};

struct Local {
    name: String,
    depth: usize,
    captured: bool,
}

/// Состояние компиляции одной функции (или главной программы).
struct FnState {
    chunk: Chunk,
    locals: Vec<Local>,
    upvalues: Vec<(bool, usize)>,
    scope_depth: usize,
    is_function: bool,
}

impl FnState {
    fn new(params: &[String], is_function: bool) -> Self {
        let depth = usize::from(is_function);
        Self {
            chunk: Chunk::default(),
            locals: params
                .iter()
                .map(|p| Local {
                    name: p.clone(),
                    depth,
                    captured: false,
                })
                .collect(),
            upvalues: Vec::new(),
            scope_depth: depth,
            is_function,
        }
    }
}

pub struct Compiler {
    states: Vec<FnState>,
    line: usize,
}

impl Compiler {
    pub fn compile_program(stmts: &[Stmt]) -> Result<FunctionObj, String> {
        let mut compiler = Self {
            states: vec![FnState::new(&[], false)],
            line: 0,
        };
        for stmt in stmts {
            compiler.compile_stmt(stmt)?;
        }
        compiler.emit(OpCode::Nil);
        compiler.emit(OpCode::Return);
        let state = compiler.states.pop().expect("главное состояние");
        Ok(FunctionObj {
            name: "<сүрүн>".to_string(),
            arity: 0,
            chunk: state.chunk,
        })
    }

    fn cur(&mut self) -> &mut FnState {
        self.states.last_mut().expect("состояние функции")
    }

    fn emit(&mut self, op: OpCode) -> usize {
        let line = self.line;
        self.cur().chunk.emit(op, line)
    }

    fn code_len(&mut self) -> usize {
        self.cur().chunk.code.len()
    }

    fn patch(&mut self, at: usize, op: OpCode) {
        self.cur().chunk.code[at] = op;
    }

    fn emit_const(&mut self, val: Value) {
        let idx = self.cur().chunk.add_const(val);
        self.emit(OpCode::Const(idx));
    }

    fn resolve_local(&self, level: usize, name: &str) -> Option<usize> {
        self.states[level].locals.iter().rposition(|l| l.name == name)
    }

    fn add_upvalue(&mut self, level: usize, is_local: bool, index: usize) -> usize {
        let ups = &mut self.states[level].upvalues;
        if let Some(i) = ups.iter().position(|&u| u == (is_local, index)) {
            return i;
        }
        ups.push((is_local, index));
        ups.len() - 1
    }

    /// Ищет слово во внешних функциях и протягивает его как захваченное.
    fn resolve_upvalue(&mut self, level: usize, name: &str) -> Option<usize> {
        if level == 0 {
            return None;
        }
        if let Some(i) = self.resolve_local(level - 1, name) {
            self.states[level - 1].locals[i].captured = true;
            return Some(self.add_upvalue(level, true, i));
        }
        let i = self.resolve_upvalue(level - 1, name)?;
        Some(self.add_upvalue(level, false, i))
    }

    fn is_local_scope(&mut self) -> bool {
        let st = self.cur();
        st.scope_depth > 0 || st.is_function
    }

    fn add_local(&mut self, name: &str) {
        let depth = self.cur().scope_depth;
        self.cur().locals.push(Local {
            name: name.to_string(),
            depth,
            captured: false,
        });
    }

    /// Значение уже на стеке: делает его локальным словом или глобальным.
    fn define_var(&mut self, name: &str) {
        if self.is_local_scope() {
            self.add_local(name);
        } else {
            self.emit(OpCode::DefineGlobal(name.to_string()));
        }
    }

    fn begin_scope(&mut self) {
        self.cur().scope_depth += 1;
    }

    fn end_scope(&mut self) {
        let st = self.cur();
        st.scope_depth -= 1;
        let depth = st.scope_depth;
        while let Some(local) = self.cur().locals.last() {
            if local.depth <= depth {
                break;
            }
            let op = if local.captured {
                OpCode::CloseUpvalue
            } else {
                OpCode::Pop
            };
            self.cur().locals.pop();
            self.emit(op);
        }
    }

    fn compile_block(&mut self, stmts: &[Stmt]) -> Result<(), String> {
        self.begin_scope();
        for stmt in stmts {
            self.compile_stmt(stmt)?;
        }
        self.end_scope();
        Ok(())
    }

    /// Компилирует тело функции и оставляет на стеке её замыкание.
    fn compile_function(&mut self, name: &str, params: &[String], body: &[Stmt]) -> Result<(), String> {
        self.states.push(FnState::new(params, true));
        for s in body {
            self.compile_stmt(s)?;
        }
        self.emit(OpCode::Nil);
        self.emit(OpCode::Return);
        let state = self.states.pop().expect("состояние функции");
        let func = Arc::new(FunctionObj {
            name: name.to_string(),
            arity: params.len(),
            chunk: state.chunk,
        });
        let idx = self.cur().chunk.add_const(Value::Function(func));
        self.emit(OpCode::Closure(idx, state.upvalues));
        Ok(())
    }

    fn compile_stmt(&mut self, stmt: &Stmt) -> Result<(), String> {
        match stmt {
            Stmt::Line(line) => self.line = *line,
            Stmt::Match {
                subject,
                arms,
                default,
            } => self.compile_match(subject, arms, default.as_deref())?,
            Stmt::Let { name, value } => {
                self.compile_expr(value)?;
                self.emit(OpCode::Trace);
                self.define_var(name);
            }
            Stmt::Assign { name, value } => {
                self.compile_expr(value)?;
                self.emit(OpCode::Trace);
                let level = self.states.len() - 1;
                if let Some(slot) = self.resolve_local(level, name) {
                    self.emit(OpCode::SetLocal(slot));
                } else if let Some(i) = self.resolve_upvalue(level, name) {
                    self.emit(OpCode::SetUpvalue(i));
                } else {
                    self.emit(OpCode::SetGlobal(name.clone()));
                }
                self.emit(OpCode::Pop);
            }
            Stmt::IndexAssign {
                target,
                index,
                value,
            } => {
                self.compile_expr(target)?;
                self.compile_expr(index)?;
                self.compile_expr(value)?;
                self.emit(OpCode::SetIndex);
                self.emit(OpCode::Pop);
            }
            Stmt::SetProp {
                target,
                name,
                value,
            } => {
                self.compile_expr(target)?;
                self.compile_expr(value)?;
                self.emit(OpCode::SetProp(name.clone()));
                self.emit(OpCode::Pop);
            }
            Stmt::ClassDecl { name, methods } => {
                let mut method_count = 0;
                for m in methods {
                    if let Stmt::FnDecl {
                        name: mname,
                        params,
                        body,
                        ..
                    } = m
                    {
                        self.emit_const(Value::Str(Arc::new(mname.clone())));
                        self.compile_function(mname, params, body)?;
                        method_count += 1;
                    }
                }
                self.emit(OpCode::DefineClass(name.clone(), method_count));
                self.define_var(name);
            }
            Stmt::If {
                cond,
                then_branch,
                else_branch,
            } => {
                self.compile_expr(cond)?;
                let jump_if_false = self.emit(OpCode::JumpIfFalse(0));
                self.compile_block(then_branch)?;
                if let Some(else_stmts) = else_branch {
                    let jump_end = self.emit(OpCode::Jump(0));
                    let else_start = self.code_len();
                    self.patch(jump_if_false, OpCode::JumpIfFalse(else_start));
                    self.compile_block(else_stmts)?;
                    let end = self.code_len();
                    self.patch(jump_end, OpCode::Jump(end));
                } else {
                    let end = self.code_len();
                    self.patch(jump_if_false, OpCode::JumpIfFalse(end));
                }
            }
            Stmt::While { cond, body } => {
                let loop_start = self.code_len();
                self.compile_expr(cond)?;
                let exit_jump = self.emit(OpCode::JumpIfFalse(0));
                self.compile_block(body)?;
                self.emit(OpCode::Jump(loop_start));
                let loop_end = self.code_len();
                self.patch(exit_jump, OpCode::JumpIfFalse(loop_end));
            }
            Stmt::FnDecl {
                name,
                visibility: _,
                params,
                body,
            } => {
                if self.is_local_scope() {
                    // Слово объявляется заранее, чтобы местная функция видела саму себя (рекурсия)
                    self.add_local(name);
                    self.compile_function(name, params, body)?;
                } else {
                    self.compile_function(name, params, body)?;
                    self.emit(OpCode::DefineGlobal(name.clone()));
                }
            }
            Stmt::Return(expr) => {
                match expr {
                    Some(e) => self.compile_expr(e)?,
                    None => {
                        self.emit(OpCode::Nil);
                    }
                }
                self.emit(OpCode::Return);
            }
            Stmt::Bury => {
                // Обряд погребения: закрывает локальные слова
            }
            Stmt::Spawn { callee, args } => {
                self.compile_expr(callee)?;
                for arg in args {
                    self.compile_expr(arg)?;
                }
                self.emit(OpCode::Spawn(args.len()));
            }
            Stmt::Expr(expr) => {
                self.compile_expr(expr)?;
                self.emit(OpCode::Pop);
            }
        }
        Ok(())
    }

    /// `тал`: значение вычисляется один раз в скрытое местное слово, затем ветки
    /// проверяются по порядку; срабатывает первая подходящая, иначе `атын`.
    fn compile_match(
        &mut self,
        subject: &Expr,
        arms: &[MatchArm],
        default: Option<&[Stmt]>,
    ) -> Result<(), String> {
        self.begin_scope();
        self.compile_expr(subject)?;
        // Пробел в имени: из кода к этому слову не обратиться
        self.add_local(" тал");
        let slot = self.cur().locals.len() - 1;

        let mut to_end = Vec::new();
        for arm in arms {
            let mut to_body = Vec::new();
            let mut to_next_arm = 0;
            for (k, pattern) in arm.patterns.iter().enumerate() {
                self.emit(OpCode::GetLocal(slot));
                self.compile_expr(pattern)?;
                let test = if matches!(pattern, Expr::Range { .. }) {
                    OpCode::In
                } else {
                    OpCode::Eq
                };
                self.emit(test);
                if k + 1 == arm.patterns.len() {
                    to_next_arm = self.emit(OpCode::JumpIfFalse(0));
                } else {
                    let skip = self.emit(OpCode::JumpIfFalse(0));
                    to_body.push(self.emit(OpCode::Jump(0)));
                    let next_pattern = self.code_len();
                    self.patch(skip, OpCode::JumpIfFalse(next_pattern));
                }
            }
            let body_start = self.code_len();
            for j in to_body {
                self.patch(j, OpCode::Jump(body_start));
            }
            self.compile_block(&arm.body)?;
            to_end.push(self.emit(OpCode::Jump(0)));
            let next_arm = self.code_len();
            self.patch(to_next_arm, OpCode::JumpIfFalse(next_arm));
        }
        if let Some(stmts) = default {
            self.compile_block(stmts)?;
        }
        let end = self.code_len();
        for j in to_end {
            self.patch(j, OpCode::Jump(end));
        }
        self.end_scope();
        Ok(())
    }

    /// `уонна` / `эбэтэр`: правая часть вычисляется, только если она нужна.
    fn compile_logical(&mut self, left: &Expr, op: BinaryOp, right: &Expr) -> Result<(), String> {
        self.compile_expr(left)?;
        let jump_if_false = self.emit(OpCode::JumpIfFalse(0));
        if op == BinaryOp::And {
            self.compile_expr(right)?;
            self.emit(OpCode::Not);
            self.emit(OpCode::Not);
            let jump_end = self.emit(OpCode::Jump(0));
            let false_branch = self.code_len();
            self.patch(jump_if_false, OpCode::JumpIfFalse(false_branch));
            self.emit(OpCode::False);
            let end = self.code_len();
            self.patch(jump_end, OpCode::Jump(end));
        } else {
            self.emit(OpCode::True);
            let jump_end = self.emit(OpCode::Jump(0));
            let right_branch = self.code_len();
            self.patch(jump_if_false, OpCode::JumpIfFalse(right_branch));
            self.compile_expr(right)?;
            self.emit(OpCode::Not);
            self.emit(OpCode::Not);
            let end = self.code_len();
            self.patch(jump_end, OpCode::Jump(end));
        }
        Ok(())
    }

    fn compile_expr(&mut self, expr: &Expr) -> Result<(), String> {
        match expr {
            Expr::Int(v) => self.emit_const(Value::Int(*v)),
            Expr::Float(v) => self.emit_const(Value::Float(*v)),
            Expr::Bool(true) => {
                self.emit(OpCode::True);
            }
            Expr::Bool(false) => {
                self.emit(OpCode::False);
            }
            Expr::Nil => {
                self.emit(OpCode::Nil);
            }
            Expr::Str(s) => self.emit_const(Value::Str(Arc::new(s.clone()))),
            Expr::Var(name) => {
                let level = self.states.len() - 1;
                if let Some(slot) = self.resolve_local(level, name) {
                    self.emit(OpCode::GetLocal(slot));
                } else if let Some(i) = self.resolve_upvalue(level, name) {
                    self.emit(OpCode::GetUpvalue(i));
                } else {
                    self.emit(OpCode::GetGlobal(name.clone()));
                }
            }
            Expr::Array(items) => {
                for item in items {
                    self.compile_expr(item)?;
                }
                self.emit(OpCode::MakeArray(items.len()));
            }
            Expr::Index { target, index } => {
                self.compile_expr(target)?;
                self.compile_expr(index)?;
                self.emit(OpCode::GetIndex);
            }
            Expr::GetProp { target, name } => {
                self.compile_expr(target)?;
                self.emit(OpCode::GetProp(name.clone()));
            }
            Expr::Unary { op, expr } => {
                self.compile_expr(expr)?;
                match op {
                    UnaryOp::Neg => self.emit(OpCode::Neg),
                    UnaryOp::Not => self.emit(OpCode::Not),
                };
            }
            Expr::Binary { left, op, right } if matches!(op, BinaryOp::And | BinaryOp::Or) => {
                self.compile_logical(left, *op, right)?;
            }
            Expr::Binary { left, op, right } => {
                self.compile_expr(left)?;
                self.compile_expr(right)?;
                let op = match op {
                    BinaryOp::Add => OpCode::Add,
                    BinaryOp::Sub => OpCode::Sub,
                    BinaryOp::Mul => OpCode::Mul,
                    BinaryOp::Div => OpCode::Div,
                    BinaryOp::Mod => OpCode::Mod,
                    BinaryOp::Eq => OpCode::Eq,
                    BinaryOp::Neq => OpCode::Neq,
                    BinaryOp::Lt => OpCode::Lt,
                    BinaryOp::LtEq => OpCode::LtEq,
                    BinaryOp::Gt => OpCode::Gt,
                    BinaryOp::GtEq => OpCode::GtEq,
                    BinaryOp::In => OpCode::In,
                    BinaryOp::And | BinaryOp::Or => unreachable!("обрабатывается compile_logical"),
                };
                self.emit(op);
            }
            Expr::Range { start, end } => {
                self.compile_expr(start)?;
                self.compile_expr(end)?;
                self.emit(OpCode::MakeRange);
            }
            Expr::Call { callee, args } => {
                self.compile_expr(callee)?;
                for arg in args {
                    self.compile_expr(arg)?;
                }
                self.emit(OpCode::Call(args.len()));
            }
            Expr::LazyCall { callee, args } => {
                self.compile_expr(callee)?;
                for arg in args {
                    self.compile_expr(arg)?;
                }
                self.emit(OpCode::MakeThunk(args.len()));
            }
            Expr::Force(inner) => {
                self.compile_expr(inner)?;
                self.emit(OpCode::Force);
            }
        }
        Ok(())
    }
}
