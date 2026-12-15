//! Explicit opt-in for one local portable module; ordinary file resolution is unchanged.
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::process::ExitCode;
use taas_studio_runtime::{compiled, game::descriptor};
use taas_vm::Vm;

fn read_file(path: &Path) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| {
            file.take(compiled::MAX_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
        })
        .map_err(|e| format!("{}: {e}", path.display()))?;
    if bytes.len() > compiled::MAX_BYTES {
        return Err("Модуль превышает 256 КиБ".into());
    }
    Ok(bytes)
}

fn load(path: &str) -> Result<compiled::Module, String> {
    compiled::Module::decode(&read_file(Path::new(path))?)
}

fn read_text(path: &Path) -> Result<String, String> {
    String::from_utf8(read_file(path)?).map_err(|_| format!("{}: ожидался UTF-8", path.display()))
}

fn embed_icon_in_manifest(manifest_raw: &str, icon_svg: &str) -> Result<String, String> {
    let icon_compact: String = icon_svg
        .trim()
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let needle = "\"icon\": \"icon.svg\"";
    let needle_tight = "\"icon\":\"icon.svg\"";
    let replacement = format!("\"icon\": {}", taas_studio_runtime::json_str(&icon_compact));
    if manifest_raw.contains(needle) {
        Ok(manifest_raw.replacen(needle, &replacement, 1))
    } else if manifest_raw.contains(needle_tight) {
        Ok(manifest_raw.replacen(needle_tight, &replacement, 1))
    } else {
        Err("module.json должен содержать \"icon\": \"icon.svg\"".into())
    }
}

fn build(input: &str, output: &Path) -> Result<(), String> {
    let input = Path::new(input);
    let bytes = if input.is_dir() {
        let name = input
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("Недопустимое имя папки модуля")?;
        // The same folder gives the same file on every platform and checkout.
        let unix = |text: String| text.replace("\r\n", "\n");
        let source = unix(read_text(&input.join(format!("{name}.taas")))?);
        let manifest_raw = unix(read_text(&input.join("module.json"))?);
        let icon_raw = unix(read_text(&input.join("icon.svg"))?);
        let manifest = embed_icon_in_manifest(&manifest_raw, &icon_raw)?;
        compiled::compile_v2(name, &source, &manifest)?
    } else {
        let name = input
            .file_stem()
            .and_then(|s| s.to_str())
            .ok_or("Недопустимое имя файла")?;
        let source = read_text(input)?;
        compiled::compile(name, &source)?
    };
    let module = compiled::Module::decode(&bytes)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(output)
        .map_err(|e| {
            format!(
                "Не удалось создать {} (без перезаписи): {e}",
                output.display()
            )
        })?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())?;
    println!(
        "{}: модуль «{}» (v{}), функций: {}",
        output.display(),
        module.name,
        module.version,
        module.exports.len()
    );
    Ok(())
}

pub fn check(path: &str, program: &str) -> Result<usize, String> {
    crate::check::check_module(Path::new(program), &load(path)?)
}

pub fn command(args: &[String]) -> Result<ExitCode, String> {
    match args {
        [op, name] if op == "describe" && descriptor::NAMES.contains(&name.as_str()) => {
            println!("{}", descriptor::describe());
        }
        [op, source] if op == "build" => build(source, &Path::new(source).with_extension("taasm"))?,
        [op, source, flag, output] if op == "build" && flag == "-o" => build(source, Path::new(output))?,
        [op, path] if op == "inspect" => println!("{}", load(path)?.describe()),
        [op, path, program] if op == "run" => {
            let module = load(path)?;
            let source = std::fs::read_to_string(program).map_err(|e| format!("{program}: {e}"))?;
            let entry = taas_bytecode::compile_source_named(&source, program)?;
            let mut vm = Vm::new(false);
            vm.set_step_limit(Some(100_000));
            let _ = taas_studio_runtime::library::install(&mut vm);
            module.install(&mut vm);
            return Ok(crate::run_program(&mut vm, entry));
        }
        _ => return Err("taas module: describe оонньуу | build <файл.taas|папка> [-o файл.taasm] | inspect файл.taasm | run файл.taasm программа.taas".into()),
    }
    Ok(ExitCode::SUCCESS)
}
