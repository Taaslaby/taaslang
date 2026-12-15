mod build;
mod check;
mod game;
mod modules;
mod studio;
use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::process;

use std::sync::Arc;
use taas_bytecode::value::{FunctionObj, Value};
use taas_frontend::diagnostic::{Diagnostic, SourceFile};
use taas_vm::Vm;

fn report(source_name: &str, source_text: &str, error: &str, vm: Option<&Vm>) {
    if let Some(diagnostic) = vm.and_then(Vm::last_diagnostic) {
        eprint!("{}", diagnostic.render());
    } else {
        let source = Arc::new(SourceFile {
            name: source_name.into(),
            text: source_text.into(),
        });
        eprint!("{}", Diagnostic::from_message(source, error).render());
    }
}

fn exit_status(value: &Value) -> Result<u8, String> {
    match value {
        Value::Nil => Ok(0),
        Value::Int(code) => u8::try_from(*code)
            .map_err(|_| format!("Код завершения должен быть целым от 0 до 255, получено {code}")),
        _ => Err("Верхнеуровневый биэр должен вернуть целое число от 0 до 255 или суох".into()),
    }
}

fn run_program(vm: &mut Vm, function: FunctionObj) -> process::ExitCode {
    let source = function.source.clone();
    let (name, text) = source
        .as_ref()
        .map(|source| (source.name.as_str(), source.text.as_str()))
        .unwrap_or(("<program>", ""));
    match vm.run(function) {
        Ok(value) => match exit_status(&value) {
            Ok(code) => process::ExitCode::from(code),
            Err(error) => {
                report(name, text, &error, None);
                process::ExitCode::FAILURE
            }
        },
        Err(error) => {
            report(name, text, &error, Some(vm));
            process::ExitCode::FAILURE
        }
    }
}

fn print_usage() {
    eprintln!("TaasLang (.taas) — Сахалыы программалааһын тыла");
    eprintln!("Туттуллуута:");
    eprintln!("  taas <файл.taas> [аргументы...] — программаны ыытыы");
    eprintln!("  taas game <файл.taas> — игровой протокол");
    eprintln!("  taas studio [--port 7420] — блочный редактор на Blockly");
    eprintln!("  taas check --game <файл.taas> — проверить игровой скрипт");
    eprintln!("  taas check --story <файл.taas> — проверить историю Кэпсээн");
    eprintln!("  taas check <файл.taas> — проверить без выполнения");
    eprintln!("  taas module describe оонньуу — описание команд и блоков");
    eprintln!("  taas module build <файл.taas> [-o <файл.taasm>] — собрать модуль");
    eprintln!("  taas module inspect <файл.taasm> — список функций без запуска");
    eprintln!("  taas check --module <файл.taasm> <программа.taas> — проверить импорт");
    eprintln!(
        "  taas module run <файл.taasm> <программа.taas> — подключить модуль и запустить программу"
    );
    eprintln!("  taas disasm <файл.taas>   — байткоду көрдөрүү");
    eprintln!("  taas build <файл.taas> [-o <файл.exe>] — собрать самостоятельную программу");
    eprintln!("  taas repl                 — интерактивнай режим");
}

fn run_repl(arguments: &[String]) {
    println!(
        "TaasLang {} REPL (тахсарга: 'таҕыс' эбэтэр Ctrl+C)",
        env!("CARGO_PKG_VERSION")
    );
    let mut vm = Vm::new(false);
    vm.set_arguments(arguments);
    let stdin = io::stdin();
    let mut line = String::new();
    loop {
        print!("taas> ");
        let _ = io::stdout().flush();
        line.clear();
        if stdin.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed == "таҕыс" || trimmed == "exit" {
            break;
        }
        match taas_bytecode::compile_source_named(&line, "<repl>") {
            Ok(func) => {
                if let Err(e) = vm.run(func) {
                    report("<repl>", &line, &e, Some(&vm));
                }
            }
            Err(e) => report("<repl>", &line, &e, None),
        }
    }
}

