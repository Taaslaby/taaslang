//! Read-only static analysis. Never creates a VM, calls a native, or evaluates source.
use crate::game::descriptor::{self, Kind};
use taas_bytecode::chunk::{CpuType, OpCode};
use taas_frontend::types::{ScalarType, Type, TypedParam};
mod native;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use taas_frontend::ast::{Expr, FormatPart, Stmt};
use taas_frontend::diagnostic::{Diagnostic, SourceFile};
use taas_frontend::lexer::token::Span;
use taas_studio_runtime::story;

#[derive(Clone, Copy)]
struct Arity {
    min: usize,
    max: Option<usize>,
}
impl Arity {
    fn exact(n: usize) -> Self {
        Self {
            min: n,
            max: Some(n),
        }
    }
}
#[derive(Clone)]
enum Info {
    Unknown,
    Function(Arity),
    TypedFunction(Arc<Signature>),
    GameFunction(&'static descriptor::Command),
    Value(KnownType),
    AnnotatedBinding(Type),
    Class(Arity),
    Module(Arc<BTreeMap<String, Info>>),
}

struct Signature {
    params: Vec<TypedParam>,
    result: Option<Type>,
}

#[derive(Clone, Copy)]
enum KnownType {
    Annotated(Type),
    Other(&'static str),
}

impl std::fmt::Display for KnownType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Annotated(ty) => ty.fmt(f),
            Self::Other(name) => f.write_str(name),
        }
    }
}

impl Info {
    fn typed_function(params: &[TypedParam], result: Option<Type>) -> Self {
        Self::TypedFunction(Arc::new(Signature {
            params: params.to_vec(),
            result,
        }))
    }

    fn from_annotation(ty: Type) -> Self {
        Self::Value(KnownType::Annotated(ty))
    }

    fn into_value(self) -> Self {
        match self {
            Self::AnnotatedBinding(ty) => Self::from_annotation(ty),
            info => info,
        }
    }

    fn known_type(&self) -> Option<KnownType> {
        match self {
            Self::Unknown => None,
            Self::Value(ty) => Some(*ty),
            Self::AnnotatedBinding(ty) => Some(KnownType::Annotated(*ty)),
            Self::Function(_) | Self::TypedFunction(_) | Self::GameFunction(_) => {
                Some(KnownType::Other("функция"))
            }
            Self::Class(_) => Some(KnownType::Other("класс")),
            Self::Module(_) => Some(KnownType::Other("модуль")),
        }
    }
}

#[derive(Default, PartialEq, Eq)]
pub enum Profile {
    #[default]
    Plain,
    Game,
    Story,
}

#[derive(Default)]
struct Loader {
    profile: Profile,
    compiled: Option<(String, Info)>,
    cache: HashMap<PathBuf, Info>,
    visiting: HashSet<PathBuf>,
}
impl Loader {
    fn file(&mut self, path: &Path) -> Result<Info, String> {
        let path = fs::canonicalize(path)
            .map_err(|e| format!("Ошибка проверки {}: {e}", path.display()))?;
        if let Some(info) = self.cache.get(&path) {
            return Ok(info.clone());
        }
        if self.visiting.len() >= 128 {
            return Err("Ошибка: цепочка импортов превышает 128 файлов".into());
        }
        if !self.visiting.insert(path.clone()) {
            return Err(format!("Ошибка: циклический импорт {}", path.display()));
        }
        let result: Result<Info, String> = (|| {
            let text = fs::read_to_string(&path)
                .map_err(|e| format!("Ошибка чтения {}: {e}", path.display()))?;
            let source = Arc::new(SourceFile {
                name: path.to_string_lossy().into_owned(),
                text,
            });
            let parse_error =
                |error: String| Diagnostic::from_message(source.clone(), &error).render();
            let statements = taas_frontend::parse_source(&source.text).map_err(parse_error)?;
            taas_bytecode::compiler::Compiler::compile_program(&statements).map_err(parse_error)?;
            let mut analyzer = Analyzer {
                loader: self,
                source,
                base: path.parent().unwrap_or(Path::new(".")).to_path_buf(),
                scopes: vec![BTreeMap::new()],
                globals: BTreeMap::new(),
                builtins: native::globals(),
                assigned: assigned_names(&statements),
                return_types: Vec::new(),
                at: Span { line: 1, col: 1 },
            };
            analyzer.predeclare(&statements)?;
            analyzer.statements(&statements)?;
            // Only the entry file has a known game context. Warnings are
            // advisory and never change the result of a successful check.
            if analyzer.loader.profile == Profile::Game && analyzer.loader.visiting.len() == 1 {
                for warning in taas_studio_runtime::game::touch_lint::warnings(&statements) {
                    eprintln!(
                        "{}:{}:{}: Предупреждение: {}",
                        analyzer.source.name, warning.at.line, warning.at.col, warning.message
                    );
                }
            }
            Ok(Info::Module(Arc::new(analyzer.scopes.remove(0))))
        })();
        self.visiting.remove(&path);
        let info = result?;
        self.cache.insert(path, info.clone());
        Ok(info)
    }
}

