//! Versioned bytecode packages. Data-only constants; no native pointers are serialized.
use crate::{
    chunk::{Chunk, CpuType, OpCode},
    value::{FunctionObj, Value},
};
use std::collections::{BTreeMap, VecDeque};
use std::sync::Arc;
use taas_frontend::diagnostic::SourceFile;

pub const MAX_PACKAGE_BYTES: usize = 64 * 1024 * 1024;
const VERSION: u32 = 12;
const MAGIC: &[u8; 8] = b"TAASBC12";
const LIMIT: usize = 1_000_000;
const DEPTH: usize = 128;

#[derive(Debug)]
pub struct Package {
    pub entry: FunctionObj,
    pub modules: BTreeMap<String, FunctionObj>,
}

fn type_tag(ty: CpuType) -> u8 {
    match ty {
        CpuType::Int => 0,
        CpuType::Float => 1,
        CpuType::Bool => 2,
        CpuType::Float32 => 3,
        CpuType::Vector32(width) => width + 2,
        CpuType::Matrix2 => 7,
    }
}

fn read_type(tag: u8) -> Result<CpuType, String> {
    match tag {
        0 => Ok(CpuType::Int),
        1 => Ok(CpuType::Float),
        2 => Ok(CpuType::Bool),
        3 => Ok(CpuType::Float32),
        4..=6 => Ok(CpuType::Vector32(tag - 2)),
        7 => Ok(CpuType::Matrix2),
        _ => Err("Неверный тип в байткоде".into()),
    }
}

/// Detects accidental corruption; this checksum is not a signature.
pub fn checksum(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf29ce484222325, |hash, byte| {
        (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3)
    })
}

