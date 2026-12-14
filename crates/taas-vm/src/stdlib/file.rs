//! Стандартная библиотека `файл`: чтение, запись и просмотр папок.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};

use taas_bytecode::value::Value;

use super::ModuleBuilder;

fn str_arg<'a>(args: &'a [Value], i: usize, usage: &str) -> Result<&'a str, String> {
    match args.get(i) {
        Some(Value::Str(s)) => Ok(s.as_str()),
        _ => Err(format!("{usage}: {} аргумент строка буолуохтаах", i + 1)),
    }
}

fn dict<const N: usize>(entries: [(&str, Value); N]) -> Value {
    Value::Dict(Arc::new(Mutex::new(BTreeMap::from(
        entries.map(|(key, value)| (key.to_string(), value)),
    ))))
}

fn string(value: impl Into<String>) -> Value {
    Value::Str(Arc::new(value.into()))
}

fn io_result(result: Result<Value, String>) -> Value {
    let (ok, value, error) = match result {
        Ok(value) => (true, value, Value::Nil),
        Err(error) => (false, Value::Nil, string(error)),
    };
    dict([("сөп", Value::Bool(ok)), ("түмүк", value), ("алҕас", error)])
}

fn read_result(path: &str) -> Value {
    io_result(fs::read_to_string(path).map(string).map_err(|error| {
        let description = match error.kind() {
            std::io::ErrorKind::NotFound => "файл не найден".to_string(),
            std::io::ErrorKind::PermissionDenied => "нет доступа к файлу".to_string(),
            std::io::ErrorKind::InvalidData => {
                "содержимое файла не является корректным UTF-8".to_string()
            }
            _ => error.to_string(),
        };
        format!("Не удалось прочитать файл {:?}: {}", path, description)
    }))
}

fn entry_record(path: &Path, name: String, kind: &str, error: Option<String>) -> Value {
    dict([
        ("аат", string(name)),
        ("суол", string(path.to_string_lossy())),
        ("көрүҥ", string(kind)),
        ("алҕас", error.map(string).unwrap_or(Value::Nil)),
    ])
}

fn directory_entry(entry: fs::DirEntry) -> Value {
    let path = entry.path();
    let name = entry.file_name().to_string_lossy().into_owned();
    let result = (|| {
        if path.to_str().is_none() {
            return Err("путь нельзя представить строкой Unicode".to_string());
        }
        // Do not follow symbolic links or Windows reparse points (including junctions).
        let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
        let link = metadata.file_type().is_symlink();
        #[cfg(windows)]
        let link = {
            use std::os::windows::fs::MetadataExt;
            link || metadata.file_attributes() & 0x400 != 0
        };
        Ok(if link {
            "сибээс"
        } else if metadata.is_dir() {
            "папка"
        } else if metadata.is_file() {
            "файл"
        } else {
            "атын"
        })
    })();
    match result {
        Ok(kind) => entry_record(&path, name, kind, None),
        Err(error) => entry_record(
            &path,
            name,
            "алҕас",
            Some(format!("Не удалось проверить {:?}: {}", path, error)),
        ),
    }
}

fn directory_result(path: &str) -> Value {
    io_result((|| {
        let directory = fs::read_dir(path)
            .map_err(|error| format!("Не удалось открыть папку {:?}: {}", path, error))?;
        let mut entries = Vec::new();
        for entry in directory {
            match entry {
                Ok(entry) => {
                    let name = entry.file_name();
                    entries.push((name, directory_entry(entry)));
                }
                Err(error) => entries.push((
                    std::ffi::OsString::new(),
                    entry_record(
                        Path::new(path),
                        String::new(),
                        "алҕас",
                        Some(format!(
                            "Не удалось прочитать элемент папки {:?}: {}",
                            path, error
                        )),
                    ),
                )),
            }
        }
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(Value::Array(Arc::new(Mutex::new(
            entries.into_iter().map(|(_, value)| value).collect(),
        ))))
    })())
}

