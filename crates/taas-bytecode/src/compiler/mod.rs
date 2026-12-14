use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::chunk::{Chunk, CpuType, OpCode};
use crate::value::{FunctionObj, Value};
use taas_frontend::ast::{BinaryOp, Expr, FormatPart, MatchArm, Stmt, UnaryOp};
use taas_frontend::types::{Type, TypedParam};

struct Local {
    mutable: bool,
    name: String,
    depth: usize,
    captured: bool,
    ty: Option<CpuType>,
}

struct LoopContext {
    start: usize,
    scope_depth: usize,
    breaks: Vec<usize>,
}

/// Состояние компиляции одной функции (или главной программы).
struct FnState {
    loops: Vec<LoopContext>,
    chunk: Chunk,
    locals: Vec<Local>,
    upvalues: Vec<(bool, usize)>,
    scope_depth: usize,
    is_function: bool,
    result: Option<CpuType>,
}

impl FnState {
    fn new(params: &[String], is_function: bool) -> Self {
        let depth = usize::from(is_function);
        Self {
            loops: Vec::new(),
            chunk: Chunk::default(),
            locals: params
                .iter()
                .map(|p| Local {
                    mutable: true,
                    name: p.clone(),
                    depth,
                    captured: false,
                    ty: None,
                })
                .collect(),
            upvalues: Vec::new(),
            scope_depth: depth,
            is_function,
            result: None,
        }
    }
}

pub struct Compiler {
    globals: HashMap<String, bool>,
    states: Vec<FnState>,
    line: usize,
    column: usize,
}

