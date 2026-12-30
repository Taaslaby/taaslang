mod callback;
mod numeric;
mod vector;

pub use callback::{Callback, Continuation};

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
#[cfg(not(target_arch = "wasm32"))]
use std::thread;
use taas_bytecode::chunk::{CpuType, OpCode};
use taas_bytecode::value::Vector32;
use taas_bytecode::value::{
    ClassObj, ClosureObj, FunctionObj, InstanceObj, IteratorState, ModuleBindings, ModuleObj,
    NativeFn, UpvalueObj, UpvalueRef, Value,
};

use crate::builtins::{register_builtins, ARGUMENTS_FN};
use crate::stdlib::register_stdlib;
use taas_frontend::diagnostic::{Diagnostic, DiagnosticFrame, SourceFile};

/// Хостовая функция внешней библиотеки: имеет полный доступ к ВМ (может вызывать замыкания).
pub type HostCallback = Arc<dyn Fn(&mut Vm, &[Value]) -> Result<Value, String> + Send + Sync>;

struct CallFrame {
    closure: Arc<ClosureObj>,
    ip: usize,
    slot_base: usize,
}

pub struct Vm {
    stack: Vec<Value>,
    frames: Vec<CallFrame>,
    globals: HashMap<String, Value>,
    arguments: Vec<String>,
    declared_globals: HashSet<String>,
    immutable_globals: HashSet<String>,
    global_types: HashMap<String, CpuType>,
    open_upvalues: Vec<UpvalueRef>,
    callback: callback::CallbackState,
    output: Arc<Mutex<Vec<String>>>,
    error_output: Arc<Mutex<Vec<String>>>,
    capture_output: bool,
    step_limit: Option<u64>,
    steps: u64,
    numeric_fast_path: bool,
    /// строка -> (последнее значение, сколько раз записано)
    trace: Option<HashMap<usize, (Value, u64)>>,
    host_fns: Vec<HostCallback>,
    // `handle.field` read and `handle.field = value` write, if a host owns handles.
    handle_access: Option<(HostCallback, HostCallback)>,
    modules: HashMap<String, Value>,
    packaged_modules: Option<Arc<BTreeMap<String, FunctionObj>>>,
    // Source modules shipped with the host (a module library). They are
    // resolved by name before packaged modules and files.
    library_modules: BTreeMap<String, FunctionObj>,
    base_dir: Option<PathBuf>,
    last_diagnostic: Option<Diagnostic>,
}

impl Default for Vm {
    fn default() -> Self {
        Self::new(false)
    }
}

impl Vm {
    pub fn new(capture_output: bool) -> Self {
        let mut vm = Self {
            stack: Vec::with_capacity(256),
            frames: Vec::with_capacity(64),
            globals: HashMap::new(),
            arguments: Vec::new(),
            declared_globals: HashSet::new(),
            immutable_globals: HashSet::new(),
            global_types: HashMap::new(),
            open_upvalues: Vec::new(),
            callback: callback::CallbackState::default(),
            output: Arc::new(Mutex::new(Vec::new())),
            error_output: Arc::new(Mutex::new(Vec::new())),
            capture_output,
            step_limit: None,
            steps: 0,
            numeric_fast_path: true,
            trace: None,
            host_fns: Vec::new(),
            handle_access: None,
            modules: HashMap::new(),
            #[cfg(not(target_arch = "wasm32"))]
            packaged_modules: None,
            #[cfg(target_arch = "wasm32")]
            packaged_modules: Some(Arc::new(BTreeMap::new())),
            library_modules: BTreeMap::new(),
            base_dir: None,
            last_diagnostic: None,
        };
        register_builtins(&mut vm.globals);
        let arguments_fn = vm.add_host_fn(ARGUMENTS_FN, |vm, args| {
            if !args.is_empty() {
                return Err("аргуменнар() не принимает аргументы".into());
            }
            let values = vm
                .arguments
                .iter()
                .map(|value| Value::Str(Arc::new(value.clone())))
                .collect();
            Ok(Value::Array(Arc::new(Mutex::new(values))))
        });
        vm.globals.insert(ARGUMENTS_FN.to_string(), arguments_fn);
        register_stdlib(&mut vm);
        vm
    }

    /// Регистрирует хостовую функцию и возвращает её `Value::HostFn`.
    pub fn add_host_fn<F>(&mut self, name: &str, f: F) -> Value
    where
        F: Fn(&mut Vm, &[Value]) -> Result<Value, String> + Send + Sync + 'static,
    {
        let id = self.host_fns.len();
        self.host_fns.push(Arc::new(f));
        Value::HostFn {
            name: name.to_string(),
            id,
        }
    }

    /// Lets a host resolve `handle.field`: `get(handle, name)` and
    /// `set(handle, name, value)`. Only one host may own handles per VM.
    pub fn set_handle_access<G, S>(&mut self, get: G, set: S)
    where
        G: Fn(&mut Vm, &[Value]) -> Result<Value, String> + Send + Sync + 'static,
        S: Fn(&mut Vm, &[Value]) -> Result<Value, String> + Send + Sync + 'static,
    {
        self.handle_access = Some((Arc::new(get), Arc::new(set)));
    }

    fn handle_field(&mut self, write: bool, args: &[Value]) -> Result<Value, String> {
        let (get, set) = self
            .handle_access
            .clone()
            .ok_or("Объект больше не доступен")?;
        if write {
            set(self, args)
        } else {
            get(self, args)
        }
    }

    /// Регистрирует встроенную/внешнюю библиотеку под именем `name` (доступна через `киллэр "name"`).
    pub fn register_module(&mut self, name: &str, module: Value) {
        self.modules.insert(name.to_string(), module);
    }

    /// Папка текущего файла (для поиска относительных модулей `киллэр`).
    pub fn set_base_dir(&mut self, dir: PathBuf) {
        self.base_dir = Some(dir);
    }

    /// Вызывает функцию/замыкание TaasLang из нативного кода (например, колбэк UI).
    pub fn call_value(&mut self, callee: Value, args: Vec<Value>) -> Result<Value, String> {
        let saved_depth = self.frames.len();
        if saved_depth == 0 {
            self.last_diagnostic = None;
            self.steps = 0;
        }
        let saved_stack = self.stack.len();
        let res = match callee {
            Value::Closure(closure) => {
                if closure.func.arity != args.len() {
                    return Err(format!(
                        "'{}' {} аргумент эрэйэр, бэрилиннэ {}",
                        closure.func.name,
                        closure.func.arity,
                        args.len()
                    ));
                }
                self.stack.push(Value::Closure(closure.clone()));
                for a in args {
                    self.stack.push(a);
                }
                self.frames.push(CallFrame {
                    closure,
                    ip: 0,
                    slot_base: saved_stack + 1,
                });
                self.run_until_depth(saved_depth)
            }
            Value::Native { name, func } => self.call_native(name, func, &args),
            Value::HostFn { id, .. } => self.call_host(id, &args, false),
            other => Err(format!("Ыҥырыллыбат объект: {}", other)),
        };
        if let Err(error) = &res {
            self.capture_diagnostic(error);
            self.frames.truncate(saved_depth);
            self.close_upvalues(saved_stack);
        }
        self.stack.truncate(saved_stack);
        res
    }

    /// Use embedded modules only; no source files are needed or loaded as imports.
    pub fn set_packaged_modules(&mut self, modules: BTreeMap<String, FunctionObj>) {
        self.packaged_modules = Some(Arc::new(modules));
    }