struct Writer(Vec<u8>);
impl Writer {
    fn byte(&mut self, n: u8) {
        self.0.push(n);
    }
    fn num(&mut self, n: usize) -> Result<(), String> {
        let n = u32::try_from(n).map_err(|_| "Число не помещается в формат байткода")?;
        self.0.extend_from_slice(&n.to_le_bytes());
        Ok(())
    }
    fn string(&mut self, s: &str) -> Result<(), String> {
        self.num(s.len())?;
        self.0.extend_from_slice(s.as_bytes());
        Ok(())
    }
    fn function(&mut self, f: &FunctionObj, depth: usize) -> Result<(), String> {
        if depth > DEPTH {
            return Err("Слишком глубокая вложенность функций".into());
        }
        self.string(&f.name)?;
        self.num(f.arity)?;
        self.byte(u8::from(f.source.is_some()));
        if let Some(src) = &f.source {
            self.string(&src.name)?;
            self.string(&src.text)?;
        }
        self.num(f.chunk.constants.len())?;
        for value in &f.chunk.constants {
            match value {
                Value::Nil => self.byte(0),
                Value::Bool(v) => {
                    self.byte(1);
                    self.byte(u8::from(*v));
                }
                Value::Int(v) => {
                    self.byte(2);
                    self.0.extend_from_slice(&v.to_le_bytes());
                }
                Value::Float(v) => {
                    self.byte(3);
                    self.0.extend_from_slice(&v.to_le_bytes());
                }
                Value::Str(v) => {
                    self.byte(4);
                    self.string(v)?;
                }
                Value::Function(v) => {
                    self.byte(5);
                    self.function(v, depth + 1)?;
                }
                _ => return Err("Неподдерживаемая константа байткода".into()),
            }
        }
        self.num(f.chunk.code.len())?;
        for (i, op) in f.chunk.code.iter().enumerate() {
            self.num(*f.chunk.lines.get(i).ok_or("Нет строки инструкции")?)?;
            self.num(*f.chunk.columns.get(i).ok_or("Нет столбца инструкции")?)?;
            self.op(op)?;
        }
        if self.0.len() > MAX_PACKAGE_BYTES {
            return Err("Пакет превышает 64 МиБ".into());
        }
        Ok(())
    }
    fn op(&mut self, op: &OpCode) -> Result<(), String> {
        use OpCode::*;
        match op {
            Const(a) => {
                self.byte(0);
                self.num(*a)?;
            }
            Nil => {
                self.byte(1);
            }
            True => {
                self.byte(2);
            }
            False => {
                self.byte(3);
            }
            Pop => {
                self.byte(4);
            }
            Dup(a) => {
                self.byte(5);
                self.num(*a)?;
            }
            GetLocal(a) => {
                self.byte(6);
                self.num(*a)?;
            }
            SetLocal(a) => {
                self.byte(7);
                self.num(*a)?;
            }
            GetUpvalue(a) => {
                self.byte(8);
                self.num(*a)?;
            }
            SetUpvalue(a) => {
                self.byte(9);
                self.num(*a)?;
            }
            CloseUpvalue => {
                self.byte(10);
            }
            GetGlobal(a) => {
                self.byte(11);
                self.string(a)?;
            }
            DefineGlobal(a, mutable, ty) => {
                self.byte(if ty.is_some() { 51 } else { 12 });
                self.string(a)?;
                self.byte(u8::from(*mutable));
                if let Some(ty) = ty {
                    self.byte(type_tag(*ty));
                }
            }
            ToFloat32 => self.byte(53),
            ToFloat64 => self.byte(54),
            MakeMatrix2 => self.byte(58),
            MakeVector32 { width, args } => {
                self.byte(55);
                self.byte(*width);
                self.byte(*args);
            }
            AssertType(ty, label) => {
                self.byte(52);
                self.byte(type_tag(*ty));
                self.string(label)?;
            }
            SetGlobal(a) => {
                self.byte(13);
                self.string(a)?;
            }
            Add => {
                self.byte(14);
            }
            Sub => {
                self.byte(15);
            }
            MatMul => {
                self.byte(50);
            }
            Mul => {
                self.byte(16);
            }
            Div => {
                self.byte(17);
            }
            Mod => {
                self.byte(18);
            }
            Neg => {
                self.byte(19);
            }
            Not => {
                self.byte(20);
            }
            Eq => {
                self.byte(21);
            }
            Neq => {
                self.byte(22);
            }
            Lt => {
                self.byte(23);
            }
            LtEq => {
                self.byte(24);
            }
            Gt => {
                self.byte(25);
            }
            GtEq => {
                self.byte(26);
            }
            And => {
                self.byte(27);
            }
            Or => {
                self.byte(28);
            }
            In => {
                self.byte(29);
            }
            MakeRange(a) => {
                self.byte(30);
                self.byte(u8::from(*a));
            }
            Jump(a) => {
                self.byte(31);
                self.num(*a)?;
            }
            JumpIfFalse(a) => {
                self.byte(32);
                self.num(*a)?;
            }
            MakeArray(a) => {
                self.byte(33);
                self.num(*a)?;
            }
            GetIndex => {
                self.byte(34);
            }
            SetIndex => {
                self.byte(35);
            }
            DefineClass(a, b) => {
                self.byte(36);
                self.string(a)?;
                self.num(*b)?;
            }
            GetProp(a) => {
                self.byte(37);
                self.string(a)?;
            }
            JumpIfPropTargetNotVector(target) => {
                self.byte(56);
                self.num(*target)?;
            }
            WithVectorComponent(name) => {
                self.byte(57);
                self.string(name)?;
            }
            SetProp(a) => {
                self.byte(38);
                self.string(a)?;
            }
            Call(a) => {
                self.byte(39);
                self.num(*a)?;
            }
            Closure(index, captures) => {
                self.byte(40);
                self.num(*index)?;
                self.num(captures.len())?;
                for (local, slot) in captures {
                    self.byte(u8::from(*local));
                    self.num(*slot)?;
                }
            }
            MakeThunk(a) => {
                self.byte(41);
                self.num(*a)?;
            }
            Force => {
                self.byte(42);
            }
            Spawn(a) => {
                self.byte(43);
                self.num(*a)?;
            }
            Return => {
                self.byte(44);
            }
            Trace => {
                self.byte(45);
            }
            MakeDict(count) => {
                self.byte(49);
                self.num(*count)?;
            }
            IterStart(pairs) => {
                self.byte(47);
                self.byte(u8::from(*pairs));
            }
            IterNext(target, pairs) => {
                self.byte(48);
                self.num(*target)?;
                self.byte(u8::from(*pairs));
            }
            Import(a) => {
                self.byte(46);
                self.string(a)?;
            }
        }
        Ok(())
    }
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}
impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let end = self
            .pos
            .checked_add(n)
            .ok_or("Размер байткода переполнен")?;
        let bytes = self
            .bytes
            .get(self.pos..end)
            .ok_or("Обрезанный пакет байткода")?;
        self.pos = end;
        Ok(bytes)
    }
    fn byte(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }
    fn boolean(&mut self) -> Result<bool, String> {
        match self.byte()? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err("Неверное логическое значение в байткоде".into()),
        }
    }
    fn num(&mut self) -> Result<usize, String> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().map_err(|_| "Неверное число")?) as usize)
    }
    fn count(&mut self) -> Result<usize, String> {
        let n = self.num()?;
        if n > LIMIT || n > self.bytes.len() - self.pos {
            return Err("Недопустимый размер таблицы байткода".into());
        }
        Ok(n)
    }
    fn string(&mut self) -> Result<String, String> {
        let n = self.num()?;
        String::from_utf8(self.take(n)?.to_vec()).map_err(|_| "Неверный UTF-8 в байткоде".into())
    }
    fn function(&mut self, depth: usize) -> Result<FunctionObj, String> {
        if depth > DEPTH {
            return Err("Слишком глубокая вложенность байткода".into());
        }
        let name = self.string()?;
        let arity = self.num()?;
        if arity > LIMIT {
            return Err("Слишком много параметров".into());
        }
        let source = if self.boolean()? {
            Some(Arc::new(SourceFile {
                name: self.string()?,
                text: self.string()?,
            }))
        } else {
            None
        };
        let count = self.count()?;
        let mut constants = Vec::new();
        for _ in 0..count {
            constants.push(match self.byte()? {
                0 => Value::Nil,
                1 => Value::Bool(self.boolean()?),
                2 => Value::Int(i64::from_le_bytes(
                    self.take(8)?.try_into().map_err(|_| "Неверное целое")?,
                )),
                3 => Value::Float(f64::from_le_bytes(
                    self.take(8)?
                        .try_into()
                        .map_err(|_| "Неверное дробное число")?,
                )),
                4 => Value::Str(Arc::new(self.string()?)),
                5 => Value::Function(Arc::new(self.function(depth + 1)?)),
                _ => return Err("Неизвестный тип константы байткода".into()),
            });
        }
        let count = self.count()?;
        let mut code = Vec::new();
        let mut lines = Vec::new();
        let mut columns = Vec::new();
        for _ in 0..count {
            lines.push(self.num()?);
            columns.push(self.num()?);
            code.push(self.op()?);
        }
        Ok(FunctionObj {
            name,
            arity,
            source,
            chunk: Chunk {
                code,
                lines,
                columns,
                constants,
            },
        })
    }
    fn op(&mut self) -> Result<OpCode, String> {
        use OpCode::*;
        Ok(match self.byte()? {
            0 => Const(self.num()?),
            1 => Nil,
            2 => True,
            3 => False,
            4 => Pop,
            5 => Dup(self.num()?),
            6 => GetLocal(self.num()?),
            7 => SetLocal(self.num()?),
            8 => GetUpvalue(self.num()?),
            9 => SetUpvalue(self.num()?),
            10 => CloseUpvalue,
            11 => GetGlobal(self.string()?),
            12 => DefineGlobal(self.string()?, self.boolean()?, None),
            13 => SetGlobal(self.string()?),
            14 => Add,
            15 => Sub,
            16 => Mul,
            17 => Div,
            18 => Mod,
            19 => Neg,
            20 => Not,
            21 => Eq,
            22 => Neq,
            23 => Lt,
            24 => LtEq,
            25 => Gt,
            26 => GtEq,
            27 => And,
            28 => Or,
            29 => In,
            30 => MakeRange(self.boolean()?),
            31 => Jump(self.num()?),
            32 => JumpIfFalse(self.num()?),
            33 => MakeArray(self.num()?),
            34 => GetIndex,
            35 => SetIndex,
            36 => DefineClass(self.string()?, self.num()?),
            37 => GetProp(self.string()?),
            38 => SetProp(self.string()?),
            39 => Call(self.num()?),
            40 => {
                let index = self.num()?;
                let count = self.count()?;
                let mut captures = Vec::new();
                for _ in 0..count {
                    captures.push((self.boolean()?, self.num()?));
                }
                Closure(index, captures)
            }
            41 => MakeThunk(self.num()?),
            42 => Force,
            43 => Spawn(self.num()?),
            44 => Return,
            45 => Trace,
            46 => Import(self.string()?),
            47 => IterStart(self.boolean()?),
            48 => IterNext(self.num()?, self.boolean()?),
            49 => MakeDict(self.num()?),
            50 => MatMul,
            51 => DefineGlobal(
                self.string()?,
                self.boolean()?,
                Some(read_type(self.byte()?)?),
            ),
            53 => ToFloat32,
            54 => ToFloat64,
            58 => MakeMatrix2,
            56 => JumpIfPropTargetNotVector(self.num()?),
            57 => WithVectorComponent(self.string()?),
            55 => {
                let width = self.byte()?;
                let args = self.byte()?;
                if !(2..=4).contains(&width) || args > width {
                    return Err("Неверная ширина или число аргументов вектора".into());
                }
                MakeVector32 { width, args }
            }
            52 => AssertType(read_type(self.byte()?)?, self.string()?),
            _ => return Err("Неизвестная инструкция байткода".into()),
        })
    }
}

