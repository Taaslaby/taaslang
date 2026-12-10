use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::thread;

use taas_bytecode::chunk::OpCode;
use taas_bytecode::value::{
    ClassObj, ClosureObj, FunctionObj, InstanceObj, UpvalueObj, UpvalueRef, Value,
};

use crate::builtins::dsp::{to_samples, PLAY_FN};
use crate::builtins::register_builtins;

struct CallFrame {
    closure: Arc<ClosureObj>,
    ip: usize,
    slot_base: usize,
}

pub struct Vm {
    stack: Vec<Value>,
    frames: Vec<CallFrame>,
    globals: HashMap<String, Value>,
    open_upvalues: Vec<UpvalueRef>,
    output: Arc<Mutex<Vec<String>>>,
    capture_output: bool,
    step_limit: Option<u64>,
    steps: u64,
    /// строка -> (последнее значение, сколько раз записано)
    trace: Option<HashMap<usize, (Value, u64)>>,
    /// Последний сигнал, переданный в `иһит`
    audio: Option<Vec<f32>>,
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
            open_upvalues: Vec::new(),
            output: Arc::new(Mutex::new(Vec::new())),
            capture_output,
            step_limit: None,
            steps: 0,
            trace: None,
            audio: None,
        };
        register_builtins(&mut vm.globals);
        vm
    }

    pub fn take_output(&mut self) -> Vec<String> {
        std::mem::take(&mut *self.output.lock().unwrap())
    }

    /// Ограничивает число инструкций за один `run` (защита от вечных циклов в студии).
    pub fn set_step_limit(&mut self, limit: Option<u64>) {
        self.step_limit = limit;
    }

    /// Сигнал из последнего `иһит(...)`, если он был.
    pub fn take_audio(&mut self) -> Option<Vec<f32>> {
        self.audio.take()
    }

    /// Задаёт глобальное слово до запуска (например, время живого кода).
    pub fn set_global(&mut self, name: &str, value: Value) {
        self.globals.insert(name.to_string(), value);
    }

    /// Включает запись значений `баар`/`=` по строкам (для показа в редакторе).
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
            .and_then(|f| f.closure.func.chunk.lines.get(f.ip.saturating_sub(1)).copied())
            .unwrap_or(0)
    }

    pub fn run(&mut self, main_fn: FunctionObj) -> Result<Value, String> {
        self.steps = 0;
        self.frames.push(CallFrame {
            closure: Arc::new(ClosureObj {
                func: Arc::new(main_fn),
                upvalues: Vec::new(),
            }),
            ip: 0,
            slot_base: 0,
        });
        let res = self.run_existing_frame().map_err(|e| match self.current_line() {
            0 => e,
            line => format!("Толоруу сыыһата ({}): {}", line, e),
        });
        if res.is_err() {
            // После ошибки ВМ должна остаться пригодной (REPL)
            self.stack.clear();
            self.frames.clear();
            self.open_upvalues.clear();
        }
        res
    }

    fn capture_upvalue(&mut self, slot: usize) -> UpvalueRef {
        let existing = self
            .open_upvalues
            .iter()
            .find(|u| matches!(*u.lock().unwrap(), UpvalueObj::Open(s) if s == slot));
        if let Some(u) = existing {
            return u.clone();
        }
        let u = Arc::new(Mutex::new(UpvalueObj::Open(slot)));
        self.open_upvalues.push(u.clone());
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
                        "[тыын] Программа {} хамсаныыттан ордук этэр — бүппэт цикл буолуон сөп",
                        limit
                    ));
                }
            }
            let frame = self.frames.last_mut().ok_or("ВМ стега кураанах")?;
            let op = frame.closure.func.chunk.code[frame.ip].clone();
            frame.ip += 1;

            match op {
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
                    let v = self.stack[base + slot].clone();
                    self.stack.push(v);
                }
                OpCode::SetLocal(slot) => {
                    let base = frame.slot_base;
                    let v = self.stack.last().cloned().ok_or("Стек кураанах")?;
                    self.stack[base + slot] = v;
                }
                OpCode::DefineGlobal(name) => {
                    let v = self.stack.pop().ok_or("Стек кураанах")?;
                    self.globals.insert(name, v);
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
                OpCode::Closure(idx, descs) => {
                    let Value::Function(func) = frame.closure.func.chunk.constants[idx].clone()
                    else {
                        return Err("Closure: үлэ күүтүллэр".to_string());
                    };
                    let base = frame.slot_base;
                    let parent = frame.closure.clone();
                    let upvalues = descs
                        .iter()
                        .map(|&(is_local, i)| {
                            if is_local {
                                self.capture_upvalue(base + i)
                            } else {
                                parent.upvalues[i].clone()
                            }
                        })
                        .collect();
                    self.stack
                        .push(Value::Closure(Arc::new(ClosureObj { func, upvalues })));
                }
                OpCode::GetGlobal(name) => {
                    if let Some(v) = self.globals.get(&name).cloned() {
                        self.stack.push(v);
                    } else {
                        return Err(format!("Биллибэт переменнай: '{}'", name));
                    }
                }
                OpCode::SetGlobal(name) => {
                    let v = self.stack.last().cloned().ok_or("Стек кураанах")?;
                    let slot = self
                        .globals
                        .get_mut(&name)
                        .ok_or_else(|| format!("Биллибэт переменнай: '{}'", name))?;
                    *slot = v;
                }
                OpCode::Add => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    let res = match (a, b) {
                        (Value::Int(x), Value::Int(y)) => Value::Int(x + y),
                        (Value::Float(x), Value::Float(y)) => Value::Float(x + y),
                        (Value::Int(x), Value::Float(y)) => Value::Float(x as f64 + y),
                        (Value::Float(x), Value::Int(y)) => Value::Float(x + y as f64),
                        (Value::Str(x), y) => Value::Str(Arc::new(format!("{}{}", x, y))),
                        (x, Value::Str(y)) => Value::Str(Arc::new(format!("{}{}", x, y))),
                        (x, y) => return Err(format!("Эбиллибэт тииптэр: {:?} + {:?}", x, y)),
                    };
                    self.stack.push(res);
                }
                OpCode::Sub => self.binary_num(|a, b| a - b, |a, b| a - b)?,
                OpCode::Mul => self.binary_num(|a, b| a * b, |a, b| a * b)?,
                OpCode::Div => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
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
                        (Value::Int(x), Value::Int(y)) if y != 0 => {
                            self.stack.push(Value::Int(x % y))
                        }
                        _ => return Err("% оператор бүтүн чыыһылаларга эрэ туттуллар".to_string()),
                    }
                }
                OpCode::Neg => {
                    let v = self.stack.pop().ok_or("Стек кураанах")?;
                    match v {
                        Value::Int(i) => self.stack.push(Value::Int(-i)),
                        Value::Float(f) => self.stack.push(Value::Float(-f)),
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
                OpCode::Lt => self.binary_cmp(|a, b| a < b)?,
                OpCode::LtEq => self.binary_cmp(|a, b| a <= b)?,
                OpCode::Gt => self.binary_cmp(|a, b| a > b)?,
                OpCode::GtEq => self.binary_cmp(|a, b| a >= b)?,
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
                OpCode::MakeRange => {
                    let b = self.stack.pop().ok_or("Стек кураанах")?;
                    let a = self.stack.pop().ok_or("Стек кураанах")?;
                    match (a, b) {
                        (Value::Int(x), Value::Int(y)) => {
                            let (lo, hi) = if x <= y { (x, y) } else { (y, x) };
                            self.stack.push(Value::Range(lo, hi));
                        }
                        _ => return Err("Диапазон (тэн..дылы) бүтүн чыыһылалары эрэйэр".to_string()),
                    }
                }
                OpCode::In => {
                    let container = self.stack.pop().ok_or("Стек кураанах")?;
                    let item = self.stack.pop().ok_or("Стек кураанах")?;
                    let found = match (&item, &container) {
                        (Value::Int(x), Value::Range(lo, hi)) => *x >= *lo && *x <= *hi,
                        (Value::Float(x), Value::Range(lo, hi)) => *x >= *lo as f64 && *x <= *hi as f64,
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
                OpCode::MakeArray(n) => {
                    let start = self.stack.len() - n;
                    let items = self.stack.drain(start..).collect();
                    self.stack.push(Value::Array(Arc::new(Mutex::new(items))));
                }
                OpCode::GetIndex => {
                    let idx_val = self.stack.pop().ok_or("Стек кураанах")?;
                    let target = self.stack.pop().ok_or("Стек кураанах")?;
                    let idx = match idx_val {
                        Value::Int(i) if i >= 0 => i as usize,
                        _ => return Err("Индекс бүтүн уонна >= 0 буолуохтаах".to_string()),
                    };
                    match target {
                        Value::Array(arr) => {
                            let borrow = arr.lock().unwrap();
                            let v = borrow
                                .get(idx)
                                .cloned()
                                .ok_or_else(|| format!("Индекс {} таһыгар таҕыста", idx))?;
                            self.stack.push(v);
                        }
                        _ => return Err("Индексация тиһиккэ эрэ туттуллар".to_string()),
                    }
                }
                OpCode::SetIndex => {
                    let val = self.stack.pop().ok_or("Стек кураанах")?;
                    let idx_val = self.stack.pop().ok_or("Стек кураанах")?;
                    let target = self.stack.pop().ok_or("Стек кураанах")?;
                    let idx = match idx_val {
                        Value::Int(i) if i >= 0 => i as usize,
                        _ => return Err("Индекс бүтүн уонна >= 0 буолуохтаах".to_string()),
                    };
                    match target {
                        Value::Array(arr) => {
                            let mut borrow = arr.lock().unwrap();
                            if idx >= borrow.len() {
                                return Err(format!("Индекс {} таһыгар таҕыста", idx));
                            }
                            borrow[idx] = val.clone();
                            self.stack.push(val);
                        }
                        _ => return Err("Индексация тиһиккэ эрэ туттуллар".to_string()),
                    }
                }
                OpCode::DefineClass(name, method_count) => {
                    let mut methods = HashMap::new();
                    for _ in 0..method_count {
                        let fval = self.stack.pop().ok_or("Стек кураанах")?;
                        let kval = self.stack.pop().ok_or("Стек кураанах")?;
                        if let (Value::Str(mname), Value::Closure(func)) = (kval, fval) {
                            methods.insert((*mname).clone(), func);
                        }
                    }
                    self.stack
                        .push(Value::Class(Arc::new(ClassObj { name, methods })));
                }
                OpCode::GetProp(name) => {
                    let obj = self.stack.pop().ok_or("Стек кураанах")?;
                    match obj {
                        Value::Instance(inst) => {
                            let field_val = inst.fields.lock().unwrap().get(&name).cloned();
                            if let Some(v) = field_val {
                                self.stack.push(v);
                            } else if let Some(method) = inst.class.methods.get(&name).cloned() {
                                self.stack.push(Value::BoundMethod {
                                    receiver: inst,
                                    method,
                                });
                            } else {
                                return Err(format!(
                                    "[слышимость] '{}' иһигэр '{}' диэн суох",
                                    inst.class.name, name
                                ));
                            }
                        }
                        other => {
                            return Err(format!("'{}' объект буолбатах (.{})", other, name));
                        }
                    }
                }
                OpCode::SetProp(name) => {
                    let val = self.stack.pop().ok_or("Стек кураанах")?;
                    let obj = self.stack.pop().ok_or("Стек кураанах")?;
                    match obj {
                        Value::Instance(inst) => {
                            inst.fields.lock().unwrap().insert(name, val.clone());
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
                                let args: Vec<Value> =
                                    self.stack.drain(callee_pos + 1..).collect();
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
                            if name == "суруй" {
                                let line = args
                                    .iter()
                                    .map(|v| format!("{}", v))
                                    .collect::<Vec<_>>()
                                    .join(" ");
                                if self.capture_output {
                                    self.output.lock().unwrap().push(line);
                                } else {
                                    println!("{}", line);
                                }
                                self.stack.push(Value::Nil);
                            } else {
                                let res = func(&args)?;
                                if name == PLAY_FN {
                                    let samples = to_samples(&args[0], PLAY_FN)?;
                                    self.audio = Some(samples.into_iter().map(|x| x as f32).collect());
                                }
                                self.stack.push(res);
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
                            ))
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
                                .map(|u| Arc::new(Mutex::new(UpvalueObj::Closed(self.upvalue_get(u)))))
                                .collect();
                            let func = Arc::new(ClosureObj {
                                func: closure.func.clone(),
                                upvalues,
                            });
                            let globals_clone = self.globals.clone();
                            let output = self.output.clone();
                            let capture_output = self.capture_output;
                            let step_limit = self.step_limit;
                            thread::spawn(move || {
                                let mut child_vm = Vm::new(capture_output);
                                child_vm.globals = globals_clone;
                                child_vm.output = output;
                                child_vm.step_limit = step_limit;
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
        int_op: fn(i64, i64) -> i64,
        float_op: fn(f64, f64) -> f64,
    ) -> Result<(), String> {
        let b = self.stack.pop().ok_or("Стек кураанах")?;
        let a = self.stack.pop().ok_or("Стек кураанах")?;
        let res = match (a, b) {
            (Value::Int(x), Value::Int(y)) => Value::Int(int_op(x, y)),
            (Value::Float(x), Value::Float(y)) => Value::Float(float_op(x, y)),
            (Value::Int(x), Value::Float(y)) => Value::Float(float_op(x as f64, y)),
            (Value::Float(x), Value::Int(y)) => Value::Float(float_op(x, y as f64)),
            _ => return Err("Арифметикаҕа чыыһыла наада".to_string()),
        };
        self.stack.push(res);
        Ok(())
    }

    fn binary_cmp(&mut self, cmp: fn(f64, f64) -> bool) -> Result<(), String> {
        let b = self.stack.pop().ok_or("Стек кураанах")?;
        let a = self.stack.pop().ok_or("Стек кураанах")?;
        let (fa, fb) = (
            a.as_f64().ok_or("Тэҥнээһиҥҥэ чыыһыла наада")?,
            b.as_f64().ok_or("Тэҥнээһиҥҥэ чыыһыла наада")?,
        );
        self.stack.push(Value::Bool(cmp(fa, fb)));
        Ok(())
    }
}
