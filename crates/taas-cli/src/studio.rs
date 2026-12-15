use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};

use taas_studio_runtime::StudioRuntime;

struct StudioState {
    root: PathBuf,
    runtime: Mutex<StudioRuntime>,
}

pub fn run(args: &[String]) -> Result<(), String> {
    let port = parse_port(args)?;
    let root = find_studio_dir()?;
    let addr = format!("127.0.0.1:{port}");
    let listener =
        TcpListener::bind(&addr).map_err(|e| format!("Не удалось открыть {addr}: {e}"))?;
    let state = Arc::new(StudioState {
        root,
        runtime: Mutex::new(StudioRuntime::default()),
    });
    println!("Taas Studio (Blockly) запущен: http://{addr}");
    println!("Каталог интерфейса: {}", state.root.display());
    println!("Нажмите Ctrl+C для остановки.");

    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        let state = state.clone();
        std::thread::spawn(move || {
            let _ = handle_client(stream, &state);
        });
    }
    Ok(())
}

fn parse_port(args: &[String]) -> Result<u16, String> {
    match args {
        [] => Ok(7420),
        [flag, value] if flag == "--port" || flag == "-p" => value
            .parse::<u16>()
            .map_err(|_| format!("Неверный порт: {value}")),
        _ => Err("Использование: taas studio [--port 7420]".into()),
    }
}

fn find_studio_dir() -> Result<PathBuf, String> {
    if let Ok(cwd) = std::env::current_dir() {
        let candidate = cwd.join("studio");
        if candidate.join("index.html").is_file() {
            return Ok(candidate);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors() {
            let candidate = ancestor.join("studio");
            if candidate.join("index.html").is_file() {
                return Ok(candidate);
            }
        }
    }
    Err("Не найдена папка 'studio/index.html'. Запустите команду из корня репозитория.".into())
}

fn handle_client(mut stream: TcpStream, state: &StudioState) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return send_response(
            &mut stream,
            400,
            "text/plain; charset=utf-8",
            b"Bad Request",
        );
    }
    let method = parts[0];
    let raw_path = parts[1].split('?').next().unwrap_or("/");

    let mut content_length = 0usize;
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header)? == 0 || header == "\r\n" || header == "\n" {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            if name.trim().eq_ignore_ascii_case("content-length") {
                content_length = value.trim().parse().unwrap_or(0);
            }
        }
    }
    if content_length > 1_048_576 {
        return send_response(
            &mut stream,
            413,
            "application/json; charset=utf-8",
            r#"{"ok":false,"error":"Слишком большой запрос"}"#.as_bytes(),
        );
    }
    let mut body = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut body)?;
    }

    match (method, raw_path) {
        ("POST", "/api/run") => {
            let src = String::from_utf8_lossy(&body);
            let json = StudioRuntime::run(&src);
            send_response(
                &mut stream,
                200,
                "application/json; charset=utf-8",
                json.as_bytes(),
            )
        }
        ("POST", "/api/highlight" | "/api/check") => {
            let src = String::from_utf8_lossy(&body);
            let json = if raw_path == "/api/check" {
                StudioRuntime::check(&src)
            } else {
                StudioRuntime::highlight(&src)
            };
            send_response(
                &mut stream,
                200,
                "application/json; charset=utf-8",
                json.as_bytes(),
            )
        }
        ("POST", "/api/game/start") => {
            let src = String::from_utf8_lossy(&body);
            let traced = parts[1].split_once('?').is_some_and(|(_, query)| query == "trace=1");
            let json = with_runtime(state, |rt| {
                if traced { rt.debug_start(&src) } else { rt.start(&src) }
            });
            send_response(
                &mut stream,
                200,
                "application/json; charset=utf-8",
                json.as_bytes(),
            )
        }
        ("POST", "/api/game/step") => {
            let payload = String::from_utf8_lossy(&body);
            let json = with_runtime(state, |rt| rt.step(&payload));
            send_response(
                &mut stream,
                200,
                "application/json; charset=utf-8",
                json.as_bytes(),
            )
        }
        ("POST", "/api/story/start" | "/api/story/next") => {
            let payload = String::from_utf8_lossy(&body);
            let json = with_runtime(state, |rt| {
                if raw_path == "/api/story/start" {
                    rt.story_start(&payload)
                } else {
                    rt.story_next(&payload)
                }
            });
            send_response(
                &mut stream,
                200,
                "application/json; charset=utf-8",
                json.as_bytes(),
            )
        }
        ("POST", "/api/game/stop" | "/api/story/stop") => {
            let json = with_runtime(state, StudioRuntime::stop);
            send_response(
                &mut stream,
                200,
                "application/json; charset=utf-8",
                json.as_bytes(),
            )
        }
        ("GET", path) => serve_static(&mut stream, &state.root, path),
        _ => send_response(&mut stream, 404, "text/plain; charset=utf-8", b"Not Found"),
    }
}

fn serve_static(stream: &mut TcpStream, root: &Path, raw_path: &str) -> std::io::Result<()> {
    let rel = if raw_path == "/" {
        "index.html"
    } else {
        raw_path.trim_start_matches('/')
    };
    let mut full = root.to_path_buf();
    for component in Path::new(rel).components() {
        match component {
            Component::Normal(part) => full.push(part),
            _ => {
                return send_response(stream, 403, "text/plain; charset=utf-8", b"Forbidden");
            }
        }
    }
    let Ok(bytes) = fs::read(&full) else {
        return send_response(stream, 404, "text/plain; charset=utf-8", b"Not Found");
    };
    let mime = match full.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    };
    send_response(stream, 200, mime, &bytes)
}

fn send_response(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        413 => "Payload Too Large",
        _ => "Error",
    };
    let header = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

fn with_runtime(state: &StudioState, f: impl FnOnce(&mut StudioRuntime) -> String) -> String {
    match state.runtime.lock() {
        Ok(mut runtime) => f(&mut runtime),
        Err(_) => r#"{"ok":false,"error":"Сессия игры недоступна"}"#.into(),
    }
}