pub fn build() -> Value {
    ModuleBuilder::new("файл")
        .native("тиһик_тургут", |args| {
            let usage = "файл.тиһик_тургут(папка)";
            if args.len() != 1 {
                return Err(format!("{usage}: ожидается ровно один аргумент"));
            }
            Ok(directory_result(str_arg(args, 0, usage)?))
        })
        .native("аах_тургут", |args| {
            let usage = "файл.аах_тургут(путь)";
            if args.len() != 1 {
                return Err(format!("{usage}: ожидается ровно один аргумент"));
            }
            let path = str_arg(args, 0, usage)?;
            Ok(read_result(path))
        })
        .native("аах", |args| {
            let path = str_arg(args, 0, "файл.аах(путь)")?;
            let text =
                fs::read_to_string(path).map_err(|e| format!("файл.аах('{}'): {}", path, e))?;
            Ok(Value::Str(Arc::new(text)))
        })
        .native("суруй", |args| {
            let path = str_arg(args, 0, "файл.суруй(путь, текст)")?;
            let text = str_arg(args, 1, "файл.суруй(путь, текст)")?;
            fs::write(path, text).map_err(|e| format!("файл.суруй('{}'): {}", path, e))?;
            Ok(Value::Bool(true))
        })
        .native("баар_дуо", |args| {
            let path = str_arg(args, 0, "файл.баар_дуо(путь)")?;
            Ok(Value::Bool(Path::new(path).exists()))
        })
        .native("тиһик", |args| {
            let dir = str_arg(args, 0, "файл.тиһик(папка)")?;
            let mut names: Vec<String> = fs::read_dir(dir)
                .map_err(|e| format!("файл.тиһик('{}'): {}", dir, e))?
                .filter_map(|e| e.ok())
                .filter_map(|e| {
                    let p = e.path();
                    if p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("taas") {
                        p.file_name().map(|n| n.to_string_lossy().into_owned())
                    } else {
                        None
                    }
                })
                .collect();
            names.sort();
            let vals = names.into_iter().map(|s| Value::Str(Arc::new(s))).collect();
            Ok(Value::Array(Arc::new(Mutex::new(vals))))
        })
        .native("аат", |args| {
            let path = str_arg(args, 0, "файл.аат(путь)")?;
            let name = Path::new(path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| path.to_string());
            Ok(Value::Str(Arc::new(name)))
        })
        .native("холбоо", |args| {
            let a = str_arg(args, 0, "файл.холбоо(папка, аат)")?;
            let b = str_arg(args, 1, "файл.холбоо(папка, аат)")?;
            let joined = if a.is_empty() {
                b.to_string()
            } else {
                format!("{}/{}", a.trim_end_matches(['/', '\\']), b)
            };
            Ok(Value::Str(Arc::new(joined)))
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct DirectoryFixture(std::path::PathBuf);
    impl DirectoryFixture {
        fn new() -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("taas-directory-{}-{nonce}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn read(&self) -> Value {
            directory_result(self.0.to_str().unwrap())
        }
    }
    impl Drop for DirectoryFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn field(value: &Value, name: &str) -> Value {
        let Value::Dict(entries) = value else {
            panic!("expected dictionary")
        };
        entries.lock().unwrap()[name].clone()
    }
    fn call(name: &str, args: &[Value]) -> Result<Value, String> {
        let Value::Module(module) = build() else {
            panic!("expected module")
        };
        let callable = module.exports.lock().unwrap()[name].clone();
        let Value::Native { func, .. } = callable else {
            panic!("expected native function")
        };
        func(args)
    }

    #[test]
    fn directory_listing_includes_all_names_types_and_usable_paths_in_sorted_order() {
        let fixture = DirectoryFixture::new();
        fs::write(fixture.0.join("z.txt"), "саха").unwrap();
        fs::write(fixture.0.join("a.md"), "").unwrap();
        fs::write(fixture.0.join(".hidden"), "").unwrap();
        fs::create_dir(fixture.0.join("nested")).unwrap();
        fs::write(fixture.0.join("nested/child.txt"), "").unwrap();
        let result = fixture.read();
        assert!(matches!(field(&result, "сөп"), Value::Bool(true)));
        assert!(matches!(field(&result, "алҕас"), Value::Nil));
        let Value::Array(entries) = field(&result, "түмүк") else {
            panic!("expected array")
        };
        let entries = entries.lock().unwrap();
        let summary: Vec<_> = entries
            .iter()
            .map(|entry| {
                (
                    field(entry, "аат").to_string(),
                    field(entry, "көрүҥ").to_string(),
                )
            })
            .collect();
        assert_eq!(
            summary,
            vec![
                (".hidden".into(), "файл".into()),
                ("a.md".into(), "файл".into()),
                ("nested".into(), "папка".into()),
                ("z.txt".into(), "файл".into())
            ]
        );
        for entry in entries.iter() {
            let path = field(entry, "суол").to_string();
            assert!(Path::new(&path).exists());
            assert!(matches!(field(entry, "алҕас"), Value::Nil));
        }
    }

    #[test]
    fn empty_missing_and_non_directory_inputs_have_distinct_results() {
        let fixture = DirectoryFixture::new();
        let empty = fixture.read();
        let Value::Array(entries) = field(&empty, "түмүк") else {
            panic!("expected array")
        };
        assert!(entries.lock().unwrap().is_empty());
        fs::write(fixture.0.join("file"), "").unwrap();
        for path in [fixture.0.join("missing"), fixture.0.join("file")] {
            let result = directory_result(path.to_str().unwrap());
            assert!(matches!(field(&result, "сөп"), Value::Bool(false)));
            assert!(matches!(field(&result, "түмүк"), Value::Nil));
            assert!(field(&result, "алҕас")
                .to_string()
                .contains(path.file_name().unwrap().to_str().unwrap()));
        }
    }

    #[test]
    fn directory_listing_validates_argument_count_and_type() {
        for args in [
            vec![],
            vec![Value::Int(1)],
            vec![Value::Nil],
            vec![string("."), string(".")],
        ] {
            assert!(call("тиһик_тургут", &args).is_err());
        }
    }

    #[test]
    fn directory_listing_does_not_follow_links() {
        let fixture = DirectoryFixture::new();
        let link = fixture.0.join("back");
        #[cfg(windows)]
        {
            // Junctions need no symlink privilege and exercise Windows reparse points.
            let output = std::process::Command::new("cmd.exe")
                .args(["/D", "/C", "mklink", "/J"])
                .arg(&link)
                .arg(&fixture.0)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&fixture.0, &link).unwrap();
        #[cfg(not(any(windows, unix)))]
        return;
        let result = fixture.read();
        let Value::Array(entries) = field(&result, "түмүк") else {
            panic!("expected array")
        };
        let entries = entries.lock().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(field(&entries[0], "көрүҥ").to_string(), "сибээс");
    }

    #[test]
    fn read_results_preserve_empty_and_unicode_text_and_are_independent() {
        let path =
            std::env::temp_dir().join(format!("taas-read-result-{}.txt", std::process::id()));
        for text in ["", "Саха ҔҤӨҺҮ"] {
            fs::write(&path, text).unwrap();
            let Value::Dict(first) = read_result(path.to_str().unwrap()) else {
                panic!("expected dictionary")
            };
            let Value::Dict(second) = read_result(path.to_str().unwrap()) else {
                panic!("expected dictionary")
            };
            let mut first = first.lock().unwrap();
            assert!(matches!(first.get("сөп"), Some(Value::Bool(true))));
            assert!(matches!(first.get("түмүк"), Some(Value::Str(s)) if s.as_str() == text));
            assert!(matches!(first.get("алҕас"), Some(Value::Nil)));
            first.insert("сөп".into(), Value::Nil);
            assert!(matches!(
                second.lock().unwrap().get("сөп"),
                Some(Value::Bool(true))
            ));
        }
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn missing_file_is_a_failure_record() {
        let path = std::env::temp_dir().join(format!(
            "taas-missing-{}-{}.txt",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let Value::Dict(result) = read_result(path.to_str().unwrap()) else {
            panic!("expected dictionary")
        };
        let result = result.lock().unwrap();
        assert!(matches!(result.get("сөп"), Some(Value::Bool(false))));
        assert!(matches!(result.get("түмүк"), Some(Value::Nil)));
        assert!(matches!(result.get("алҕас"), Some(Value::Str(s)) if s.contains("файл не найден")));
    }
}