    /// Makes a compiled source module importable by name on every platform.
    pub fn add_library_module(&mut self, name: &str, module: FunctionObj) {
        self.library_modules.insert(name.to_string(), module);
    }

    fn import_module(&mut self, spec: &str) -> Result<Value, String> {
        if let Some(m) = self.modules.get(spec).cloned() {
            return Ok(m);
        }
        let (cache_key, func, module_dir) = if let Some(function) = self.library_modules.get(spec) {
            (spec.to_string(), function.clone(), None)
        } else if let Some(packaged) = &self.packaged_modules {
            let function = packaged
                .get(spec)
                .cloned()
                .ok_or_else(|| format!("Модуль '{}' отсутствует в пакете", spec))?;
            (spec.to_string(), function, None)
        } else {
            let path = resolve_module_path(self.base_dir.as_deref(), spec)
                .ok_or_else(|| format!("[модуль] '{}' диэн модуль көстүбэтэ", spec))?;
            let canon = fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
            let key = canon.to_string_lossy().into_owned();
            if let Some(module) = self.modules.get(&key).cloned() {
                self.modules.insert(spec.to_string(), module.clone());
                return Ok(module);
            }
            let src = fs::read_to_string(&path)
                .map_err(|e| format!("Модуль '{}' ааҕыллыбата: {}", path.display(), e))?;
            let function = taas_bytecode::compile_source_named(&src, &path.to_string_lossy())
                .inspect_err(|error| {
                    self.last_diagnostic = Some(Diagnostic::from_message(
                        Arc::new(SourceFile {
                            name: path.to_string_lossy().into_owned(),
                            text: src.clone(),
                        }),
                        error,
                    ));
                })?;
            (key, function, path.parent().map(Path::to_path_buf))
        };
        let mod_name = Path::new(spec)
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| spec.to_string());

        let env = Arc::new(Mutex::new(ModuleBindings::default()));
        let saved_dir = self.base_dir.clone();
        if module_dir.is_some() {
            self.base_dir = module_dir;
        }

        let saved_depth = self.frames.len();
        let saved_stack = self.stack.len();
        let closure = Arc::new(ClosureObj {
            func: Arc::new(func),
            upvalues: Vec::new(),
            module_env: Some(env.clone()),
        });
        self.stack.push(Value::Closure(closure.clone()));
        self.frames.push(CallFrame {
            closure,
            ip: 0,
            slot_base: saved_stack + 1,
        });
        let run_res = self.run_until_depth(saved_depth);
        if let Err(error) = &run_res {
            self.capture_diagnostic(error);
        }
        self.base_dir = saved_dir;
        self.frames.truncate(saved_depth);
        self.close_upvalues(saved_stack);
        self.stack.truncate(saved_stack);
        run_res?;