pub fn encode(package: &Package) -> Result<Vec<u8>, String> {
    verify(&package.entry, 0, 0)?;
    for function in package.modules.values() {
        verify(function, 0, 0)?;
    }
    let mut body = Writer(Vec::new());
    body.function(&package.entry, 0)?;
    body.num(package.modules.len())?;
    for (name, function) in &package.modules {
        body.string(name)?;
        body.function(function, 0)?;
    }
    if body.0.len() > MAX_PACKAGE_BYTES {
        return Err("Пакет превышает 64 МиБ".into());
    }
    let mut bytes = Vec::new();
    bytes.extend_from_slice(MAGIC);
    bytes.extend_from_slice(&VERSION.to_le_bytes());
    bytes.extend_from_slice(&(body.0.len() as u64).to_le_bytes());
    bytes.extend_from_slice(&checksum(&body.0).to_le_bytes());
    bytes.extend(body.0);
    Ok(bytes)
}

pub fn decode(bytes: &[u8]) -> Result<Package, String> {
    if bytes.len() > MAX_PACKAGE_BYTES + 28 {
        return Err("Пакет превышает 64 МиБ".into());
    }
    let mut r = Reader { bytes, pos: 0 };
    let version = match r.take(8)? {
        b"TAASBC07" => 7,
        b"TAASBC08" => 8,
        b"TAASBC09" => 9,
        b"TAASBC10" => 10,
        b"TAASBC11" => 11,
        magic if magic == MAGIC => VERSION,
        _ => return Err("Неверная сигнатура байткода".into()),
    };
    if r.num()? != version as usize {
        return Err("Неподдерживаемая версия байткода".into());
    }
    let length = u64::from_le_bytes(r.take(8)?.try_into().map_err(|_| "Неверный размер")?);
    let expected = u64::from_le_bytes(
        r.take(8)?
            .try_into()
            .map_err(|_| "Неверная контрольная сумма")?,
    );
    if length != (bytes.len() - r.pos) as u64 {
        return Err("Размер пакета байткода не совпадает".into());
    }
    if checksum(&bytes[r.pos..]) != expected {
        return Err("Контрольная сумма байткода не совпадает".into());
    }
    let entry = r.function(0)?;
    let count = r.count()?;
    let mut modules = BTreeMap::new();
    for _ in 0..count {
        let name = r.string()?;
        if modules.insert(name, r.function(0)?).is_some() {
            return Err("Повтор модуля в пакете".into());
        }
    }
    if r.pos != bytes.len() {
        return Err("Лишние данные в пакете байткода".into());
    }
    if entry.arity != 0 || modules.values().any(|f| f.arity != 0) {
        return Err("Точка входа не принимает параметры".into());
    }
    verify(&entry, 0, 0)?;
    for function in modules.values() {
        verify(function, 0, 0)?;
    }
    Ok(Package { entry, modules })
}

