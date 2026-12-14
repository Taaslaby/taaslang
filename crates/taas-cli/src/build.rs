use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use taas_bytecode::chunk::OpCode;
use taas_bytecode::package::{self, Package, MAX_PACKAGE_BYTES};
use taas_bytecode::value::{FunctionObj, Value};
use taas_frontend::diagnostic::{Diagnostic, SourceFile};
use taas_vm::runtime::resolve_module_path;

const TRAILER: &[u8; 8] = b"TAASAPP1";

struct Builder {
    modules: BTreeMap<String, FunctionObj>,
    visiting: HashSet<PathBuf>,
}

impl Builder {
    fn compile(&mut self, path: &Path) -> Result<FunctionObj, String> {
        let canonical = fs::canonicalize(path)
            .map_err(|e| format!("Не удалось найти {}: {e}", path.display()))?;
        if !self.visiting.insert(canonical.clone()) {
            return Err(format!("Циклический импорт: {}", canonical.display()));
        }
        if self.visiting.len() > 128 {
            return Err("Слишком глубокая цепочка импортов".into());
        }
        let text = fs::read_to_string(&canonical)
            .map_err(|e| format!("Не удалось прочитать {}: {e}", canonical.display()))?;
        let name = canonical.to_string_lossy();
        let mut function = taas_bytecode::compile_source_named(&text, &name).map_err(|e| {
            Diagnostic::from_message(
                Arc::new(SourceFile {
                    name: name.into_owned(),
                    text: text.clone(),
                }),
                &e,
            )
            .render()
        })?;
        self.imports(&mut function, canonical.parent())?;
        self.visiting.remove(&canonical);
        Ok(function)
    }

    fn imports(&mut self, function: &mut FunctionObj, base: Option<&Path>) -> Result<(), String> {
        for op in &mut function.chunk.code {
            let OpCode::Import(spec) = op else { continue };
            if taas_vm::stdlib::MODULE_NAMES.contains(&spec.as_str()) {
                continue;
            }
            let path = resolve_module_path(base, spec).ok_or_else(|| {
                format!(
                    "Модуль '{}' не найден при сборке {}",
                    spec,
                    base.unwrap_or(Path::new(".")).display()
                )
            })?;
            let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
            let key = path.to_string_lossy().into_owned();
            if !self.modules.contains_key(&key) {
                let module = self.compile(&path)?;
                self.modules.insert(key.clone(), module);
            }
            *spec = key;
        }
        for value in &mut function.chunk.constants {
            if let Value::Function(nested) = value {
                self.imports(Arc::make_mut(nested), base)?;
            }
        }
        Ok(())
    }
}

pub fn build(input: &Path, output: &Path) -> Result<usize, String> {
    if !cfg!(windows) {
        return Err("Сборка самостоятельных программ пока поддерживает Windows".into());
    }
    let mut builder = Builder {
        modules: BTreeMap::new(),
        visiting: HashSet::new(),
    };
    let entry = builder.compile(input)?;
    let count = builder.modules.len();
    let bytes = package::encode(&Package {
        entry,
        modules: builder.modules,
    })?;
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut template = File::open(&executable).map_err(|e| e.to_string())?;
    // Never truncate an existing program or source file.
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(output)
        .map_err(|e| {
            format!(
                "Не удалось создать {} (существующие файлы не перезаписываются): {e}",
                output.display()
            )
        })?;
    let result = (|| -> Result<(), std::io::Error> {
        std::io::copy(&mut template, &mut file)?;
        file.write_all(&bytes)?;
        file.write_all(&(bytes.len() as u64).to_le_bytes())?;
        file.write_all(TRAILER)?;
        file.sync_all()
    })();
    drop(file);
    if let Err(error) = result {
        let _ = fs::remove_file(output);
        return Err(format!("Ошибка записи {}: {error}", output.display()));
    }
    Ok(count)
}

pub fn embedded_package() -> Result<Option<Package>, String> {
    let path = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    if size < 16 {
        return Ok(None);
    }
    file.seek(SeekFrom::End(-16)).map_err(|e| e.to_string())?;
    let mut footer = [0u8; 16];
    file.read_exact(&mut footer).map_err(|e| e.to_string())?;
    if &footer[8..] != TRAILER {
        return Ok(None);
    }
    let length = u64::from_le_bytes(
        footer[..8]
            .try_into()
            .map_err(|_| "Неверная длина пакета")?,
    );
    if length > (MAX_PACKAGE_BYTES + 28) as u64 || length > size - 16 {
        return Err("Неверный размер встроенного байткода".into());
    }
    file.seek(SeekFrom::Start(size - 16 - length))
        .map_err(|e| e.to_string())?;
    let mut bytes = vec![0; length as usize];
    file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    package::decode(&bytes).map(Some)
}