        let mut exports = HashMap::new();
        for (k, v) in env.lock().unwrap().values.iter() {
            exports.insert(k.clone(), v.clone());
        }
        let module = Value::Module(Arc::new(ModuleObj {
            name: mod_name,
            exports: Mutex::new(exports),
        }));
        self.modules.insert(cache_key, module.clone());
        self.modules.insert(spec.to_string(), module.clone());
        Ok(module)
    }

    pub fn take_output(&mut self) -> Vec<String> {
        std::mem::take(&mut *self.output.lock().unwrap())
    }

    /// Drain captured stderr lines independently of stdout (`Vm::new(true)`).
    pub fn take_error_output(&mut self) -> Vec<String> {
        std::mem::take(&mut *self.error_output.lock().unwrap())
    }

    fn call_native(&self, name: &str, func: NativeFn, args: &[Value]) -> Result<Value, String> {
        let error = match name {
            "суруй" => false,
            "алҕас_суруй" => true,
            _ => return func(args),
        };
        let line = args
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(" ");
        if self.capture_output {
            let buffer = if error {
                &self.error_output
            } else {
                &self.output
            };
            buffer.lock().unwrap().push(line);
        } else if error {
            writeln!(io::stderr().lock(), "{line}")
                .map_err(|error| format!("Не удалось записать в stderr: {error}"))?;
        } else {
            writeln!(io::stdout().lock(), "{line}")
                .map_err(|error| format!("Не удалось записать в stdout: {error}"))?;
        }
        Ok(Value::Nil)
    }

    /// Ограничивает число инструкций за один `run` (защита от бесконечных циклов).
    /// Enable scalar superinstructions. Disabling them retains ordinary
    /// stack dispatch for differential tests and embedding diagnostics.
    pub fn set_numeric_fast_path(&mut self, enabled: bool) {
        self.numeric_fast_path = enabled;
    }

    pub fn set_step_limit(&mut self, limit: Option<u64>) {
        self.step_limit = limit;
    }

    /// Set user arguments only, excluding the executable and source file names.
    pub fn set_arguments(&mut self, arguments: &[String]) {
        self.arguments = arguments.to_vec();
    }

    pub fn get_global(&self, name: &str) -> Option<Value> {
        self.globals.get(name).cloned()
    }

    /// Пользовательские глобальные переменные, объявленные программой.
    pub fn declared_global_values(&self) -> Vec<(String, Value)> {
        let mut names: Vec<&String> = self.declared_globals.iter().collect();
        names.sort();
        names
            .into_iter()
            .filter_map(|name| self.globals.get(name).map(|v| (name.clone(), v.clone())))
            .collect()
    }

    /// Задаёт глобальное слово до запуска.
    pub fn set_global(&mut self, name: &str, value: Value) {
        self.globals.insert(name.to_string(), value);
    }

    /// Включает запись значений `баар`/`=` по строкам (для диагностики).
    pub fn enable_trace(&mut self) {
        self.trace = Some(HashMap::new());
    }

    pub fn take_trace(&mut self) -> HashMap<usize, (Value, u64)> {
        self.trace.as_mut().map(std::mem::take).unwrap_or_default()
    }

    /// Строка исходника инструкции, на которой остановился верхний кадр.
    fn current_line(&self) -> usize {
        self.frames
            .last()
            .and_then(|f| {
                f.closure
                    .func
                    .chunk
                    .lines
                    .get(f.ip.saturating_sub(1))
                    .copied()
            })
            .unwrap_or(0)
    }

    /// A host debugger may map the current call to the original source only.
    /// A packaged module with the same filename is not the same program.
    pub fn current_line_in(&self, source: &Arc<SourceFile>) -> Option<usize> {
        let active = self.frames.last()?.closure.func.source.as_ref()?;
        Arc::ptr_eq(active, source)
            .then(|| self.current_line())
            .filter(|n| *n > 0)
    }

    pub fn last_diagnostic(&self) -> Option<&Diagnostic> {
        self.last_diagnostic.as_ref()
    }

    fn capture_diagnostic(&mut self, message: &str) {
        if self.last_diagnostic.is_some() {
            return;
        }
        let Some(source) = self
            .frames
            .last()
            .and_then(|f| f.closure.func.source.clone())
        else {
            return;
        };
        let line = self.current_line();
        self.last_diagnostic = Some(Diagnostic {
            source,
            message: message.to_string(),
            line: (line > 0).then_some(line),
            column: self.frames.last().and_then(|frame| {
                frame
                    .closure
                    .func
                    .chunk
                    .columns
                    .get(frame.ip.saturating_sub(1))
                    .copied()
                    .filter(|col| *col > 0)
            }),
            frames: self
                .frames
                .iter()
                .map(|frame| {
                    let function = &frame.closure.func;
                    let index = frame.ip.saturating_sub(1);
                    DiagnosticFrame {
                        function: function.name.clone(),
                        file: function.source.as_ref().map(|source| source.name.clone()),
                        line: function
                            .chunk
                            .lines
                            .get(index)
                            .copied()
                            .filter(|line| *line > 0),
                        column: function
                            .chunk
                            .columns
                            .get(index)
                            .copied()
                            .filter(|col| *col > 0),
                    }
                })
                .collect(),
        });
    }

    pub fn run(&mut self, main_fn: FunctionObj) -> Result<Value, String> {
        self.last_diagnostic = None;
        // Reject REPL redeclarations before evaluating their initializers.
        for (index, op) in main_fn.chunk.code.iter().enumerate() {
            if let OpCode::DefineGlobal(name, ..) = op {
                if self.declared_globals.contains(name) {
                    let line = main_fn.chunk.lines.get(index).copied().unwrap_or(0);
                    let error = format!(
                        "Ошибка объявления ({}): имя '{}' уже объявлено; используйте присваивание",
                        line, name
                    );
                    if let Some(source) = &main_fn.source {
                        self.last_diagnostic =
                            Some(Diagnostic::from_message(source.clone(), &error));
                    }
                    return Err(error);
                }
            }
        }
        self.steps = 0;
        self.frames.push(CallFrame {
            closure: Arc::new(ClosureObj {
                func: Arc::new(main_fn),
                upvalues: Vec::new(),
                module_env: None,
            }),
            ip: 0,
            slot_base: 0,
        });
        let res = self.run_existing_frame();
        if let Err(error) = &res {
            self.capture_diagnostic(error);
        }
        let res = res.map_err(|e| match self.current_line() {
            0 => e,
            line => format!("Толоруу сыыһата ({}): {}", line, e),
        });
        if res.is_err() {
            // После ошибки ВМ должна остаться пригодной (REPL)
            self.close_upvalues(0);
            self.frames.clear();
        }
        // A successful early return can bypass block cleanup. The returned value and
        // captured cells already own their data; no root-frame slots survive a run.
        self.stack.clear();
        res
    }

    fn capture_upvalue(open_upvalues: &mut Vec<UpvalueRef>, slot: usize) -> UpvalueRef {
        let existing = open_upvalues
            .iter()
            .find(|u| matches!(*u.lock().unwrap(), UpvalueObj::Open(s) if s == slot));
        if let Some(u) = existing {
            return u.clone();
        }
        let u = Arc::new(Mutex::new(UpvalueObj::Open(slot)));
        open_upvalues.push(u.clone());
        u
    }

    /// Закрывает захваченные слова, чьи слоты (>= from) покидают стек.
    fn close_upvalues(&mut self, from: usize) {
        let stack = &self.stack;
        self.open_upvalues.retain(|u| {
            let mut cell = u.lock().unwrap();
            match *cell {
                UpvalueObj::Open(s) if s >= from => {
                    *cell = UpvalueObj::Closed(stack[s].clone());
                    false
                }
                _ => true,
            }
        });
    }

    fn upvalue_get(&self, u: &UpvalueRef) -> Value {
        let cell = u.lock().unwrap();
        match &*cell {
            UpvalueObj::Open(s) => self.stack[*s].clone(),
            UpvalueObj::Closed(v) => v.clone(),
        }
    }

    fn run_existing_frame(&mut self) -> Result<Value, String> {
        self.run_until_depth(0)
    }

    fn run_until_depth(&mut self, target_depth: usize) -> Result<Value, String> {
        loop {
            if let Some(limit) = self.step_limit {
                self.steps += 1;
                if self.steps > limit {
                    return Err(format!(
                        "[тыын] Программа {} хардыыттан ордук толордо — бүппэт эргиир буолуон сөп",
                        limit
                    ));
                }
            }
            let frame = self.frames.last_mut().ok_or("ВМ стега кураанах")?;
            // Borrow operands from the frame. Only copy names when a binding needs ownership.
            let op = &frame.closure.func.chunk.code[frame.ip];
            frame.ip += 1;

            match *op {
                OpCode::Const(idx) => {
                    let v = frame.closure.func.chunk.constants[idx].clone();
                    self.stack.push(v);
                }
                OpCode::Nil => self.stack.push(Value::Nil),
                OpCode::True => self.stack.push(Value::Bool(true)),
                OpCode::False => self.stack.push(Value::Bool(false)),
                OpCode::Pop => {
                    self.stack.pop();
                }
                OpCode::GetLocal(slot) => {
                    let base = frame.slot_base;
                    // Fuse a local load, scalar operand load and arithmetic.
                    // Failed guards, invalid arithmetic and an insufficient
                    // instruction budget all fall back to the original path.
                    if self.numeric_fast_path
                        && self.step_limit.is_none_or(|limit| limit - self.steps >= 2)
                    {
                        let chunk = &frame.closure.func.chunk;
                        if let Some(result) =
                            numeric::fuse(&self.stack, base + slot, base, chunk, frame.ip)
                        {
                            frame.ip += 2;
                            if self.step_limit.is_some() {
                                self.steps += 2;
                            }
                            self.stack.push(result);
                            continue;
                        }
                    }
                    let v = self.stack[base + slot].clone();
                    self.stack.push(v);
                }
                OpCode::SetLocal(slot) => {
                    let base = frame.slot_base;
                    let v = self.stack.last().cloned().ok_or("Стек кураанах")?;
                    self.stack[base + slot] = v;
                }
                OpCode::ToFloat32 => {
                    let value = self.stack.pop().ok_or("Стек кураанах")?;
                    let value = match value {
                        Value::Float32(n) => n,
                        Value::Float(n) => n as f32,
                        Value::Int(n) => n as f32,
                        _ => return Err("УЧ32(...) принимает число".into()),
                    };
                    if !value.is_finite() {
                        return Err("Число не представимо конечным УЧ32".into());
                    }
                    self.stack.push(Value::Float32(value));
                }
                OpCode::ToFloat64 => {
                    let value = self.stack.pop().ok_or("Стек кураанах")?;
                    let value = match value {
                        Value::Float32(n) => f64::from(n),
                        Value::Float(n) => n,
                        Value::Int(n) => n as f64,
                        _ => return Err("УЧ64(...) принимает число".into()),
                    };
                    self.stack.push(Value::Float(value));
                }
                OpCode::MakeMatrix2 => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    let (Value::Vector32(Vector32::Two(a)), Value::Vector32(Vector32::Two(b))) =
                        (a, b)
                    else {
                        return Err("матрица2<УЧ32> принимает два столбца хайы2<УЧ32>".into());
                    };
                    self.stack.push(Value::Matrix2([a, b]));
                }
                OpCode::MakeVector32 { width, args } => {
                    let start = self
                        .stack
                        .len()
                        .checked_sub(usize::from(args))
                        .ok_or("Стек кураанах")?;
                    let vector = vector::construct(width, &self.stack[start..])?;
                    self.stack.truncate(start);
                    self.stack.push(Value::Vector32(vector));
                }
                OpCode::AssertType(ty, ref label) => {
                    let value = self.stack.last().ok_or("Стек кураанах")?;
                    require_type(value, ty, label)?;
                }
                OpCode::DefineGlobal(ref name, mutable, ty) => {
                    let v = self.stack.pop().ok_or("Стек кураанах")?;
                    if let Some(ty) = ty {
                        require_type(&v, ty, &format!("Переменная {name}"))?;
                    }
                    if let Some(env) = &frame.closure.module_env {
                        let mut bindings = env.lock().unwrap();
                        if bindings.values.contains_key(name) {
                            return Err(format!("Имя '{}' уже объявлено в модуле", name));
                        }
                        if !mutable {
                            bindings.immutable.insert(name.clone());
                        }
                        if let Some(ty) = ty {
                            bindings.types.insert(name.clone(), ty);
                        }
                        bindings.values.insert(name.clone(), v);
                    } else {
                        if !self.declared_globals.insert(name.clone()) {
                            return Err(format!("Имя '{}' уже объявлено", name));
                        }
                        if !mutable {
                            self.immutable_globals.insert(name.clone());
                        }
                        if let Some(ty) = ty {
                            self.global_types.insert(name.clone(), ty);
                        }
                        self.globals.insert(name.clone(), v);
                    }
                }
                OpCode::GetUpvalue(i) => {
                    let u = frame.closure.upvalues[i].clone();
                    let v = self.upvalue_get(&u);
                    self.stack.push(v);
                }
                OpCode::SetUpvalue(i) => {
                    let u = frame.closure.upvalues[i].clone();
                    let v = self.stack.last().cloned().ok_or("Стек кураанах")?;
                    let mut cell = u.lock().unwrap();
                    match &mut *cell {
                        UpvalueObj::Open(s) => self.stack[*s] = v,
                        UpvalueObj::Closed(c) => *c = v,
                    }
                }
                OpCode::CloseUpvalue => {
                    let top = self.stack.len() - 1;
                    self.close_upvalues(top);
                    self.stack.pop();
                }
                OpCode::Closure(idx, ref descs) => {
                    let Value::Function(func) = frame.closure.func.chunk.constants[idx].clone()
                    else {
                        return Err("Closure: үлэ күүтүллэр".to_string());
                    };
                    let base = frame.slot_base;
                    let parent = &frame.closure;
                    let upvalues = descs
                        .iter()
                        .map(|&(is_local, i)| {
                            if is_local {
                                Self::capture_upvalue(&mut self.open_upvalues, base + i)
                            } else {
                                parent.upvalues[i].clone()
                            }
                        })
                        .collect();
                    self.stack.push(Value::Closure(Arc::new(ClosureObj {
                        func,
                        upvalues,
                        module_env: parent.module_env.clone(),
                    })));
                }
                OpCode::GetGlobal(ref name) => {
                    let mod_val = frame
                        .closure
                        .module_env
                        .as_ref()
                        .and_then(|env| env.lock().unwrap().values.get(name).cloned());
                    if let Some(v) = mod_val.or_else(|| self.globals.get(name).cloned()) {
                        self.stack.push(v);
                    } else {
                        return Err(format!("Биллибэт переменнай: '{}'", name));
                    }
                }
                OpCode::SetGlobal(ref name) => {
                    let v = self.stack.last().cloned().ok_or("Стек кураанах")?;
                    let updated_in_mod = if let Some(env) = &frame.closure.module_env {
                        let mut bindings = env.lock().unwrap();
                        if bindings.immutable.contains(name) {
                            return Err(format!(
                                "Имя '{}' объявлено как тыытыллабат и не допускает присваивания",
                                name
                            ));
                        }
                        if let Some(&ty) = bindings.types.get(name) {
                            require_type(&v, ty, &format!("Переменная {name}"))?;
                        }
                        if let Some(slot) = bindings.values.get_mut(name) {
                            *slot = v.clone();
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    };
                    if !updated_in_mod {
                        if self.immutable_globals.contains(name) {
                            return Err(format!(
                                "Имя '{}' объявлено как тыытыллабат и не допускает присваивания",
                                name
                            ));
                        }
                        if let Some(&ty) = self.global_types.get(name) {
                            require_type(&v, ty, &format!("Переменная {name}"))?;
                        }
                        let slot = self
                            .globals
                            .get_mut(name)
                            .ok_or_else(|| format!("Биллибэт переменнай: '{}'", name))?;
                        *slot = v;
                    }
                }
                OpCode::Dup(count) => {
                    let start = self.stack.len().checked_sub(count).ok_or("Стек кураанах")?;
                    self.stack.extend_from_within(start..);
                }
                OpCode::MatMul => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    let result =
                        match (a, b) {
                            (Value::Matrix2([a, b]), Value::Vector32(Vector32::Two([x, y]))) => {
                                Value::Vector32(Vector32::Two([
                                    a[0] * x + b[0] * y,
                                    a[1] * x + b[1] * y,
                                ]))
                            }
                            (Value::Matrix2(_), _) | (_, Value::Matrix2(_)) => return Err(
                                "Для фиксированной матрицы доступно матрица2<УЧ32> @ хайы2<УЧ32>"
                                    .into(),
                            ),
                            (a, b) => crate::stdlib::tensor::binary("@", a, b)?,
                        };
                    self.stack.push(result);
                }
                OpCode::Add => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    if !matches!((&a, &b), (Value::Str(_), _) | (_, Value::Str(_))) {
                        if matches!((&a, &b), (Value::Matrix(_), _) | (_, Value::Matrix(_))) {
                            self.stack.push(crate::stdlib::tensor::binary("+", a, b)?);
                            continue;
                        }
                        if let Some(value) = vector::binary(&a, &b, |a, b| a + b, false)? {
                            self.stack.push(Value::Vector32(value));
                            continue;
                        }
                    }
                    let res = match (a, b) {
                        (Value::Int(x), Value::Int(y)) => Value::Int(
                            x.checked_add(y)
                                .ok_or("Чыыһыла кээмэйэ таҕыста (overflow)")?,
                        ),
                        (Value::Float(x), Value::Float(y)) => Value::Float(x + y),
                        (Value::Float32(x), Value::Float32(y)) => Value::Float32(x + y),
                        (Value::Int(x), Value::Float(y)) => Value::Float(x as f64 + y),
                        (Value::Float(x), Value::Int(y)) => Value::Float(x + y as f64),
                        (Value::Str(x), y) => Value::Str(Arc::new(format!("{}{}", x, y))),
                        (x, Value::Str(y)) => Value::Str(Arc::new(format!("{}{}", x, y))),
                        (Value::Float32(_), _) | (_, Value::Float32(_)) => {
                            return Err(FLOAT32_MIX.into());
                        }
                        (x, y) => return Err(format!("Эбиллибэт тииптэр: {:?} + {:?}", x, y)),
                    };
                    self.stack.push(res);
                }
                OpCode::Sub => {
                    self.binary_num("-", i64::checked_sub, |a, b| a - b, |a, b| a - b)?
                }
                OpCode::Mul => {
                    self.binary_num("*", i64::checked_mul, |a, b| a * b, |a, b| a * b)?
                }
                OpCode::Div => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    if matches!((&a, &b), (Value::Matrix(_), _) | (_, Value::Matrix(_))) {
                        self.stack.push(crate::stdlib::tensor::binary("/", a, b)?);
                        continue;
                    }
                    if let Some(value) = vector::binary(&a, &b, |a, b| a / b, true)? {
                        self.stack.push(Value::Vector32(value));
                        continue;
                    }
                    match (&a, &b) {
                        (Value::Float32(fa), Value::Float32(fb)) => {
                            if *fb == 0.0 {
                                return Err("Нуулга түҥэтии!".into());
                            }
                            self.stack.push(Value::Float32(fa / fb));
                            continue;
                        }
                        (Value::Float32(_), _) | (_, Value::Float32(_)) => {
                            return Err(FLOAT32_MIX.into());
                        }
                        _ => {}
                    }
                    let (fa, fb) = (
                        a.as_f64().ok_or("Түҥэтиигэ чыыһыла наада")?,
                        b.as_f64().ok_or("Түҥэтиигэ чыыһыла наада")?,
                    );
                    if fb == 0.0 {
                        return Err("Нуулга түҥэтии!".to_string());
                    }
                    self.stack.push(Value::Float(fa / fb));
                }
                OpCode::Mod => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    match (a, b) {
                        (Value::Int(_), Value::Int(0)) => return Err("Нуулга түҥэтии!".to_string()),
                        (Value::Int(x), Value::Int(y)) => self.stack.push(Value::Int(
                            x.checked_rem(y)
                                .ok_or("Чыыһыла кээмэйэ таҕыста (overflow)")?,
                        )),
                        _ => return Err("% оператор бүтүн чыыһылаларга эрэ туттуллар".to_string()),
                    }
                }
                OpCode::Neg => {
                    let v = self.stack.pop().ok_or("Стек кураанах")?;
                    match v {
                        Value::Int(i) => {
                            let neg = i
                                .checked_neg()
                                .ok_or("Чыыһыла кээмэйэ таҕыста (overflow)")?;
                            self.stack.push(Value::Int(neg));
                        }
                        Value::Float(f) => self.stack.push(Value::Float(-f)),
                        Value::Float32(f) => self.stack.push(Value::Float32(-f)),
                        Value::Vector32(v) => self.stack.push(Value::Vector32(v.map(|n| -n))),
                        m @ Value::Matrix(_) => {
                            self.stack
                                .push(crate::stdlib::tensor::binary("*", m, Value::Int(-1))?);
                        }
                        _ => return Err("Унарнай '-' чыыһылаҕа эрэ туттуллар".to_string()),
                    }
                }
                OpCode::Not => {
                    let v = self.stack.pop().ok_or("Стек кураанах")?;
                    self.stack.push(Value::Bool(!v.is_truthy()));
                }
                OpCode::Eq => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    self.stack.push(Value::Bool(a.eq_val(&b)));
                }
                OpCode::Neq => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    self.stack.push(Value::Bool(!a.eq_val(&b)));
                }
                OpCode::Lt => self.binary_cmp(|o| o == Ordering::Less)?,
                OpCode::LtEq => self.binary_cmp(|o| o != Ordering::Greater)?,
                OpCode::Gt => self.binary_cmp(|o| o == Ordering::Greater)?,
                OpCode::GtEq => self.binary_cmp(|o| o != Ordering::Less)?,
                OpCode::And => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    self.stack.push(Value::Bool(a.is_truthy() && b.is_truthy()));
                }
                OpCode::Or => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    self.stack.push(Value::Bool(a.is_truthy() || b.is_truthy()));
                }
                OpCode::MakeRange(inclusive) => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    match (a, b) {
                        (Value::Int(x), Value::Int(y)) => {
                            self.stack.push(Value::Range(x, y, inclusive));
                        }
                        _ => {
                            return Err(
                                "Диапазон (.. эбэтэр тэн ... дылы) бүтүн чыыһылалары эрэйэр"
                                    .to_string(),
                            );
                        }
                    }
                }
                OpCode::In => {
                    let container = self.stack.pop().ok_or("Стек кураанах")?;
                    let item = self.stack.pop().ok_or("Стек кураанах")?;
                    let found = match (&item, &container) {
                        (Value::Int(x), Value::Range(lo, hi, inclusive)) => {
                            *x >= *lo && (if *inclusive { *x <= *hi } else { *x < *hi })
                        }
                        (Value::Float(x), Value::Range(lo, hi, inclusive)) => {
                            let ge_lo = Value::cmp_int_float(*lo, *x)
                                .is_some_and(|o| o != Ordering::Greater);
                            let le_hi = Value::cmp_int_float(*hi, *x).is_some_and(|o| {
                                if *inclusive {
                                    o != Ordering::Less
                                } else {
                                    o == Ordering::Greater
                                }
                            });
                            ge_lo && le_hi
                        }
                        (Value::Str(key), Value::Dict(entries)) => {
                            entries.lock().unwrap().contains_key(key.as_str())
                        }
                        (_, Value::Dict(_)) => {
                            return Err("Ключ словаря должен быть строкой".into());
                        }
                        (v, Value::Array(arr)) => arr.lock().unwrap().iter().any(|e| e.eq_val(v)),
                        _ => return Err("'иһигэр' диапазон эбэтэр тиһик эрэйэр".to_string()),
                    };
                    self.stack.push(Value::Bool(found));
                }
                OpCode::Jump(target) => {
                    self.frames.last_mut().unwrap().ip = target;
                }
                OpCode::JumpIfFalse(target) => {
                    let cond = self.stack.pop().ok_or("Стек кураанах")?;
                    if !cond.is_truthy() {
                        self.frames.last_mut().unwrap().ip = target;
                    }
                }
                OpCode::IterStart(pairs) => {
                    let source = self.stack.pop().ok_or("Стек кураанах")?;
                    let state = match source {
                        matrix @ (Value::Matrix(_) | Value::MatrixRow { .. }) if !pairs => {
                            IteratorState::Array {
                                values: matrix.sequence_values().ok_or("Матрица недоступна")?,
                                index: 0,
                            }
                        }
                        Value::Enumerated { values, start } => IteratorState::Enumerated {
                            values,
                            start,
                            index: 0,
                            pairs,
                        },
                        Value::Array(values) if !pairs => IteratorState::Array {
                            values: values.lock().unwrap().clone(),
                            index: 0,
                        },
                        Value::Range(start, end, inclusive) if !pairs => IteratorState::Range {
                            next: Some(start),
                            end,
                            inclusive,
                        },
                        Value::Dict(entries) => IteratorState::Dict {
                            entries: entries
                                .lock()
                                .unwrap()
                                .iter()
                                .map(|(key, value)| (key.clone(), value.clone()))
                                .collect(),
                            index: 0,
                        },
                        _ if pairs => {
                            return Err(
                                "'хас' с двумя именами ожидает словарь или нүөмэрдээ(массив)"
                                    .into(),
                            );
                        }
                        _ => {
                            return Err(
                                "'хас' ожидает массив, диапазон, словарь или нүөмэрдээ(массив)"
                                    .into(),
                            );
                        }
                    };
                    self.stack
                        .push(Value::Iterator(Arc::new(Mutex::new(state))));
                }
                OpCode::IterNext(target, pairs) => {
                    let iterator = self.stack.pop().ok_or("Стек кураанах")?;
                    let Value::Iterator(state) = iterator else {
                        return Err("Ожидался внутренний итератор".into());
                    };
                    let value = state.lock().unwrap().advance();
                    if let Some((key, value)) = value {
                        self.stack.push(key);
                        if pairs {
                            self.stack.push(
                                value.ok_or(
                                    "Для двух имён требуются записи словаря или нумерации",
                                )?,
                            );
                        }
                    } else {
                        self.frames.last_mut().ok_or("Нет кадра цикла")?.ip = target;
                    }
                }
                OpCode::MakeDict(count) => {
                    let count = count.checked_mul(2).ok_or("Слишком большой словарь")?;
                    let start = self.stack.len().checked_sub(count).ok_or("Стек кураанах")?;
                    let items: Vec<_> = self.stack.drain(start..).collect();
                    let mut entries = BTreeMap::new();
                    for pair in items.chunks_exact(2) {
                        let Value::Str(key) = &pair[0] else {
                            return Err("Ключ словаря должен быть строкой".into());
                        };
                        entries.insert((**key).clone(), pair[1].clone());
                    }
                    self.stack.push(Value::Dict(Arc::new(Mutex::new(entries))));
                }
                OpCode::MakeArray(n) => {
                    let start = self.stack.len() - n;
                    let items = self.stack.drain(start..).collect();
                    self.stack.push(Value::Array(Arc::new(Mutex::new(items))));
                }
                OpCode::GetIndex => {
                    let index = self.stack.pop().ok_or("Стек кураанах")?;
                    let target = self.stack.pop().ok_or("Стек кураанах")?;
                    let value =
                        match target {
                            Value::Vector32(v) => {
                                let Value::Int(index) = index else {
                                    return Err("Индекс вектора должен быть целым".into());
                                };
                                let index = usize::try_from(index)
                                    .map_err(|_| "Индекс вектора вне границ")?;
                                Value::Float32(
                                    *v.components()
                                        .get(index)
                                        .ok_or("Индекс вектора вне границ")?,
                                )
                            }
                            Value::Matrix(matrix) => {
                                let Value::Int(index) = index else {
                                    return Err("Индекс матрицы должен быть целым".into());
                                };
                                let row = usize::try_from(index)
                                    .ok()
                                    .filter(|row| *row < matrix.rows())
                                    .ok_or("Индекс строки матрицы вне границ")?;
                                Value::MatrixRow { matrix, row }
                            }
                            Value::MatrixRow { matrix, row } => {
                                let Value::Int(index) = index else {
                                    return Err("Индекс строки должен быть целым".into());
                                };
                                let col = usize::try_from(index)
                                    .ok()
                                    .filter(|col| *col < matrix.cols())
                                    .ok_or("Индекс столбца матрицы вне границ")?;
                                let offset = row
                                    .checked_mul(matrix.cols())
                                    .and_then(|n| n.checked_add(col))
                                    .ok_or("Индекс вне границ")?;
                                Value::Float(*matrix.data().get(offset).ok_or("Индекс вне границ")?)
                            }
                            Value::Array(array) => {
                                let Value::Int(index) = index else {
                                    return Err("Индекс массива должен быть целым и >= 0".into());
                                };
                                let index = usize::try_from(index)
                                    .map_err(|_| "Индекс массива должен быть >= 0")?;
                                array.lock().unwrap().get(index).cloned().ok_or_else(|| {
                                    format!("Индекс {} кээмэй таһыгар таҕыста", index)
                                })?
                            }
                            Value::Dict(entries) => {
                                let Value::Str(key) = index else {
                                    return Err("Ключ словаря должен быть строкой".into());
                                };
                                entries
                                    .lock()
                                    .unwrap()
                                    .get(key.as_str())
                                    .cloned()
                                    .ok_or_else(|| format!("В словаре нет ключа {:?}", key))?
                            }
                            _ => return Err("Индексация доступна для массива или словаря".into()),
                        };
                    self.stack.push(value);
                }
                OpCode::SetIndex => {
                    let value = self.stack.pop().ok_or("Стек кураанах")?;
                    let index = self.stack.pop().ok_or("Стек кураанах")?;
                    let target = self.stack.pop().ok_or("Стек кураанах")?;
                    match target {
                        Value::Matrix(_) | Value::MatrixRow { .. } => return Err("Матрицы неизменяемы; используйте тензор.массив для редактирования и создайте новую матрицу".into()),
                        Value::Array(array) => {
                            let Value::Int(index) = index else {
                                return Err("Индекс массива должен быть целым и >= 0".into());
                            };
                            let index = usize::try_from(index)
                                .map_err(|_| "Индекс массива должен быть >= 0")?;
                            let mut values = array.lock().unwrap();
                            let slot = values
                                .get_mut(index)
                                .ok_or_else(|| format!("Индекс {} кээмэй таһыгар таҕыста", index))?;
                            *slot = value.clone();
                        }
                        Value::Dict(entries) => {
                            let Value::Str(key) = index else {
                                return Err("Ключ словаря должен быть строкой".into());
                            };
                            entries
                                .lock()
                                .unwrap()
                                .insert((*key).clone(), value.clone());
                        }
                        _ => return Err("Индексация доступна для массива или словаря".into()),
                    }
                    self.stack.push(value);
                }
                OpCode::DefineClass(ref name, method_count) => {
                    let mut methods = HashMap::new();
                    for _ in 0..method_count {
                        let fval = self.stack.pop().ok_or("Стек кураанах")?;
                        let kval = self.stack.pop().ok_or("Стек кураанах")?;
                        if let (Value::Str(mname), Value::Closure(func)) = (kval, fval) {
                            methods.insert((*mname).clone(), func);
                        }
                    }
                    self.stack.push(Value::Class(Arc::new(ClassObj {
                        name: name.clone(),
                        methods,
                    })));
                }
                OpCode::GetProp(ref name) => {
                    let obj = self.stack.pop().ok_or("Стек кураанах")?;
                    match obj {
                        Value::Vector32(v) => self.stack.push(vector::swizzle(v, name)?),
                        Value::Matrix(matrix) => {
                            let value = match name.as_str() {
                                "T" => crate::stdlib::tensor::transpose(&[Value::Matrix(matrix)])?,
                                "форма" => Value::Array(Arc::new(Mutex::new(vec![
                                    Value::Int(matrix.rows() as i64),
                                    Value::Int(matrix.cols() as i64),
                                ]))),
                                "строки" => Value::Int(matrix.rows() as i64),
                                "столбцы" => Value::Int(matrix.cols() as i64),
                                _ => return Err(format!("У матрицы нет поля {name:?}")),
                            };
                            self.stack.push(value);
                        }
                        Value::Dict(entries) => {
                            let value = entries
                                .lock()
                                .unwrap()
                                .get(name)
                                .cloned()
                                .ok_or_else(|| format!("В словаре нет ключа {:?}", name))?;
                            self.stack.push(value);
                        }
                        Value::Instance(inst) => {
                            let field_val = inst.fields.lock().unwrap().get(name).cloned();
                            if let Some(v) = field_val {
                                self.stack.push(v);
                            } else if let Some(method) = inst.class.methods.get(name).cloned() {
                                self.stack.push(Value::BoundMethod {
                                    receiver: inst,
                                    method,
                                });
                            } else {
                                return Err(format!(
                                    "[модуль] '{}' иһигэр '{}' диэн суох",
                                    inst.class.name, name
                                ));
                            }
                        }
                        Value::Handle(id) => {
                            let name = Value::Str(Arc::new(name.clone()));
                            let value = self.handle_field(false, &[Value::Handle(id), name])?;
                            self.stack.push(value);
                        }
                        Value::Module(m) => {
                            if let Some(v) = m.exports.lock().unwrap().get(name).cloned() {
                                self.stack.push(v);
                            } else {
                                return Err(format!(
                                    "[модуль] '{}' иһигэр '{}' диэн суох",
                                    m.name, name
                                ));
                            }
                        }
                        other => {
                            return Err(format!("'{}' объект буолбатах (.{})", other, name));
                        }
                    }
                }
                OpCode::JumpIfPropTargetNotVector(target) => {
                    let receiver = self.stack.len().checked_sub(2).ok_or("Стек кураанах")?;
                    if !matches!(self.stack[receiver], Value::Vector32(_)) {
                        frame.ip = target;
                    }
                }
                OpCode::WithVectorComponent(ref name) => {
                    let value = self.stack.pop().ok_or("Стек кураанах")?;
                    let target = self.stack.pop().ok_or("Стек кураанах")?;
                    let (Value::Vector32(vector), Value::Float32(value)) = (target, value) else {
                        return Err("Компонент вектора принимает значение УЧ32".into());
                    };
                    self.stack.push(Value::Vector32(vector::with_component(
                        vector, name, value,
                    )?));
                }
                OpCode::SetProp(ref name) => {
                    let val = self.stack.pop().ok_or("Стек кураанах")?;
                    let obj = self.stack.pop().ok_or("Стек кураанах")?;
                    match obj {
                        Value::Vector32(_) => {
                            return Err(
                                "Запись в компонент вектора требует изменяемой переменной".into()
                            );
                        }
                        Value::Matrix(_) => {
                            return Err("Свойства матрицы доступны только для чтения".into());
                        }
                        Value::Dict(entries) => {
                            entries.lock().unwrap().insert(name.clone(), val.clone());
                            self.stack.push(val);
                        }
                        Value::Instance(inst) => {
                            inst.fields
                                .lock()
                                .unwrap()
                                .insert(name.clone(), val.clone());
                            self.stack.push(val);
                        }
                        Value::Handle(id) => {
                            let name = Value::Str(Arc::new(name.clone()));
                            self.handle_field(true, &[Value::Handle(id), name, val.clone()])?;
                            self.stack.push(val);
                        }
                        other => {
                            return Err(format!("'{}' объект буолбатах (.{})", other, name));
                        }
                    }
                }
                OpCode::Call(argc) => {
                    let callee_pos = self.stack.len() - 1 - argc;
                    let callee = self.stack[callee_pos].clone();
                    match callee {
                        Value::Class(cls) => {
                            let inst = Arc::new(InstanceObj {
                                class: cls.clone(),
                                fields: Mutex::new(HashMap::new()),
                            });
                            let init = cls
                                .methods
                                .get("иниц")
                                .or_else(|| cls.methods.get("үөскэт"))
                                .cloned();
                            if let Some(init_fn) = init {
                                if init_fn.func.arity != argc + 1 {
                                    return Err(format!(
                                        "'{}' {} аргумент эрэйэр, бэрилиннэ {}",
                                        cls.name,
                                        init_fn.func.arity.saturating_sub(1),
                                        argc
                                    ));
                                }
                                let args: Vec<Value> = self.stack.drain(callee_pos + 1..).collect();
                                // Подменяем callee на пустой слот и кладём бэйэ + args
                                self.stack[callee_pos] = Value::Instance(inst.clone());
                                self.stack.push(Value::Instance(inst.clone()));
                                for a in args {
                                    self.stack.push(a);
                                }
                                // Выполняем init в отдельном дочернем вызове и возвращаем inst
                                let saved_frames = self.frames.len();
                                self.frames.push(CallFrame {
                                    closure: init_fn,
                                    ip: 0,
                                    slot_base: callee_pos + 1,
                                });
                                // Дождёмся возврата init через встроенный флаг? Проще: run_until_depth!
                                self.run_until_depth(saved_frames)?;
                                self.stack.pop(); // отбрасываем return init
                                self.stack.push(Value::Instance(inst));
                            } else {
                                self.stack.truncate(callee_pos);
                                self.stack.push(Value::Instance(inst));
                            }
                        }
                        Value::BoundMethod { receiver, method } => {
                            if method.func.arity != argc + 1 {
                                return Err(format!(
                                    "'{}' {} аргумент эрэйэр, бэрилиннэ {}",
                                    method.func.name,
                                    method.func.arity.saturating_sub(1),
                                    argc
                                ));
                            }
                            let args: Vec<Value> = self.stack.drain(callee_pos + 1..).collect();
                            self.stack.push(Value::Instance(receiver));
                            for a in args {
                                self.stack.push(a);
                            }
                            self.frames.push(CallFrame {
                                closure: method,
                                ip: 0,
                                slot_base: callee_pos + 1,
                            });
                        }
                        Value::Closure(closure) => {
                            if closure.func.arity != argc {
                                return Err(format!(
                                    "'{}' {} аргумент эрэйэр, бэрилиннэ {}",
                                    closure.func.name, closure.func.arity, argc
                                ));
                            }
                            self.frames.push(CallFrame {
                                closure,
                                ip: 0,
                                slot_base: callee_pos + 1,
                            });
                        }
                        Value::Native { name, func } => {
                            let args: Vec<Value> = self.stack.drain(callee_pos + 1..).collect();
                            self.stack.pop(); // callee
                            let result = self.call_native(name, func, &args)?;
                            self.stack.push(result);
                        }
                        Value::HostFn { id, .. } => {
                            let args: Vec<Value> = self.stack.drain(callee_pos + 1..).collect();
                            self.stack.pop(); // callee
                            let res = self.call_host(id, &args, target_depth == 0)?;
                            self.stack.push(res);
                            // The IP already points at the next instruction.
                            if self.callback.tag.is_some() {
                                return Ok(Value::Nil);
                            }
                        }
                        other => return Err(format!("Ыҥырыллыбат объект: {}", other)),
                    }
                }
                OpCode::MakeThunk(argc) => {
                    let callee_pos = self.stack.len() - 1 - argc;
                    let args: Vec<Value> = self.stack.drain(callee_pos + 1..).collect();
                    let callee = self.stack.pop().ok_or("Стек кураанах")?;
                    match callee {
                        Value::Closure(func) => {
                            if func.func.arity != argc {
                                return Err(format!(
                                    "[произнесение] '{}' {} аргумент эрэйэр, бэрилиннэ {}",
                                    func.func.name, func.func.arity, argc
                                ));
                            }
                            self.stack.push(Value::Thunk { func, args });
                        }
                        other => {
                            return Err(format!(
                                "[произнесение] '-ыа' үлэҕэ эрэ туттуллар: {}",
                                other
                            ));
                        }
                    }
                }
                OpCode::Force => {
                    let val = self.stack.pop().ok_or("Стек кураанах")?;
                    match val {
                        Value::Thunk { func, args } => {
                            let callee_pos = self.stack.len();
                            self.stack.push(Value::Closure(func.clone()));
                            for a in args {
                                self.stack.push(a);
                            }
                            self.frames.push(CallFrame {
                                closure: func,
                                ip: 0,
                                slot_base: callee_pos + 1,
                            });
                        }
                        other => self.stack.push(other),
                    }
                }
                #[cfg(target_arch = "wasm32")]
                OpCode::Spawn(_) => {
                    return Err("Потоки Taas доступны только в нативной версии".into());
                }
                #[cfg(not(target_arch = "wasm32"))]
                OpCode::Spawn(argc) => {
                    let callee_pos = self.stack.len() - 1 - argc;
                    let args: Vec<Value> = self.stack.drain(callee_pos + 1..).collect();
                    let callee = self.stack.pop().ok_or("Стек кураанах")?;
                    match callee {
                        Value::Closure(closure) => {
                            if closure.func.arity != argc {
                                return Err(format!(
                                    "'{}' {} аргумент эрэйэр, бэрилиннэ {}",
                                    closure.func.name, closure.func.arity, argc
                                ));
                            }
                            // У потока свой стек: захваченные слова передаются снимком значений
                            let upvalues = closure
                                .upvalues
                                .iter()
                                .map(|u| {
                                    Arc::new(Mutex::new(UpvalueObj::Closed(self.upvalue_get(u))))
                                })
                                .collect();
                            let func = Arc::new(ClosureObj {
                                func: closure.func.clone(),
                                upvalues,
                                module_env: closure.module_env.clone(),
                            });
                            let globals_clone = self.globals.clone();
                            let arguments = self.arguments.clone();
                            let immutable_globals = self.immutable_globals.clone();
                            let global_types = self.global_types.clone();
                            let host_fns = self.host_fns.clone();
                            let modules = self.modules.clone();
                            let packaged_modules = self.packaged_modules.clone();
                            let output = self.output.clone();
                            let error_output = self.error_output.clone();
                            let capture_output = self.capture_output;
                            let step_limit = self.step_limit;
                            let numeric_fast_path = self.numeric_fast_path;
                            thread::spawn(move || {
                                let mut child_vm = Vm::new(capture_output);
                                child_vm.globals = globals_clone;
                                child_vm.arguments = arguments;
                                child_vm.immutable_globals = immutable_globals;
                                child_vm.global_types = global_types;
                                // Хост-функции и модули общие с родителем: иначе
                                // HostFn{id} из родителя индексировал бы пустой список
                                child_vm.host_fns = host_fns;
                                child_vm.modules = modules;
                                child_vm.packaged_modules = packaged_modules;
                                child_vm.output = output;
                                child_vm.error_output = error_output;
                                child_vm.step_limit = step_limit;
                                child_vm.numeric_fast_path = numeric_fast_path;
                                child_vm.stack.push(Value::Closure(func.clone()));
                                for a in args {
                                    child_vm.stack.push(a);
                                }
                                child_vm.frames.push(CallFrame {
                                    closure: func,
                                    ip: 0,
                                    slot_base: 1,
                                });
                                let _ = child_vm.run_existing_frame();
                            });
                        }
                        other => return Err(format!("Тэҥҥэ ыытыллыбат объект: {}", other)),
                    }
                }
                OpCode::Trace => {
                    if let Some(trace) = self.trace.as_mut() {
                        let line = frame.closure.func.chunk.lines[frame.ip - 1];
                        let v = self.stack.last().cloned().unwrap_or(Value::Nil);
                        let entry = trace.entry(line).or_insert((Value::Nil, 0));
                        entry.0 = v;
                        entry.1 += 1;
                    }
                }
                OpCode::Import(ref path) => {
                    // Release the frame borrow before re-entering the VM.
                    let path = path.clone();
                    let module = self.import_module(&path)?;
                    self.stack.push(module);
                }
                OpCode::Return => {
                    let result = self.stack.pop().unwrap_or(Value::Nil);
                    let finished = self.frames.pop().unwrap();
                    self.close_upvalues(finished.slot_base);
                    if self.frames.len() <= target_depth {
                        if target_depth > 0 {
                            self.stack.truncate(finished.slot_base - 1);
                            self.stack.push(result.clone());
                        }
                        return Ok(result);
                    }
                    // Сбросить аргументы и callee со стека
                    self.stack.truncate(finished.slot_base - 1);
                    self.stack.push(result);
                }
            }
        }
    }

    fn binary_num(
        &mut self,
        symbol: &str,
        int_op: fn(i64, i64) -> Option<i64>,
        float_op: fn(f64, f64) -> f64,
        float32_op: fn(f32, f32) -> f32,
    ) -> Result<(), String> {
        let b = self.stack.pop().ok_or("Стек кураанах")?;
        let a = self.stack.pop().ok_or("Стек кураанах")?;
        if matches!((&a, &b), (Value::Matrix(_), _) | (_, Value::Matrix(_))) {
            self.stack
                .push(crate::stdlib::tensor::binary(symbol, a, b)?);
            return Ok(());
        }
        if let Some(value) = vector::binary(&a, &b, float32_op, false)? {
            self.stack.push(Value::Vector32(value));
            return Ok(());
        }
        let res = match (a, b) {
            (Value::Int(x), Value::Int(y)) => {
                Value::Int(int_op(x, y).ok_or("Чыыһыла кээмэйэ таҕыста (overflow)")?)
            }
            (Value::Float(x), Value::Float(y)) => Value::Float(float_op(x, y)),
            (Value::Int(x), Value::Float(y)) => Value::Float(float_op(x as f64, y)),
            (Value::Float(x), Value::Int(y)) => Value::Float(float_op(x, y as f64)),
            (Value::Float32(x), Value::Float32(y)) => Value::Float32(float32_op(x, y)),
            (Value::Float32(_), _) | (_, Value::Float32(_)) => return Err(FLOAT32_MIX.into()),
            _ => return Err("Арифметикаҕа чыыһыла наада".to_string()),
        };
        self.stack.push(res);
        Ok(())
    }

    fn binary_cmp(&mut self, pred: fn(Ordering) -> bool) -> Result<(), String> {
        let b = self.stack.pop().ok_or("Стек кураанах")?;
        let a = self.stack.pop().ok_or("Стек кураанах")?;
        let ord = match (a, b) {
            (Value::Int(a), Value::Int(b)) => Some(a.cmp(&b)),
            (Value::Float(a), Value::Float(b)) => a.partial_cmp(&b),
            (Value::Int(a), Value::Float(b)) => Value::cmp_int_float(a, b),
            (Value::Float(a), Value::Int(b)) => Value::cmp_int_float(b, a).map(Ordering::reverse),
            (Value::Float32(a), Value::Float32(b)) => a.partial_cmp(&b),
            (Value::Float32(_), _) | (_, Value::Float32(_)) => return Err(FLOAT32_MIX.into()),
            _ => return Err("Тэҥнээһиҥҥэ чыыһыла наада".to_string()),
        };
        self.stack.push(Value::Bool(ord.is_some_and(pred)));
        Ok(())
    }
}