impl Compiler {
    pub fn compile_program(stmts: &[Stmt]) -> Result<FunctionObj, String> {
        let mut compiler = Self {
            globals: HashMap::new(),
            states: vec![FnState::new(&[], false)],
            line: 0,
            column: 0,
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
            source: None,
        })
    }

    fn cur(&mut self) -> &mut FnState {
        self.states.last_mut().expect("состояние функции")
    }

    fn emit(&mut self, op: OpCode) -> usize {
        let line = self.line;
        let column = self.column;
        let index = self.cur().chunk.emit(op, line);
        self.cur().chunk.columns[index] = column;
        index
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
        self.states[level]
            .locals
            .iter()
            .rposition(|l| l.name == name)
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

    fn check_declaration(&mut self, name: &str) -> Result<(), String> {
        let local = self.is_local_scope();
        let duplicate = if local {
            let state = self.cur();
            state
                .locals
                .iter()
                .rev()
                .take_while(|slot| slot.depth == state.scope_depth)
                .any(|slot| slot.name == name)
        } else {
            self.globals.contains_key(name)
        };
        if duplicate {
            return Err(format!(
                "Ошибка объявления ({}): имя '{}' уже объявлено в этой области; используйте присваивание",
                self.line, name
            ));
        }
        Ok(())
    }

    fn add_local(&mut self, name: &str, mutable: bool) -> Result<(), String> {
        self.check_declaration(name)?;
        let depth = self.cur().scope_depth;
        self.cur().locals.push(Local {
            mutable,
            name: name.to_string(),
            depth,
            captured: false,
            ty: None,
        });
        Ok(())
    }

    /// Значение уже на стеке: объявляет локальное или глобальное имя.
    fn define_var(&mut self, name: &str, mutable: bool) -> Result<(), String> {
        self.check_declaration(name)?;
        if self.is_local_scope() {
            self.add_local(name, mutable)?;
        } else {
            self.globals.insert(name.to_string(), mutable);
            self.emit(OpCode::DefineGlobal(name.to_string(), mutable, None));
        }
        Ok(())
    }

    fn check_assignment(&self, name: &str) -> Result<(), String> {
        let local = self
            .states
            .iter()
            .rev()
            .find_map(|state| state.locals.iter().rev().find(|local| local.name == name));
        let mutable = local
            .map(|local| local.mutable)
            .or_else(|| self.globals.get(name).copied());
        if mutable == Some(false) {
            return Err(format!(
                "Ошибка объявления ({}): имя '{}' объявлено как тыытыллабат и не допускает присваивания",
                self.line, name
            ));
        }
        Ok(())
    }

    fn store_var(&mut self, name: &str) {
        let ty = self
            .states
            .iter()
            .rev()
            .find_map(|state| state.locals.iter().rev().find(|local| local.name == name))
            .and_then(|local| local.ty);
        if let Some(ty) = ty {
            self.emit(OpCode::AssertType(ty, format!("Переменная {name}")));
        }
        self.emit(OpCode::Trace);
        let level = self.states.len() - 1;
        if let Some(slot) = self.resolve_local(level, name) {
            self.emit(OpCode::SetLocal(slot));
        } else if let Some(i) = self.resolve_upvalue(level, name) {
            self.emit(OpCode::SetUpvalue(i));
        } else {
            self.emit(OpCode::SetGlobal(name.to_owned()));
        }
        self.emit(OpCode::Pop);
    }

    /// The receiver and new component are already on the stack.
    fn store_property(&mut self, target: &Expr, property: &str) {
        if let Expr::Var(name) = target.unlocated() {
            if self.check_assignment(name).is_ok() {
                let fallback = self.emit(OpCode::JumpIfPropTargetNotVector(0));
                self.emit(OpCode::WithVectorComponent(property.to_owned()));
                self.store_var(name);
                let end = self.emit(OpCode::Jump(0));
                let fallback_start = self.code_len();
                self.patch(fallback, OpCode::JumpIfPropTargetNotVector(fallback_start));
                self.emit(OpCode::SetProp(property.to_owned()));
                self.emit(OpCode::Pop);
                let end_target = self.code_len();
                self.patch(end, OpCode::Jump(end_target));
                return;
            }
        }
        self.emit(OpCode::SetProp(property.to_owned()));
        self.emit(OpCode::Pop);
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

    fn cpu_type(&self, ty: Type) -> Result<CpuType, String> {
        CpuType::from_annotation(ty).ok_or_else(|| {
            format!(
                "Ошибка типов ({}:{}): тип {ty} пока недоступен в CPU-режиме",
                self.line, self.column
            )
        })
    }

    fn compile_annotated_function(
        &mut self,
        name: &str,
        params: &[TypedParam],
        result: Option<Type>,
        body: &[Stmt],
    ) -> Result<(), String> {
        let names = params.iter().map(|p| p.name.clone()).collect::<Vec<_>>();
        let types = params
            .iter()
            .map(|p| p.ty.map(|ty| self.cpu_type(ty)).transpose())
            .collect::<Result<Vec<_>, _>>()?;
        let result = result.map(|ty| self.cpu_type(ty)).transpose()?;
        self.compile_function_inner(name, &names, &types, result, body)
    }

    /// Компилирует тело функции и оставляет на стеке её замыкание.
    fn compile_function(
        &mut self,
        name: &str,
        params: &[String],
        body: &[Stmt],
    ) -> Result<(), String> {
        self.compile_function_inner(name, params, &[], None, body)
    }

    fn compile_function_inner(
        &mut self,
        name: &str,
        params: &[String],
        types: &[Option<CpuType>],
        result: Option<CpuType>,
        body: &[Stmt],
    ) -> Result<(), String> {
        let mut seen = HashSet::new();
        for param in params {
            if !seen.insert(param) {
                return Err(format!(
                    "Ошибка объявления ({}): параметр '{}' указан повторно",
                    self.line, param
                ));
            }
        }
        let location = (self.line, self.column);
        self.states.push(FnState::new(params, true));
        self.cur().result = result;
        for (slot, &ty) in types.iter().enumerate() {
            if let Some(ty) = ty {
                self.cur().locals[slot].ty = Some(ty);
                self.emit(OpCode::GetLocal(slot));
                self.emit(OpCode::AssertType(
                    ty,
                    format!("Параметр {} функции {name}", params[slot]),
                ));
                self.emit(OpCode::Pop);
            }
        }
        for s in body {
            self.compile_stmt(s)?;
        }
        self.emit(OpCode::Nil);
        (self.line, self.column) = location;
        self.emit_return();
        let state = self.states.pop().expect("состояние функции");
        let func = Arc::new(FunctionObj {
            name: name.to_string(),
            arity: params.len(),
            chunk: state.chunk,
            source: None,
        });
        (self.line, self.column) = location;
        let idx = self.cur().chunk.add_const(Value::Function(func));
        self.emit(OpCode::Closure(idx, state.upvalues));
        Ok(())
    }

    fn emit_return(&mut self) {
        if let Some(ty) = self.cur().result {
            self.emit(OpCode::AssertType(ty, "Возвращаемое значение".into()));
        }
        self.emit(OpCode::Return);
    }

    fn compile_loop_transfer(&mut self, is_break: bool) -> Result<(), String> {
        let Some(context) = self.cur().loops.last() else {
            let keyword = if is_break {
                "тохтоо"
            } else {
                "салҕаа"
            };
            return Err(format!(
                "Синтаксис сыыһата ({}): '{}' разрешено только внутри цикла текущей функции",
                self.line, keyword
            ));
        };
        let depth = context.scope_depth;
        let start = context.start;
        let count = self
            .cur()
            .locals
            .iter()
            .rev()
            .take_while(|local| local.depth > depth)
            .count();
        // Emit cleanup only for this control-flow path; keep lexical compiler state intact.
        // CloseUpvalue is also safe for an uncaptured slot.
        for _ in 0..count {
            self.emit(OpCode::CloseUpvalue);
        }
        if is_break {
            let jump = self.emit(OpCode::Jump(0));
            if let Some(context) = self.cur().loops.last_mut() {
                context.breaks.push(jump);
            }
        } else {
            self.emit(OpCode::Jump(start));
        }
        Ok(())
    }

    fn compile_for(
        &mut self,
        name: &str,
        value_name: Option<&str>,
        iterable: &Expr,
        body: &[Stmt],
    ) -> Result<(), String> {
        self.begin_scope();
        self.compile_expr(iterable)?;
        let pairs = value_name.is_some();
        self.emit(OpCode::IterStart(pairs));
        self.add_local(" итератор", false)?;
        let slot = self.cur().locals.len() - 1;
        let loop_start = self.code_len();
        self.emit(OpCode::GetLocal(slot));
        let exit = self.emit(OpCode::IterNext(0, pairs));
        let scope_depth = self.cur().scope_depth;
        self.cur().loops.push(LoopContext {
            start: loop_start,
            scope_depth,
            breaks: Vec::new(),
        });
        self.begin_scope();
        // Each iteration leaves one or two values for fresh local cells.
        self.add_local(name, true)?;
        if let Some(value_name) = value_name {
            self.add_local(value_name, true)?;
        }
        for statement in body {
            self.compile_stmt(statement)?;
        }
        self.end_scope();
        self.emit(OpCode::Jump(loop_start));
        let end = self.code_len();
        self.patch(exit, OpCode::IterNext(end, pairs));
        let context = self.cur().loops.pop().ok_or("Нет контекста цикла")?;
        for jump in context.breaks {
            self.patch(jump, OpCode::Jump(end));
        }
        self.end_scope();
        Ok(())
    }

    fn compile_stmt(&mut self, stmt: &Stmt) -> Result<(), String> {
        let saved = (self.line, self.column);
        let result = self.compile_stmt_inner(stmt);
        if !matches!(stmt, Stmt::Line(_) | Stmt::Position(_)) {
            (self.line, self.column) = saved;
        }
        result
    }

    fn compile_stmt_inner(&mut self, stmt: &Stmt) -> Result<(), String> {
        match stmt {
            Stmt::TypedLet {
                name,
                value,
                mutable,
                ty,
            } => {
                self.check_declaration(name)?;
                let ty = self.cpu_type(*ty)?;
                self.compile_expr(value)?;
                self.emit(OpCode::AssertType(ty, format!("Переменная {name}")));
                self.emit(OpCode::Trace);
                if self.is_local_scope() {
                    self.add_local(name, *mutable)?;
                    if let Some(local) = self.cur().locals.last_mut() {
                        local.ty = Some(ty);
                    }
                } else {
                    self.globals.insert(name.clone(), *mutable);
                    self.emit(OpCode::DefineGlobal(name.clone(), *mutable, Some(ty)));
                }
            }
            Stmt::TypedFn {
                name,
                params,
                result,
                body,
            } => {
                self.check_declaration(name)?;
                let local = self.is_local_scope();
                if local {
                    self.add_local(name, true)?;
                }
                self.compile_annotated_function(name, params, *result, body)?;
                if !local {
                    self.define_var(name, true)?;
                }
            }
            Stmt::Located { span, stmt } => {
                self.line = span.line;
                self.column = span.col;
                self.compile_stmt(stmt)?;
            }
            Stmt::For {
                name,
                value_name,
                iterable,
                body,
            } => self.compile_for(name, value_name.as_deref(), iterable, body)?,
            Stmt::Break => self.compile_loop_transfer(true)?,
            Stmt::Continue => self.compile_loop_transfer(false)?,
            Stmt::Block(stmts) => self.compile_block(stmts)?,
            Stmt::Line(line) => {
                self.line = *line;
                self.column = 0;
            }
            Stmt::Position(span) => {
                self.line = span.line;
                self.column = span.col;
            }
            Stmt::Match {
                subject,
                arms,
                default,
            } => self.compile_match(subject, arms, default.as_deref())?,
            Stmt::Import { path, alias } => {
                let binding = alias.clone().unwrap_or_else(|| {
                    let base = path.rsplit(['/', '\\']).next().unwrap_or(path);
                    base.strip_suffix(".taas").unwrap_or(base).to_string()
                });
                self.check_declaration(&binding)?;
                self.emit(OpCode::Import(path.clone()));
                self.define_var(&binding, true)?;
            }
            Stmt::Let {
                name,
                value,
                mutable,
            } => {
                self.check_declaration(name)?;
                self.compile_expr(value)?;
                self.emit(OpCode::Trace);
                self.define_var(name, *mutable)?;
            }
            Stmt::CompoundAssign { target, op, value } => {
                if let Expr::Var(name) = target.unlocated() {
                    self.compile_stmt(&Stmt::Assign {
                        name: name.clone(),
                        value: Expr::Binary {
                            left: Box::new(target.clone()),
                            op: *op,
                            right: Box::new(value.clone()),
                        },
                    })?;
                } else {
                    match target.unlocated() {
                        Expr::Index { target, index } => {
                            self.compile_expr(target)?;
                            self.compile_expr(index)?;
                            self.emit(OpCode::Dup(2));
                            self.emit(OpCode::GetIndex);
                        }
                        Expr::GetProp { target, name } => {
                            self.compile_expr(target)?;
                            self.emit(OpCode::Dup(1));
                            self.emit(OpCode::GetProp(name.clone()));
                        }
                        _ => return Err("Недопустимая цель присваивания".into()),
                    }
                    self.compile_expr(value)?;
                    self.emit(match op {
                        BinaryOp::Add => OpCode::Add,
                        BinaryOp::Sub => OpCode::Sub,
                        BinaryOp::Mul => OpCode::Mul,
                        BinaryOp::MatMul => OpCode::MatMul,
                        BinaryOp::Div => OpCode::Div,
                        BinaryOp::Mod => OpCode::Mod,
                        _ => return Err("Недопустимый оператор присваивания".into()),
                    });
                    match target.unlocated() {
                        Expr::Index { .. } => {
                            self.emit(OpCode::SetIndex);
                            self.emit(OpCode::Pop);
                        }
                        Expr::GetProp { target, name } => self.store_property(target, name),
                        _ => unreachable!(),
                    }
                }
            }
            Stmt::Assign { name, value } => {
                self.check_assignment(name)?;
                self.compile_expr(value)?;
                self.store_var(name);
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
                self.store_property(target, name);
            }
            Stmt::ClassDecl { name, methods } => {
                self.check_declaration(name)?;
                let mut method_count = 0;
                for m in methods {
                    if let Stmt::TypedFn {
                        name,
                        params,
                        result,
                        body,
                    } = m
                    {
                        self.emit_const(Value::Str(Arc::new(name.clone())));
                        self.compile_annotated_function(name, params, *result, body)?;
                        method_count += 1;
                    }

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
                self.define_var(name, true)?;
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
                let scope_depth = self.cur().scope_depth;
                self.cur().loops.push(LoopContext {
                    start: loop_start,
                    scope_depth,
                    breaks: Vec::new(),
                });
                self.compile_block(body)?;
                self.emit(OpCode::Jump(loop_start));
                let loop_end = self.code_len();
                self.patch(exit_jump, OpCode::JumpIfFalse(loop_end));
                let context = self.cur().loops.pop().ok_or("Нет контекста цикла")?;
                for jump in context.breaks {
                    self.patch(jump, OpCode::Jump(loop_end));
                }
            }
            Stmt::FnDecl { name, params, body } => {
                self.check_declaration(name)?;
                if self.is_local_scope() {
                    // Слово объявляется заранее, чтобы местная функция видела саму себя (рекурсия)
                    self.add_local(name, true)?;
                    self.compile_function(name, params, body)?;
                } else {
                    self.compile_function(name, params, body)?;
                    self.define_var(name, true)?;
                }
            }
            Stmt::Return(expr) => {
                match expr {
                    Some(e) => self.compile_expr(e)?,
                    None => {
                        self.emit(OpCode::Nil);
                    }
                }
                self.emit_return();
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
        self.add_local(" тал", true)?;
        let slot = self.cur().locals.len() - 1;

        let mut to_end = Vec::new();
        for arm in arms {
            let mut to_body = Vec::new();
            let mut to_next_arm = 0;
            for (k, pattern) in arm.patterns.iter().enumerate() {
                self.emit(OpCode::GetLocal(slot));
                self.compile_expr(pattern)?;
                let test = if matches!(pattern.unlocated(), Expr::Range { .. }) {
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
            Expr::Type(_) => {
                return Err(format!(
                    "Ошибка типов ({}:{}): конструктор типа должен быть вызван напрямую",
                    self.line, self.column
                ));
            }
            Expr::Located { span, expr } => {
                let saved = (self.line, self.column);
                self.line = span.line;
                self.column = span.col;
                let result = self.compile_expr(expr);
                (self.line, self.column) = saved;
                result?;
            }
            Expr::If {
                cond,
                then_value,
                else_value,
            } => {
                self.compile_expr(cond)?;
                let otherwise = self.emit(OpCode::JumpIfFalse(0));
                self.compile_expr(then_value)?;
                let done = self.emit(OpCode::Jump(0));
                let else_start = self.code_len();
                self.patch(otherwise, OpCode::JumpIfFalse(else_start));
                self.compile_expr(else_value)?;
                let end = self.code_len();
                self.patch(done, OpCode::Jump(end));
            }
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
            Expr::FormatString(parts) => {
                // A string accumulator uses the same Display conversion as суруй.
                // Convert each insertion before evaluating the next one (mutable values).
                self.emit_const(Value::Str(Arc::new(String::new())));
                for part in parts {
                    match part {
                        FormatPart::Literal(text) => {
                            self.emit_const(Value::Str(Arc::new(text.clone())))
                        }
                        FormatPart::Expression(expression) => self.compile_expr(expression)?,
                    }
                    self.emit(OpCode::Add);
                }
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
            Expr::Dict(entries) => {
                for (key, value) in entries {
                    self.compile_expr(key)?;
                    self.compile_expr(value)?;
                }
                self.emit(OpCode::MakeDict(entries.len()));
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
                    BinaryOp::MatMul => OpCode::MatMul,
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
            Expr::Range {
                start,
                end,
                inclusive,
            } => {
                self.compile_expr(start)?;
                self.compile_expr(end)?;
                self.emit(OpCode::MakeRange(*inclusive));
            }
            Expr::Call { callee, args } if matches!(callee.unlocated(), Expr::Type(_)) => {
                let Expr::Type(ty) = callee.unlocated() else {
                    unreachable!()
                };
                let op = OpCode::type_constructor(*ty, args.len()).map_err(|error| {
                    format!("Ошибка типов ({}:{}): {error}", self.line, self.column)
                })?;
                for value in args {
                    self.compile_expr(value)?;
                }
                self.emit(op);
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
            Expr::Fn { params, body } => {
                self.compile_function("<үлэ>", params, body)?;
            }
        }
        Ok(())
    }
}