struct Analyzer<'a> {
    loader: &'a mut Loader,
    source: Arc<SourceFile>,
    base: PathBuf,
    scopes: Vec<BTreeMap<String, Info>>,
    globals: BTreeMap<String, Info>,
    builtins: BTreeMap<String, Info>,
    assigned: HashSet<String>,
    return_types: Vec<Option<Type>>,
    at: Span,
}
impl Analyzer<'_> {
    fn error(&self, message: impl Into<String>) -> String {
        Diagnostic {
            source: self.source.clone(),
            message: message.into(),
            line: Some(self.at.line),
            column: Some(self.at.col),
            frames: Vec::new(),
        }
        .render()
    }
    fn weak(&self, name: &str, info: Info) -> Info {
        if self.assigned.contains(name) {
            Info::Unknown
        } else {
            info
        }
    }
    fn bind(&mut self, name: &str, info: Info) {
        let info = if matches!(info, Info::AnnotatedBinding(_)) {
            info
        } else {
            self.weak(name, info)
        };
        if let Some(scope) = self.scopes.last_mut() {
            scope.insert(name.to_string(), info);
        }
    }
    fn lookup(&self, name: &str) -> Option<Info> {
        for (index, scope) in self.scopes.iter().enumerate().rev() {
            if index == 0 && !self.return_types.is_empty() {
                if let Some(info) = self.globals.get(name) {
                    return Some(info.clone());
                }
            }
            if let Some(info) = scope.get(name) {
                return Some(info.clone());
            }
        }
        self.builtins.get(name).cloned()
    }
    fn require(&self, name: &str) -> Result<Info, String> {
        if let Some(info) = self.lookup(name) {
            return Ok(info);
        }
        let mut candidates: BTreeSet<String> = self.builtins.keys().cloned().collect();
        for scope in &self.scopes {
            candidates.extend(scope.keys().cloned());
        }
        if !self.return_types.is_empty() {
            candidates.extend(self.globals.keys().cloned());
        }
        let suggestion = suggest(name, candidates.iter().map(String::as_str));
        let mut message = format!("Имя «{name}» не объявлено.");
        if let Some(suggestion) = suggestion {
            message.push_str(&format!(" Возможно, имелось в виду «{suggestion}»?"));
        }
        Err(self.error(message))
    }
    fn import(&mut self, spec: &str) -> Result<Info, String> {
        if self.loader.profile == Profile::Story && spec == story::NAME {
            let exports = story::COMMANDS
                .into_iter()
                .map(|(name, arity)| (name.to_owned(), Info::Function(Arity::exact(arity))))
                .collect();
            return Ok(Info::Module(Arc::new(exports)));
        }
        if self.loader.profile == Profile::Game {
            if let Some(exports) = descriptor::bindings(spec) {
                return Ok(Info::Module(Arc::new(
                    exports
                        .map(|(name, cmd)| (name.to_owned(), Info::GameFunction(cmd)))
                        .collect(),
                )));
            }
        }
        if let Some(info) = native::module(spec) {
            return Ok(info);
        }
        if let Some(info) = library_module(spec) {
            return Ok(info);
        }
        if let Some((name, info)) = &self.loader.compiled {
            if spec == name {
                return Ok(info.clone());
            }
            return Err(self.error(format!("Модуль «{spec}» не подключён")));
        }
        let path = taas_vm::runtime::resolve_module_path(Some(&self.base), spec)
            .ok_or_else(|| self.error(format!("Модуль «{spec}» не найден")))?;
        let path = fs::canonicalize(path)
            .map_err(|e| self.error(format!("Не удалось найти модуль «{spec}»: {e}")))?;
        if self.loader.visiting.contains(&path) {
            return Err(self.error(format!("Циклический импорт: {}", path.display())));
        }
        self.loader.file(&path)
    }
    fn predeclare(&mut self, statements: &[Stmt]) -> Result<(), String> {
        for statement in statements {
            let (statement, at) = bare(statement, self.at);
            self.at = at;
            match statement {
                Stmt::Position(span) => self.at = *span,
                Stmt::Line(line) => {
                    self.at = Span {
                        line: *line,
                        col: 1,
                    }
                }
                Stmt::Let { name, value, .. } => {
                    let info = match value.unlocated() {
                        Expr::Fn { params, .. } => Info::Function(Arity::exact(params.len())),
                        _ => Info::Unknown,
                    };
                    self.globals.insert(name.clone(), self.weak(name, info));
                }
                Stmt::FnDecl { name, params, .. } => {
                    self.globals.insert(
                        name.clone(),
                        self.weak(name, Info::Function(Arity::exact(params.len()))),
                    );
                }
                Stmt::TypedLet { name, ty, .. } => {
                    self.globals
                        .insert(name.clone(), Info::AnnotatedBinding(*ty));
                }
                Stmt::TypedFn {
                    name,
                    params,
                    result,
                    ..
                } => {
                    self.globals.insert(
                        name.clone(),
                        self.weak(name, Info::typed_function(params, *result)),
                    );
                }
                Stmt::ClassDecl { name, methods } => {
                    self.globals
                        .insert(name.clone(), self.weak(name, class_info(methods)));
                }
                Stmt::Import { path, alias } => {
                    let name = import_name(path, alias.as_deref());
                    let info = self.import(path)?;
                    self.globals.insert(name.clone(), self.weak(&name, info));
                }
                _ => {}
            }
        }
        self.at = Span { line: 1, col: 1 };
        Ok(())
    }
    fn statements(&mut self, statements: &[Stmt]) -> Result<(), String> {
        for statement in statements {
            self.statement(statement)?;
        }
        Ok(())
    }
    fn block(&mut self, statements: &[Stmt]) -> Result<(), String> {
        self.scopes.push(BTreeMap::new());
        let result = self.statements(statements);
        self.scopes.pop();
        result
    }
    fn function(&mut self, params: &[String], body: &[Stmt]) -> Result<(), String> {
        let scope = params
            .iter()
            .map(|name| (name.clone(), Info::Unknown))
            .collect();
        self.function_scope(scope, None, body)
    }

    fn function_scope(
        &mut self,
        scope: BTreeMap<String, Info>,
        return_type: Option<Type>,
        body: &[Stmt],
    ) -> Result<(), String> {
        self.return_types.push(return_type);
        self.scopes.push(scope);
        let at = self.at;
        let result = self.statements(body);
        self.at = at;
        self.scopes.pop();
        self.return_types.pop();
        result
    }
    fn cpu_type(&self, ty: Type) -> Result<(), String> {
        CpuType::from_annotation(ty)
            .map(|_| ())
            .ok_or_else(|| self.error(format!("Тип {ty} пока недоступен в CPU-режиме")))
    }

    fn typed_function(
        &mut self,
        params: &[TypedParam],
        result: Option<Type>,
        body: &[Stmt],
    ) -> Result<(), String> {
        for ty in params.iter().filter_map(|p| p.ty).chain(result) {
            self.cpu_type(ty)?;
        }
        let scope = params
            .iter()
            .map(|p| {
                (
                    p.name.clone(),
                    p.ty.map_or(Info::Unknown, Info::AnnotatedBinding),
                )
            })
            .collect();
        self.function_scope(scope, result, body)
    }

    fn statement(&mut self, statement: &Stmt) -> Result<(), String> {
        let saved = self.at;
        let (statement, at) = bare(statement, self.at);
        self.at = at;
        match statement {
            Stmt::TypedLet {
                name, value, ty, ..
            } => {
                self.cpu_type(*ty)?;
                let actual = self.expression(value)?;
                self.expect_known_type(
                    Some(value),
                    &actual,
                    *ty,
                    format_args!("Переменная «{name}»"),
                )?;
                self.bind(name, Info::AnnotatedBinding(*ty));
            }
            Stmt::TypedFn {
                name,
                params,
                result,
                body,
            } => {
                self.bind(name, Info::typed_function(params, *result));
                self.typed_function(params, *result, body)?;
            }
            Stmt::Position(span) => self.at = *span,
            Stmt::Line(line) => {
                self.at = Span {
                    line: *line,
                    col: 1,
                }
            }
            Stmt::Located { .. } => unreachable!("bare strips location wrappers"),
            Stmt::Let { name, value, .. } => {
                let info = self.expression(value)?;
                self.bind(name, info);
            }
            Stmt::FnDecl { name, params, body } => {
                self.bind(name, Info::Function(Arity::exact(params.len())));
                self.function(params, body)?;
            }
            Stmt::ClassDecl { name, methods } => {
                self.bind(name, class_info(methods));
                for method in methods {
                    match bare(method, self.at).0 {
                        Stmt::FnDecl { params, body, .. } => self.function(params, body)?,
                        Stmt::TypedFn {
                            params,
                            result,
                            body,
                            ..
                        } => self.typed_function(params, *result, body)?,
                        _ => {}
                    }
                }
            }
            Stmt::Import { path, alias } => {
                let info = self.import(path)?;
                self.bind(&import_name(path, alias.as_deref()), info);
            }
            Stmt::Assign { name, value } => {
                let binding = self.require(name)?;
                let actual = self.expression(value)?;
                if let Info::AnnotatedBinding(expected) = binding {
                    self.expect_known_type(
                        Some(value),
                        &actual,
                        expected,
                        format_args!("Переменная «{name}»"),
                    )?;
                }
            }
            Stmt::CompoundAssign { target, value, .. } => {
                self.expression(target)?;
                self.expression(value)?;
            }
            Stmt::IndexAssign {
                target,
                index,
                value,
            } => {
                self.expression(target)?;
                self.expression(index)?;
                self.expression(value)?;
            }
            Stmt::SetProp { target, value, .. } => {
                self.expression(target)?;
                self.expression(value)?;
            }
            Stmt::If {
                cond,
                then_branch,
                else_branch,
            } => {
                self.expression(cond)?;
                self.block(then_branch)?;
                if let Some(branch) = else_branch {
                    self.block(branch)?;
                }
            }
            Stmt::While { cond, body } => {
                self.expression(cond)?;
                self.block(body)?;
            }
            Stmt::For {
                name,
                value_name,
                iterable,
                body,
            } => {
                self.expression(iterable)?;
                self.scopes.push(BTreeMap::new());
                self.bind(name, Info::Unknown);
                if let Some(name) = value_name {
                    self.bind(name, Info::Unknown);
                }
                let result = self.statements(body);
                self.scopes.pop();
                result?;
            }
            Stmt::Block(body) => self.block(body)?,
            Stmt::Match {
                subject,
                arms,
                default,
            } => {
                self.expression(subject)?;
                for arm in arms {
                    for pattern in &arm.patterns {
                        self.expression(pattern)?;
                    }
                    self.block(&arm.body)?;
                }
                if let Some(body) = default {
                    self.block(body)?;
                }
            }
            Stmt::Spawn { callee, args } => {
                self.call(callee, args)?;
            }
            Stmt::Expr(expr) => {
                self.expression(expr)?;
            }
            Stmt::Return(value) => {
                let actual = match value {
                    Some(expr) => self.expression(expr)?,
                    None => Info::Value(KnownType::Other("пустое значение")),
                };
                if let Some(Some(expected)) = self.return_types.last() {
                    self.expect_known_type(
                        value.as_ref(),
                        &actual,
                        *expected,
                        "Возвращаемое значение",
                    )?;
                }
            }
            Stmt::Break | Stmt::Continue => {}
        }
        if !matches!(statement, Stmt::Position(_) | Stmt::Line(_)) {
            self.at = saved;
        }
        Ok(())
    }
    fn expect_known_type(
        &mut self,
        expression: Option<&Expr>,
        info: &Info,
        expected: Type,
        context: impl std::fmt::Display,
    ) -> Result<(), String> {
        let Some(actual) = info.known_type() else {
            return Ok(());
        };
        if matches!(actual, KnownType::Annotated(ty) if ty == expected) {
            return Ok(());
        }
        let saved = self.at;
        if let Some(Expr::Located { span, .. }) = expression {
            self.at = *span;
        }
        let error = self.error(format!("{context} ожидает {expected}, получено {actual}"));
        self.at = saved;
        Err(error)
    }

    fn call(&mut self, callee: &Expr, args: &[Expr]) -> Result<Info, String> {
        let info = self.expression(callee)?;
        let arguments = args
            .iter()
            .map(|arg| self.expression(arg))
            .collect::<Result<Vec<_>, _>>()?;
        let arity = match &info {
            Info::Function(arity) | Info::Class(arity) => Some(*arity),
            Info::TypedFunction(sig) => Some(Arity::exact(sig.params.len())),
            Info::GameFunction(cmd) => Some(Arity::exact(cmd.args.len())),
            _ => None,
        };
        if let Some(arity) = arity {
            if args.len() < arity.min || arity.max.is_some_and(|max| args.len() > max) {
                let expected = match arity.max {
                    Some(max) if max == arity.min => max.to_string(),
                    Some(max) => format!("{}..{max}", arity.min),
                    None => format!("не менее {}", arity.min),
                };
                return Err(self.error(format!(
                    "Неверное число аргументов: ожидается {expected}, передано {}",
                    args.len()
                )));
            }
        }
        if let Info::GameFunction(cmd) = info {
            for (param, arg) in cmd.args.iter().zip(&arguments) {
                let Some(actual) = arg.known_type() else {
                    continue;
                };
                let valid = match param.kind {
                    Kind::Number => matches!(
                        actual,
                        KnownType::Annotated(Type::Scalar(
                            ScalarType::I32
                                | ScalarType::I64
                                | ScalarType::U32
                                | ScalarType::F32
                                | ScalarType::F64
                        ))
                    ),
                    Kind::Text => matches!(actual, KnownType::Other("строка")),
                    Kind::Boolean => {
                        matches!(actual, KnownType::Annotated(Type::Scalar(ScalarType::Bool)))
                    }
                    Kind::Integer | Kind::Object => {
                        matches!(actual, KnownType::Annotated(Type::Scalar(ScalarType::I64)))
                    }
                    Kind::Target => matches!(
                        actual,
                        KnownType::Annotated(Type::Scalar(ScalarType::I64))
                            | KnownType::Other("строка")
                    ),
                    Kind::Handle => true,
                    Kind::Callback | Kind::FrameCallback => {
                        let n = param.kind.callback_arity().unwrap();
                        match arg {
                            Info::TypedFunction(sig) => sig.params.len() == n,
                            Info::Function(arity) => arity.min == n && arity.max == Some(n),
                            _ => false,
                        }
                    }
                    Kind::Void => false,
                };
                if !valid {
                    if param.kind == Kind::FrameCallback {
                        return Err(self.error(format!(
                            "{}: у обработчика кадра нужен один параметр dt",
                            cmd.name
                        )));
                    }
                    return Err(self.error(format!(
                        "{}: для {} ожидается тип {}, получено {actual}",
                        cmd.name,
                        param.slot,
                        param.kind.name()
                    )));
                }
            }
            return Ok(match cmd.result {
                Kind::Integer => Info::from_annotation(Type::Scalar(ScalarType::I64)),
                Kind::Boolean => Info::from_annotation(Type::Scalar(ScalarType::Bool)),
                Kind::Text => Info::Value(KnownType::Other("строка")),
                Kind::Void => Info::Value(KnownType::Other("пустое значение")),
                Kind::Number
                | Kind::Object
                | Kind::Target
                | Kind::Handle
                | Kind::Callback
                | Kind::FrameCallback => Info::Unknown,
            });
        }
        if let Info::TypedFunction(signature) = info {
            for ((param, argument), actual) in signature.params.iter().zip(args).zip(arguments) {
                if let Some(expected) = param.ty {
                    self.expect_known_type(
                        Some(argument),
                        &actual,
                        expected,
                        format_args!("Аргумент «{}»", param.name),
                    )?;
                }
            }
            return Ok(signature
                .result
                .map_or(Info::Unknown, Info::from_annotation));
        }
        Ok(Info::Unknown)
    }
    fn expression(&mut self, expression: &Expr) -> Result<Info, String> {
        match expression {
            Expr::Type(_) => Err(self.error("Конструктор типа должен быть вызван напрямую")),
            Expr::Located { span, expr } => {
                let saved = self.at;
                self.at = *span;
                let result = self.expression(expr);
                self.at = saved;
                result
            }
            Expr::Var(name) => self.require(name).map(Info::into_value),
            Expr::Fn { params, body } => {
                self.function(params, body)?;
                Ok(Info::Function(Arity::exact(params.len())))
            }
            Expr::GetProp { target, name } => {
                if let Info::Module(exports) = self.expression(target)? {
                    if let Some(info) = exports.get(name) {
                        return Ok(info.clone().into_value());
                    }
                    let suggestion = suggest(name, exports.keys().map(String::as_str));
                    let mut message = format!("В модуле нет имени «{name}».");
                    if let Some(suggestion) = suggestion {
                        message.push_str(&format!(" Возможно, имелось в виду «{suggestion}»?"));
                    }
                    return Err(self.error(message));
                }
                Ok(Info::Unknown)
            }
            Expr::Call { callee, args } if matches!(callee.unlocated(), Expr::Type(_)) => {
                let Expr::Type(ty) = callee.unlocated() else {
                    unreachable!()
                };
                OpCode::type_constructor(*ty, args.len()).map_err(|error| self.error(error))?;
                for value in args {
                    self.expression(value)?;
                }
                Ok(Info::from_annotation(*ty))
            }
            Expr::Call { callee, args } => self.call(callee, args),
            Expr::LazyCall { callee, args } => {
                self.call(callee, args)?;
                Ok(Info::Value(KnownType::Other("ленивый вызов")))
            }
            Expr::Unary { expr, .. } | Expr::Force(expr) => {
                self.expression(expr)?;
                Ok(Info::Unknown)
            }
            Expr::Binary { left, right, .. } => {
                self.expression(left)?;
                self.expression(right)?;
                Ok(Info::Unknown)
            }
            Expr::Range { start, end, .. } => {
                self.expression(start)?;
                self.expression(end)?;
                Ok(Info::Unknown)
            }
            Expr::Index { target, index } => {
                self.expression(target)?;
                self.expression(index)?;
                Ok(Info::Unknown)
            }
            Expr::Array(values) => {
                for value in values {
                    self.expression(value)?;
                }
                Ok(Info::Value(KnownType::Other("массив")))
            }
            Expr::Dict(values) => {
                for (key, value) in values {
                    self.expression(key)?;
                    self.expression(value)?;
                }
                Ok(Info::Value(KnownType::Other("словарь")))
            }
            Expr::If {
                cond,
                then_value,
                else_value,
            } => {
                self.expression(cond)?;
                self.expression(then_value)?;
                self.expression(else_value)?;
                Ok(Info::Unknown)
            }
            Expr::FormatString(parts) => {
                for part in parts {
                    if let FormatPart::Expression(expr) = part {
                        self.expression(expr)?;
                    }
                }
                Ok(Info::Value(KnownType::Other("строка")))
            }
            Expr::Int(_) => Ok(Info::from_annotation(Type::Scalar(ScalarType::I64))),
            Expr::Float(_) => Ok(Info::from_annotation(Type::Scalar(ScalarType::F64))),
            Expr::Bool(_) => Ok(Info::from_annotation(Type::Scalar(ScalarType::Bool))),
            Expr::Nil => Ok(Info::Value(KnownType::Other("пустое значение"))),
            Expr::Str(_) => Ok(Info::Value(KnownType::Other("строка"))),
        }
    }
}