pub fn resolve_module_path(base_dir: Option<&Path>, spec: &str) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    let with_ext = if spec.ends_with(".taas") {
        spec.to_string()
    } else {
        format!("{spec}.taas")
    };
    if let Some(base) = base_dir {
        candidates.push(base.join(spec));
        candidates.push(base.join(&with_ext));
        candidates.push(base.join("lib").join(&with_ext));
        if let Some(parent) = base.parent() {
            candidates.push(parent.join("lib").join(&with_ext));
        }
    }
    candidates.push(PathBuf::from("lib").join(&with_ext));
    candidates.push(PathBuf::from(spec));
    candidates.push(PathBuf::from(&with_ext));
    candidates.into_iter().find(|p| p.is_file())
}

const FLOAT32_MIX: &str = "Операция с УЧ32 требует второго УЧ32 или явного преобразования";

fn require_type(value: &Value, ty: CpuType, label: &str) -> Result<(), String> {
    let vector_matches = matches!((ty, value), (CpuType::Vector32(width), Value::Vector32(v))
        if usize::from(width) == v.components().len());
    if vector_matches
        || matches!(
            (ty, value),
            (CpuType::Int, Value::Int(_))
                | (CpuType::Float, Value::Float(_))
                | (CpuType::Float32, Value::Float32(_))
                | (CpuType::Bool, Value::Bool(_))
                | (CpuType::Matrix2, Value::Matrix2(_))
        )
    {
        Ok(())
    } else {
        Err(format!("{label}: ожидался тип {ty}"))
    }
}
