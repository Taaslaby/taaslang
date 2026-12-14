pub const MODULE_NAMES: &[&str] = &["файл", "таас", "строка", "тензор"];
pub mod file;
pub mod string;
pub mod taas;
pub mod tensor;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use taas_bytecode::value::{ModuleObj, NativeFn, Value};

use crate::runtime::Vm;

/// Конструктор нативного модуля: позволяет в пару строк собрать библиотеку для `киллэр`.
pub struct ModuleBuilder {
    name: String,
    exports: HashMap<String, Value>,
}

impl ModuleBuilder {
    pub fn new(name: &str) -> Self {
        Self {
            name: name.to_string(),
            exports: HashMap::new(),
        }
    }

    pub fn native(mut self, name: &'static str, func: NativeFn) -> Self {
        self.exports
            .insert(name.to_string(), Value::Native { name, func });
        self
    }

    pub fn host<F>(mut self, vm: &mut Vm, name: &str, func: F) -> Self
    where
        F: Fn(&mut Vm, &[Value]) -> Result<Value, String> + Send + Sync + 'static,
    {
        let v = vm.add_host_fn(name, func);
        self.exports.insert(name.to_string(), v);
        self
    }

    pub fn val(mut self, name: &str, value: Value) -> Self {
        self.exports.insert(name.to_string(), value);
        self
    }

    pub fn build(self) -> Value {
        Value::Module(Arc::new(ModuleObj {
            name: self.name,
            exports: Mutex::new(self.exports),
        }))
    }
}

/// Регистрирует встроенные стандартные модули (`файл`, `таас`, `строка`, `тензор`).
pub fn register_stdlib(vm: &mut Vm) {
    #[cfg(not(target_arch = "wasm32"))]
    vm.register_module("файл", file::build());
    vm.register_module("таас", taas::build());
    vm.register_module("строка", string::build());
    vm.register_module("тензор", tensor::build());
}
