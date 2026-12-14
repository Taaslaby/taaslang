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

fn build(input: &str, output: &Path) -> Result<(), String> {
    let input = Path::new(input);
    let name = input
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or("Недопустимое имя файла")?;
    let source = String::from_utf8(read_file(input)?).map_err(|_| "Ожидался исходник UTF-8")?;
    let bytes = compiled::compile(name, &source)?;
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
        "{}: модуль «{}», функций: {}",
        output.display(),
        module.name,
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
            module.install(&mut vm);
            return Ok(crate::run_program(&mut vm, entry));
        }
        _ => return Err("taas module: describe оонньуу | build файл.taas [-o файл.taasm] | inspect файл.taasm | run файл.taasm программа.taas".into()),
    }
    Ok(ExitCode::SUCCESS)
}
