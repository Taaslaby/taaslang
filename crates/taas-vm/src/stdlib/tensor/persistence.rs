//! Data-only JSON: an object mapping parameter names to rectangular numeric arrays.
use super::{arity, cells, Matrix, NativeResult};
use std::collections::BTreeMap;
use std::fmt::Write as FmtWrite;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use taas_bytecode::value::Value;

const MAX_BYTES: usize = 64 * 1024 * 1024;
const MAX_PARAMETERS: usize = 1024;
const MAX_CELLS: usize = 1_000_000;
const MAX_NAME: usize = 1024;
static SAVE_NONCE: AtomicU64 = AtomicU64::new(0);

fn path<'a>(args: &'a [Value], name: &str) -> Result<&'a str, String> {
    match &args[0] {
        Value::Str(path) => Ok(path),
        _ => Err(format!("тензор.{name}: путь должен быть строкой")),
    }
}

fn quote(value: &str, output: &mut String) {
    output.push('"');
    for ch in value.chars() {
        match ch {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            c if c < ' ' => {
                let _ = write!(output, "\\u{:04x}", c as u32);
            }
            c => output.push(c),
        }
    }
    output.push('"');
}

fn encode(model: &Value) -> Result<String, String> {
    let Value::Dict(parameters) = model else {
        return Err("модель должна быть словарём именованных матриц".into());
    };
    let parameters = parameters.lock().map_err(|_| "модель недоступна")?.clone();
    if parameters.len() > MAX_PARAMETERS {
        return Err("слишком много параметров модели".into());
    }
    let mut total = 0usize;
    let mut output = String::from("{\n");
    for (index, (name, value)) in parameters.iter().enumerate() {
        if name.len() > MAX_NAME {
            return Err("имя параметра превышает 1024 байта".into());
        }
        let matrix = Matrix::read(value, "сохранить")?;
        total = total
            .checked_add(matrix.data.len())
            .filter(|n| *n <= MAX_CELLS)
            .ok_or("в модели больше 1 000 000 чисел")?;
        if index > 0 {
            output.push_str(",\n");
        }
        output.push_str("  ");
        quote(name, &mut output);
        output.push_str(": [");
        for (row_index, row) in matrix.data.chunks(matrix.cols).enumerate() {
            if row_index > 0 {
                output.push_str(", ");
            }
            output.push('[');
            for (column, n) in row.iter().enumerate() {
                if column > 0 {
                    output.push_str(", ");
                }
                let _ = write!(output, "{n}");
                if output.len() > MAX_BYTES {
                    return Err("JSON модели превышает 64 МиБ".into());
                }
            }
            output.push(']');
        }
        output.push(']');
    }
    output.push_str("\n}\n");
    if output.len() > MAX_BYTES {
        return Err("JSON модели превышает 64 МиБ".into());
    }
    Ok(output)
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
    total: usize,
}
impl Reader<'_> {
    fn error(&self, detail: &str) -> String {
        format!("JSON модели, байт {}: {}", self.pos + 1, detail)
    }
    fn whitespace(&mut self) {
        while self
            .bytes
            .get(self.pos)
            .is_some_and(|b| matches!(b, b' ' | b'\r' | b'\n' | b'\t'))
        {
            self.pos += 1;
        }
    }
    fn accept(&mut self, byte: u8) -> bool {
        self.whitespace();
        if self.bytes.get(self.pos) == Some(&byte) {
            self.pos += 1;
            true
        } else {
            false
        }
    }
    fn expect(&mut self, byte: u8) -> Result<(), String> {
        if self.accept(byte) {
            Ok(())
        } else {
            Err(self.error(&format!("ожидалось '{}'", byte as char)))
        }
    }
    fn hex(&mut self) -> Result<u32, String> {
        let mut value = 0;
        for _ in 0..4 {
            let byte = *self
                .bytes
                .get(self.pos)
                .ok_or_else(|| self.error("неполный Unicode escape"))?;
            let digit = (byte as char)
                .to_digit(16)
                .ok_or_else(|| self.error("неверный Unicode escape"))?;
            value = value * 16 + digit;
            self.pos += 1;
        }
        Ok(value)
    }
    fn string(&mut self) -> Result<String, String> {
        self.expect(b'"')?;
        let mut bytes = Vec::new();
        loop {
            let byte = *self
                .bytes
                .get(self.pos)
                .ok_or_else(|| self.error("не закрыта строка"))?;
            self.pos += 1;
            match byte {
                b'"' => break,
                b'\\' => {
                    let escape = *self
                        .bytes
                        .get(self.pos)
                        .ok_or_else(|| self.error("неполный escape"))?;
                    self.pos += 1;
                    match escape {
                        b'"' | b'\\' | b'/' => bytes.push(escape),
                        b'b' => bytes.push(8),
                        b'f' => bytes.push(12),
                        b'n' => bytes.push(b'\n'),
                        b'r' => bytes.push(b'\r'),
                        b't' => bytes.push(b'\t'),
                        b'u' => {
                            let mut code = self.hex()?;
                            if (0xd800..=0xdbff).contains(&code) {
                                if self.bytes.get(self.pos..self.pos + 2) != Some(&b"\\u"[..]) {
                                    return Err(self.error("ожидалась младшая суррогатная пара"));
                                }
                                self.pos += 2;
                                let low = self.hex()?;
                                if !(0xdc00..=0xdfff).contains(&low) {
                                    return Err(self.error("неверная суррогатная пара"));
                                }
                                code = 0x10000 + ((code - 0xd800) << 10) + low - 0xdc00;
                            }
                            let ch = char::from_u32(code)
                                .ok_or_else(|| self.error("неверный код Unicode"))?;
                            bytes.extend_from_slice(ch.encode_utf8(&mut [0; 4]).as_bytes());
                        }
                        _ => return Err(self.error("неверный escape")),
                    }
                }
                0..=31 => return Err(self.error("управляющий символ внутри строки")),
                other => bytes.push(other),
            }
            if bytes.len() > MAX_NAME {
                return Err(self.error("имя параметра превышает 1024 байта"));
            }
        }
        String::from_utf8(bytes).map_err(|_| self.error("неверный UTF-8"))
    }
    fn digits(&mut self) -> Result<(), String> {
        let start = self.pos;
        while self.bytes.get(self.pos).is_some_and(u8::is_ascii_digit) {
            self.pos += 1;
        }
        if self.pos == start {
            Err(self.error("ожидались цифры"))
        } else {
            Ok(())
        }
    }
    fn number(&mut self) -> Result<f64, String> {
        self.whitespace();
        let start = self.pos;
        if self.bytes.get(self.pos) == Some(&b'-') {
            self.pos += 1;
        }
        if self.bytes.get(self.pos) == Some(&b'0') {
            self.pos += 1;
        } else {
            self.digits()?;
        }
        if self.bytes.get(self.pos) == Some(&b'.') {
            self.pos += 1;
            self.digits()?;
        }
        if self
            .bytes
            .get(self.pos)
            .is_some_and(|b| matches!(b, b'e' | b'E'))
        {
            self.pos += 1;
            if self
                .bytes
                .get(self.pos)
                .is_some_and(|b| matches!(b, b'+' | b'-'))
            {
                self.pos += 1;
            }
            self.digits()?;
        }
        let text = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| self.error("неверное число"))?;
        let n = text
            .parse::<f64>()
            .ok()
            .filter(|n| n.is_finite())
            .ok_or_else(|| self.error("ожидалось конечное число JSON"))?;
        self.total += 1;
        if self.total > MAX_CELLS {
            return Err(self.error("в модели больше 1 000 000 чисел"));
        }
        Ok(n)
    }
    fn matrix(&mut self) -> Result<Value, String> {
        self.expect(b'[')?;
        let mut data = Vec::new();
        let mut rows = 0;
        let mut cols = None;
        loop {
            self.expect(b'[')?;
            let start = data.len();
            data.push(self.number()?);
            while self.accept(b',') {
                data.push(self.number()?);
            }
            self.expect(b']')?;
            let width = data.len() - start;
            if *cols.get_or_insert(width) != width {
                return Err(self.error("разная длина строк матрицы"));
            }
            rows += 1;
            cells(rows, width, "загрузить")?;
            if !self.accept(b',') {
                break;
            }
        }
        self.expect(b']')?;
        Matrix {
            rows,
            cols: cols.unwrap_or(0),
            data,
        }
        .result("загрузить", true)
    }
    fn model(&mut self) -> NativeResult {
        self.expect(b'{')?;
        let mut model = BTreeMap::new();
        if !self.accept(b'}') {
            loop {
                let name = self.string()?;
                if model.contains_key(&name) {
                    return Err(self.error("повторное имя параметра"));
                }
                if model.len() >= MAX_PARAMETERS {
                    return Err(self.error("слишком много параметров"));
                }
                self.expect(b':')?;
                let value = self.matrix()?;
                model.insert(name, value);
                if !self.accept(b',') {
                    break;
                }
            }
            self.expect(b'}')?;
        }
        self.whitespace();
        if self.pos != self.bytes.len() {
            return Err(self.error("лишний текст после модели"));
        }
        Ok(Value::Dict(Arc::new(Mutex::new(model))))
    }
}