fn bare(statement: &Stmt, at: Span) -> (&Stmt, Span) {
    match statement {
        Stmt::Located { span, stmt } => bare(stmt, *span),
        _ => (statement, at),
    }
}
fn import_name(path: &str, alias: Option<&str>) -> String {
    alias.map(str::to_string).unwrap_or_else(|| {
        let base = path.rsplit(['/', '\\']).next().unwrap_or(path);
        base.strip_suffix(".taas").unwrap_or(base).to_string()
    })
}
fn class_info(methods: &[Stmt]) -> Info {
    for expected in ["иниц", "үөскэт"] {
        for method in methods {
            let arity = match bare(method, Span { line: 1, col: 1 }).0 {
                Stmt::FnDecl { name, params, .. } if name == expected => params.len(),
                Stmt::TypedFn { name, params, .. } if name == expected => params.len(),
                _ => continue,
            };
            return Info::Class(Arity::exact(arity.saturating_sub(1)));
        }
    }
    Info::Class(Arity { min: 0, max: None })
}

fn assigned_names(statements: &[Stmt]) -> HashSet<String> {
    // Conservative by spelling: a possible rebind anywhere makes arity inference unknown.
    let mut names = HashSet::new();
    fn expr(expr: &Expr, names: &mut HashSet<String>) {
        match expr.unlocated() {
            Expr::Fn { body, .. } => visit(body, names),
            Expr::If {
                cond,
                then_value,
                else_value,
            } => {
                expr_visit(cond, names);
                expr_visit(then_value, names);
                expr_visit(else_value, names);
            }
            Expr::Call { callee, args } | Expr::LazyCall { callee, args } => {
                expr_visit(callee, names);
                for arg in args {
                    expr_visit(arg, names);
                }
            }
            Expr::Unary { expr, .. } | Expr::Force(expr) => expr_visit(expr, names),
            Expr::Binary { left, right, .. } => {
                expr_visit(left, names);
                expr_visit(right, names);
            }
            Expr::Index { target, index } => {
                expr_visit(target, names);
                expr_visit(index, names);
            }
            Expr::GetProp { target, .. } => expr_visit(target, names),
            Expr::Array(values) => {
                for value in values {
                    expr_visit(value, names);
                }
            }
            Expr::Dict(values) => {
                for (key, value) in values {
                    expr_visit(key, names);
                    expr_visit(value, names);
                }
            }
            Expr::Range { start, end, .. } => {
                expr_visit(start, names);
                expr_visit(end, names);
            }
            Expr::FormatString(parts) => {
                for part in parts {
                    if let FormatPart::Expression(expr) = part {
                        expr_visit(expr, names);
                    }
                }
            }
            _ => {}
        }
    }
    fn expr_visit(value: &Expr, names: &mut HashSet<String>) {
        expr(value, names);
    }
    fn visit(statements: &[Stmt], names: &mut HashSet<String>) {
        for statement in statements {
            match bare(statement, Span { line: 1, col: 1 }).0 {
                Stmt::Assign { name, value } => {
                    names.insert(name.clone());
                    expr(value, names);
                }
                Stmt::CompoundAssign { target, value, .. } => {
                    if let Expr::Var(name) = target.unlocated() {
                        names.insert(name.clone());
                    }
                    expr(target, names);
                    expr(value, names);
                }
                Stmt::Let { value, .. }
                | Stmt::TypedLet { value, .. }
                | Stmt::Expr(value)
                | Stmt::Return(Some(value)) => expr(value, names),
                Stmt::IndexAssign {
                    target,
                    index,
                    value,
                } => {
                    expr(target, names);
                    expr(index, names);
                    expr(value, names);
                }
                Stmt::SetProp { target, value, .. } => {
                    expr(target, names);
                    expr(value, names);
                }
                Stmt::FnDecl { body, .. }
                | Stmt::TypedFn { body, .. }
                | Stmt::While { body, .. }
                | Stmt::For { body, .. }
                | Stmt::Block(body) => {
                    match bare(statement, Span { line: 1, col: 1 }).0 {
                        Stmt::While { cond, .. } => expr(cond, names),
                        Stmt::For { iterable, .. } => expr(iterable, names),
                        _ => {}
                    }
                    visit(body, names);
                }
                Stmt::ClassDecl { methods, .. } => visit(methods, names),
                Stmt::If {
                    cond,
                    then_branch,
                    else_branch,
                } => {
                    expr(cond, names);
                    visit(then_branch, names);
                    if let Some(body) = else_branch {
                        visit(body, names);
                    }
                }
                Stmt::Match {
                    subject,
                    arms,
                    default,
                } => {
                    expr(subject, names);
                    for arm in arms {
                        for p in &arm.patterns {
                            expr(p, names);
                        }
                        visit(&arm.body, names);
                    }
                    if let Some(body) = default {
                        visit(body, names);
                    }
                }
                Stmt::Spawn { callee, args } => {
                    expr(callee, names);
                    for arg in args {
                        expr(arg, names);
                    }
                }
                _ => {}
            }
        }
    }
    visit(statements, &mut names);
    names
}