fn main() -> process::ExitCode {
    let args: Vec<String> = env::args().collect();
    match build::embedded_package() {
        Ok(Some(package)) => {
            let mut vm = Vm::new(false);
            vm.set_arguments(&args[1..]);
            vm.set_packaged_modules(package.modules);
            return run_program(&mut vm, package.entry);
        }
        Ok(None) => {}
        Err(error) => {
            eprintln!("Ошибка загрузки программы: {error}");
            process::exit(1);
        }
    }
    if args.len() < 2 {
        print_usage();
        process::exit(1);
    }

    match args[1].as_str() {
        "module" => {
            return modules::command(&args[2..]).unwrap_or_else(|error| {
                eprintln!("{error}");
                process::ExitCode::FAILURE
            })
        }
        "game" => {
            if let Err(error) = game::run(&args[2..]) {
                eprintln!("{error}");
                return process::ExitCode::FAILURE;
            }
        }
        "studio" => {
            if let Err(error) = studio::run(&args[2..]) {
                eprintln!("{error}");
                return process::ExitCode::FAILURE;
            }
        }
        "check" => {
            if let [flag, module, program] = &args[2..] {
                if flag == "--module" {
                    return match modules::check(module, program) {
                        Ok(_) => {
                            println!("Импорт модуля проверен.");
                            process::ExitCode::SUCCESS
                        }
                        Err(error) => {
                            eprintln!("{error}");
                            process::ExitCode::FAILURE
                        }
                    };
                }
            }
            let (input, profile) = match &args[2..] {
                [input] => (input, check::Profile::Plain),
                [flag, input] if flag == "--game" => (input, check::Profile::Game),
                [flag, input] if flag == "--story" => (input, check::Profile::Story),
                _ => {
                    print_usage();
                    return process::ExitCode::FAILURE;
                }
            };
            match check::check(Path::new(input), profile) {
                Ok(count) => println!("Проверено файлов: {count}. Ошибок не найдено."),
                Err(error) => {
                    eprintln!("{error}");
                    return process::ExitCode::FAILURE;
                }
            }
        }

        "build" => {
            let (input, output) = match &args[2..] {
                [input] => (Path::new(input), Path::new(input).with_extension("exe")),
                [input, flag, output] if flag == "-o" => {
                    (Path::new(input), Path::new(output).to_path_buf())
                }
                _ => {
                    print_usage();
                    process::exit(1);
                }
            };
            match build::build(input, &output) {
                Ok(modules) => println!("Собрано: {} (модулей: {})", output.display(), modules),
                Err(error) => {
                    eprintln!("Ошибка сборки: {error}");
                    process::exit(1);
                }
            }
        }
        "repl" => run_repl(&args[2..]),
        "disasm" => {
            if args.len() < 3 {
                print_usage();
                process::exit(1);
            }
            let src = fs::read_to_string(&args[2]).unwrap_or_else(|e| {
                eprintln!("Файлы ааҕарга сыыһа '{}': {}", args[2], e);
                process::exit(1);
            });
            match taas_bytecode::compile_source_named(&src, &args[2]) {
                Ok(func) => println!("{}", func.chunk.disassemble(&args[2])),
                Err(e) => {
                    report(&args[2], &src, &e, None);
                    process::exit(1);
                }
            }
        }
        path => {
            let src = fs::read_to_string(path).unwrap_or_else(|e| {
                eprintln!("Файлы ааҕарга сыыһа '{}': {}", path, e);
                process::exit(1);
            });
            let func = match taas_bytecode::compile_source_named(&src, path) {
                Ok(f) => f,
                Err(e) => {
                    report(path, &src, &e, None);
                    process::exit(1);
                }
            };
            let mut vm = Vm::new(false);
            vm.set_arguments(&args[2..]);
            if let Some(dir) = Path::new(path).parent() {
                if !dir.as_os_str().is_empty() {
                    vm.set_base_dir(dir.to_path_buf());
                }
            }
            // The module library is importable by name; a terminal has no speaker.
            if let Err(error) = taas_studio_runtime::library::install(&mut vm) {
                eprintln!("{error}");
                process::exit(1);
            }
            return run_program(&mut vm, func);
        }
    }
    process::ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_status_accepts_nil_and_only_u8_integer_codes() {
        assert_eq!(exit_status(&Value::Nil).unwrap(), 0);
        for code in [0, 1, 7, 255] {
            assert_eq!(exit_status(&Value::Int(code)).unwrap(), code as u8);
        }
        for value in [
            Value::Int(-1),
            Value::Int(256),
            Value::Int(i64::MAX),
            Value::Float(1.0),
            Value::Bool(true),
            Value::Str(Arc::new("1".into())),
        ] {
            assert!(exit_status(&value).is_err());
        }
    }
}