fn atomic_write(path: &Path, contents: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    for _ in 0..16 {
        let nonce = SAVE_NONCE.fetch_add(1, Ordering::Relaxed);
        let temporary = parent.join(format!(".taas-weights-{}-{nonce}.tmp", std::process::id()));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary);
        let mut file = match file {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        };
        let result = (|| {
            file.write_all(contents)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temporary, path)
        })();
        if let Err(error) = result {
            let _ = fs::remove_file(&temporary);
            return Err(error.to_string());
        }
        return Ok(());
    }
    Err("не удалось создать временный файл модели".into())
}

pub(super) fn save(args: &[Value]) -> NativeResult {
    arity(args, 2, 2, "сохранить")?;
    let path = path(args, "сохранить")?;
    let result = (|| {
        let json = encode(&args[1])?;
        atomic_write(Path::new(path), json.as_bytes())
    })();
    result.map_err(|error| format!("тензор.сохранить({path:?}): {error}"))?;
    Ok(Value::Bool(true))
}

pub(super) fn load(args: &[Value]) -> NativeResult {
    arity(args, 1, 1, "загрузить")?;
    let path = path(args, "загрузить")?;
    let result = (|| {
        let mut bytes = Vec::new();
        let file = File::open(path).map_err(|e| e.to_string())?;
        if file.metadata().map_err(|e| e.to_string())?.len() > MAX_BYTES as u64 {
            return Err("JSON модели превышает 64 МиБ".into());
        }
        file.take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > MAX_BYTES {
            return Err("JSON модели превышает 64 МиБ".into());
        }
        std::str::from_utf8(&bytes).map_err(|_| "модель должна быть UTF-8".to_string())?;
        Reader {
            bytes: &bytes,
            pos: 0,
            total: 0,
        }
        .model()
    })();
    result.map_err(|error| format!("тензор.загрузить({path:?}): {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use taas_bytecode::value::MatrixData;

    struct Fixture(std::path::PathBuf);
    impl Fixture {
        fn new() -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("taas-weights-{}-{nonce}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> Value {
            Value::Str(Arc::new(
                self.0.join("модель.json").to_string_lossy().into_owned(),
            ))
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn decode(text: &str) -> NativeResult {
        Reader {
            bytes: text.as_bytes(),
            pos: 0,
            total: 0,
        }
        .model()
    }
    fn model(key: &str, data: Vec<f64>) -> Value {
        let cols = data.len();
        let value = Value::Matrix(Arc::new(MatrixData::new(1, cols, data).unwrap()));
        Value::Dict(Arc::new(Mutex::new(BTreeMap::from([(
            key.to_string(),
            value,
        )]))))
    }

    #[test]
    fn json_roundtrip_preserves_unicode_escapes_shapes_and_float_bits() {
        let values = vec![0.1, -0.0, f64::MAX, f64::MIN_POSITIVE, f64::from_bits(1)];
        let key = "ҔҤӨҺҮ🙂\n\t\"\\\u{0001}";
        let encoded = encode(&model(key, values.clone())).unwrap();
        let Value::Dict(parameters) = decode(&encoded).unwrap() else {
            panic!("dict")
        };
        let value = parameters.lock().unwrap()[key].clone();
        let Value::Matrix(matrix) = value else {
            panic!("matrix")
        };
        assert_eq!((matrix.rows(), matrix.cols()), (1, values.len()));
        assert_eq!(
            matrix
                .data()
                .iter()
                .map(|n| n.to_bits())
                .collect::<Vec<_>>(),
            values.iter().map(|n| n.to_bits()).collect::<Vec<_>>()
        );
        let surrogate = decode(r#"{"\uD83D\uDE00": [[1e-2, -2E+2]]}"#).unwrap();
        let Value::Dict(parameters) = surrogate else {
            panic!("dict")
        };
        assert!(parameters.lock().unwrap().contains_key("😀"));
    }

    #[test]
    fn malformed_json_shapes_duplicate_keys_and_non_numbers_are_rejected() {
        for text in [
            "",
            "[]",
            r#"{"a": []}"#,
            r#"{"a": [[]]}"#,
            r#"{"a": [[1], [2,3]]}"#,
            r#"{"a": [[NaN]]}"#,
            r#"{"a": [[1e309]]}"#,
            r#"{"a": [[01]]}"#,
            r#"{"a": [[+1]]}"#,
            r#"{"a": [[1.]]}"#,
            r#"{"a": [[1e]]}"#,
            r#"{"a": [[true]]}"#,
            r#"{"a": [[null]]}"#,
            r#"{"a": [[1]], "a": [[2]]}"#,
            r#"{"a": [[1]],}"#,
            r#"{"a": [[1,]]}"#,
            r#"{"\uD800": [[1]]}"#,
            r#"{"\uDC00": [[1]]}"#,
            r#"{"a": [[1]]} extra"#,
            r#"{"a": суруй(99)}"#,
        ] {
            assert!(decode(text).is_err(), "{text}");
        }
        assert!(decode("{}").is_ok());
        assert!(decode(&format!("{{\"{}\": [[1]]}}", "x".repeat(MAX_NAME + 1))).is_err());
        assert!(Reader {
            bytes: b"{\"a\":[[1]]}",
            pos: 0,
            total: MAX_CELLS
        }
        .model()
        .is_err());
    }

    #[test]
    fn save_replace_and_failed_validation_preserve_the_existing_model() {
        let fixture = Fixture::new();
        let path = fixture.path();
        save(&[path.clone(), model("w", vec![1.])]).unwrap();
        save(&[path.clone(), model("w", vec![2.])]).unwrap();
        let before = fs::read(fixture.0.join("модель.json")).unwrap();
        assert!(save(&[path.clone(), Value::Nil]).is_err());
        assert_eq!(fs::read(fixture.0.join("модель.json")).unwrap(), before);
        assert_eq!(encode(&load(&[path]).unwrap()).unwrap().as_bytes(), before);
        assert_eq!(fs::read_dir(&fixture.0).unwrap().count(), 1);
    }

    #[test]
    fn file_errors_invalid_utf8_and_bad_arguments_are_reported() {
        let fixture = Fixture::new();
        let path = fixture.path();
        assert!(load(std::slice::from_ref(&path)).is_err());
        fs::write(fixture.0.join("модель.json"), [0xff]).unwrap();
        assert!(load(std::slice::from_ref(&path))
            .unwrap_err()
            .contains("UTF-8"));
        File::create(fixture.0.join("модель.json"))
            .unwrap()
            .set_len(MAX_BYTES as u64 + 1)
            .unwrap();
        assert!(load(std::slice::from_ref(&path))
            .unwrap_err()
            .contains("64 МиБ"));
        assert!(save(&[Value::Int(1), model("w", vec![1.])]).is_err());
        assert!(save(std::slice::from_ref(&path)).is_err());
        assert!(load(&[]).is_err());
        assert!(load(&[Value::Nil]).is_err());
        assert!(load(&[path.clone(), path]).is_err());
        let directory = Value::Str(Arc::new(fixture.0.to_string_lossy().into_owned()));
        assert!(save(&[directory.clone(), model("w", vec![1.])]).is_err());
        assert!(load(&[directory]).is_err());
        assert_eq!(fs::read_dir(&fixture.0).unwrap().count(), 1);
    }
}