fn suggest<'a>(name: &str, candidates: impl Iterator<Item = &'a str>) -> Option<String> {
    let chars: Vec<char> = name.chars().collect();
    if chars.len() > 64 {
        return None;
    }
    let threshold = if chars.len() < 5 { 1 } else { 2 };
    candidates
        .filter_map(|candidate| {
            let other: Vec<char> = candidate.chars().collect();
            if other.len() > 64 || chars.len().abs_diff(other.len()) > threshold {
                return None;
            }
            let mut table = vec![vec![0; other.len() + 1]; chars.len() + 1];
            for (i, row) in table.iter_mut().enumerate() {
                row[0] = i;
            }
            for (j, cell) in table[0].iter_mut().enumerate() {
                *cell = j;
            }
            for i in 1..=chars.len() {
                for j in 1..=other.len() {
                    let mut d = (table[i - 1][j] + 1)
                        .min(table[i][j - 1] + 1)
                        .min(table[i - 1][j - 1] + usize::from(chars[i - 1] != other[j - 1]));
                    if i > 1
                        && j > 1
                        && chars[i - 1] == other[j - 2]
                        && chars[i - 2] == other[j - 1]
                    {
                        d = d.min(table[i - 2][j - 2] + 1);
                    }
                    table[i][j] = d;
                }
            }
            let distance = table[chars.len()][other.len()];
            (distance <= threshold).then(|| (distance, candidate.to_string()))
        })
        .min()
        .map(|(_, candidate)| candidate)
}