/// Validate control flow, stack heights, constant and capture indexes before execution.
fn verify(f: &FunctionObj, captures: usize, depth: usize) -> Result<(), String> {
    use OpCode::*;
    if depth > DEPTH
        || f.arity > LIMIT
        || f.chunk.constants.len() > LIMIT
        || f.chunk.code.len() > LIMIT
        || f.chunk.code.is_empty()
        || f.chunk.code.len() != f.chunk.lines.len()
        || f.chunk.code.len() != f.chunk.columns.len()
    {
        return Err("Неверная структура функции байткода".into());
    }
    let len = f.chunk.code.len();
    // Validate even unreachable instructions: malformed operands must never enter the VM.
    for op in &f.chunk.code {
        match op {
            Const(i) if *i >= f.chunk.constants.len() => {
                return Err("Неверный индекс константы".into());
            }
            Jump(i) | JumpIfFalse(i) | JumpIfPropTargetNotVector(i) | IterNext(i, _)
                if *i >= len =>
            {
                return Err("Переход за границы байткода".into());
            }
            GetUpvalue(i) | SetUpvalue(i) if *i >= captures => {
                return Err("Неверный индекс захвата".into());
            }
            Closure(i, desc) => {
                let Some(Value::Function(nested)) = f.chunk.constants.get(*i) else {
                    return Err("Closure требует константу функции".into());
                };
                for (local, slot) in desc {
                    if !local && *slot >= captures {
                        return Err("Неверный внешний захват".into());
                    }
                }
                verify(nested, desc.len(), depth + 1)?;
            }
            _ => {}
        }
    }
    let mut heights = vec![None; len];
    let mut work = VecDeque::from([(0, f.arity)]);
    while let Some((ip, height)) = work.pop_front() {
        if let Some(previous) = heights[ip] {
            if previous != height {
                return Err("Несогласованный стек на переходе".into());
            }
            continue;
        }
        heights[ip] = Some(height);
        let op = &f.chunk.code[ip];
        let (required, pop, push) = match op {
            Const(_) | Nil | True | False | GetGlobal(_) | Import(_) => (0, 0, 1),
            GetLocal(slot) => {
                if *slot >= height {
                    return Err("Чтение за границами локальных переменных".into());
                }
                (0, 0, 1)
            }
            SetLocal(slot) => {
                if *slot >= height {
                    return Err("Запись за границами локальных переменных".into());
                }
                (1, 0, 0)
            }
            GetUpvalue(_) => (0, 0, 1),
            SetUpvalue(_) | SetGlobal(_) | AssertType(..) | ToFloat32 | ToFloat64 | Trace => {
                (1, 0, 0)
            }
            Pop | DefineGlobal(..) | CloseUpvalue => (1, 1, 0),
            Dup(n) => (*n, 0, *n),
            Add | Sub | Mul | MatMul | Div | Mod | Eq | Neq | Lt | LtEq | Gt | GtEq | And | Or
            | In | MakeRange(_) | GetIndex => (2, 2, 1),
            Neg | Not | Force | GetProp(_) | IterStart(_) => (1, 1, 1),
            IterNext(_, pairs) => (1, 1, if *pairs { 2 } else { 1 }),
            SetIndex => (3, 3, 1),
            SetProp(_) | WithVectorComponent(_) | MakeMatrix2 => (2, 2, 1),
            JumpIfPropTargetNotVector(_) => (2, 0, 0),
            MakeArray(n) => (*n, *n, 1),
            MakeVector32 { width, args } => {
                if !(2..=4).contains(width) || args > width {
                    return Err("Неверная ширина или число аргументов вектора".into());
                }
                (*args as usize, *args as usize, 1)
            }
            MakeDict(n) => {
                let n = n.checked_mul(2).ok_or("Размер словаря переполнен")?;
                (n, n, 1)
            }
            DefineClass(_, n) => {
                let n = n.checked_mul(2).ok_or("Размер класса переполнен")?;
                (n, n, 1)
            }
            Call(n) | MakeThunk(n) => {
                let n = n.checked_add(1).ok_or("Размер вызова переполнен")?;
                (n, n, 1)
            }
            Spawn(n) => {
                let n = n.checked_add(1).ok_or("Размер запуска переполнен")?;
                (n, n, 0)
            }
            Closure(_, desc) => {
                for (local, slot) in desc {
                    if *local && *slot > height {
                        return Err("Неверный локальный захват".into());
                    }
                }
                (0, 0, 1)
            }
            Jump(_) => (0, 0, 0),
            JumpIfFalse(_) => (1, 1, 0),
            Return => (1, 1, 0),
        };
        if height < required {
            return Err("Опустошение стека байткода".into());
        }
        let next = height
            .checked_sub(pop)
            .and_then(|n| n.checked_add(push))
            .filter(|n| *n <= LIMIT)
            .ok_or("Стек байткода слишком велик")?;
        match op {
            Return => {}
            Jump(target) => work.push_back((*target, next)),
            IterNext(target, _) => {
                work.push_back((*target, height - 1));
                if ip + 1 >= len {
                    return Err("Выход за конец функции".into());
                }
                work.push_back((ip + 1, next));
            }
            JumpIfFalse(target) | JumpIfPropTargetNotVector(target) => {
                work.push_back((*target, next));
                if ip + 1 >= len {
                    return Err("Выход за конец функции".into());
                }
                work.push_back((ip + 1, next));
            }
            _ => {
                if ip + 1 >= len {
                    return Err("Отсутствует возврат функции".into());
                }
                work.push_back((ip + 1, next));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn package() -> Package {
        Package {
            entry: crate::compile_source_named("үлэ f(x) { биэр x + 1 }; суруй(f(2))", "саха.taas")
                .unwrap(),
            modules: BTreeMap::new(),
        }
    }

    #[test]
    fn mismatched_instruction_location_table_is_rejected() {
        let mut original = package();
        original.entry.chunk.columns.pop();
        assert!(encode(&original).is_err());
    }

    #[test]
    fn bytecode_roundtrip_preserves_nested_functions_and_source() {
        let original = package();
        let bytes = encode(&original).unwrap();
        let restored = decode(&bytes).unwrap();
        assert_eq!(
            format!("{:?}", original.entry.chunk.code),
            format!("{:?}", restored.entry.chunk.code)
        );
        assert_eq!(restored.entry.source.as_ref().unwrap().name, "саха.taas");
        assert_eq!(original.entry.chunk.lines, restored.entry.chunk.lines);
        assert_eq!(original.entry.chunk.columns, restored.entry.chunk.columns);
        let nested = restored
            .entry
            .chunk
            .constants
            .iter()
            .find_map(|value| match value {
                Value::Function(f) => Some(f),
                _ => None,
            })
            .unwrap();
        assert_eq!(nested.source.as_ref().unwrap().name, "саха.taas");
        assert_eq!(encode(&restored).unwrap(), bytes);
    }

    #[test]
    fn corrupt_truncated_and_future_packages_are_rejected() {
        let bytes = encode(&package()).unwrap();
        for length in 0..bytes.len() {
            assert!(decode(&bytes[..length]).is_err(), "prefix {length}");
        }
        let mut corrupt = bytes.clone();
        *corrupt.last_mut().unwrap() ^= 1;
        assert!(decode(&corrupt).unwrap_err().contains("сумма"));
        let mut future = bytes.clone();
        future[8] = (VERSION + 1) as u8;
        assert!(decode(&future).unwrap_err().contains("версия"));
        let mut extra = bytes;
        extra.push(0);
        assert!(decode(&extra).is_err());
    }

    fn unchecked(f: &FunctionObj) -> Vec<u8> {
        let mut body = Writer(Vec::new());
        body.function(f, 0).unwrap();
        body.num(0).unwrap();
        let mut bytes = Vec::new();
        bytes.extend(MAGIC);
        bytes.extend(VERSION.to_le_bytes());
        bytes.extend((body.0.len() as u64).to_le_bytes());
        bytes.extend(checksum(&body.0).to_le_bytes());
        bytes.extend(body.0);
        bytes
    }

    #[test]
    fn validator_checks_operands_and_stack_even_with_correct_checksum() {
        for code in [
            vec![OpCode::Const(999), OpCode::Return],
            vec![OpCode::Jump(999)],
            vec![OpCode::IterNext(999, false)],
            vec![OpCode::IterStart(false), OpCode::Return],
            vec![OpCode::MakeDict(1), OpCode::Return],
            vec![OpCode::MatMul, OpCode::Return],
            vec![OpCode::Call(1), OpCode::Return],
            vec![OpCode::GetLocal(1), OpCode::Return],
            vec![OpCode::GetUpvalue(0), OpCode::Return],
            vec![OpCode::Closure(999, vec![]), OpCode::Return],
            vec![OpCode::Nil],
            vec![
                OpCode::True,
                OpCode::JumpIfFalse(4),
                OpCode::Nil,
                OpCode::Jump(4),
                OpCode::Nil,
                OpCode::Return,
            ],
        ] {
            let mut f = package().entry;
            f.chunk.lines = vec![1; code.len()];
            f.chunk.columns = vec![1; code.len()];
            f.chunk.code = code;
            assert!(
                encode(&Package {
                    entry: f.clone(),
                    modules: BTreeMap::new()
                })
                .is_err()
            );
            assert!(decode(&unchecked(&f)).is_err());
        }
        assert!(
            Reader {
                bytes: &[255],
                pos: 0
            }
            .op()
            .is_err()
        );
        assert!(
            Reader {
                bytes: &[255, 255, 255, 255],
                pos: 0
            }
            .count()
            .is_err()
        );
    }

    #[test]
    fn every_language_example_passes_bytecode_validation() {
        for source in [
            include_str!("../../../examples/hello.taas"),
            include_str!("../../../examples/classes.taas"),
            include_str!("../../../examples/scopes.taas"),
            include_str!("../../../examples/operators.taas"),
            include_str!("../../../examples/tal.taas"),
            include_str!("../../../examples/sov_demo.taas"),
            include_str!("../../../examples/v1_speech.taas"),
        ] {
            let package = Package {
                entry: crate::compile_source(source).unwrap(),
                modules: BTreeMap::new(),
            };
            let bytes = encode(&package).unwrap();
            decode(&bytes).unwrap();
        }
    }
}