pub fn check_module(
    path: &Path,
    module: &taas_studio_runtime::compiled::Module,
) -> Result<usize, String> {
    let exports = module
        .exports
        .iter()
        .map(|(name, n)| (name.clone(), Info::Function(Arity::exact(*n))))
        .collect();
    let mut loader = Loader {
        compiled: Some((module.name.clone(), Info::Module(Arc::new(exports)))),
        ..Loader::default()
    };
    loader.file(path)?;
    Ok(loader.cache.len())
}

pub fn check(path: &Path, profile: Profile) -> Result<usize, String> {
    let mut loader = Loader {
        profile,
        ..Loader::default()
    };
    loader.file(path)?;
    Ok(loader.cache.len())
}

/// The module library (`/modules`) and its sound host are importable by name.
fn library_module(spec: &str) -> Option<Info> {
    use taas_studio_runtime::library;
    if spec == library::SOUND {
        let exports = library::HOST_FUNCTIONS
            .into_iter()
            .map(|(name, min, max)| {
                let arity = Arity {
                    min,
                    max: Some(max),
                };
                (name.to_owned(), Info::Function(arity))
            })
            .collect();
        return Some(Info::Module(Arc::new(exports)));
    }
    let (_, source) = library::MODULES.iter().find(|(name, _)| *name == spec)?;
    let statements = taas_frontend::parse_source(source).ok()?;
    let exports = statements
        .iter()
        .filter_map(|statement| match bare(statement, Span { line: 1, col: 1 }).0 {
            Stmt::FnDecl { name, params, .. } => {
                Some((name.clone(), Info::Function(Arity::exact(params.len()))))
            }
            Stmt::Let { name, .. } => Some((name.clone(), Info::Unknown)),
            _ => None,
        })
        .collect();
    Some(Info::Module(Arc::new(exports)))
}
