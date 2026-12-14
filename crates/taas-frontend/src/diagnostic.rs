use std::fmt::Write;
use std::sync::Arc;

#[derive(Debug, Clone)]
pub struct SourceFile {
    pub name: String,
    pub text: String,
}

#[derive(Debug, Clone)]
pub struct DiagnosticFrame {
    pub function: String,
    pub file: Option<String>,
    pub line: Option<usize>,
    pub column: Option<usize>,
}

#[derive(Debug, Clone)]
pub struct Diagnostic {
    pub source: Arc<SourceFile>,
    pub message: String,
    pub line: Option<usize>,
    pub column: Option<usize>,
    pub frames: Vec<DiagnosticFrame>,
}

impl Diagnostic {
    /// Bridge existing string errors without treating arbitrary numbers as locations.
    pub fn from_message(source: Arc<SourceFile>, message: &str) -> Self {
        let mut diagnostic = Self {
            source,
            message: message.to_string(),
            line: None,
            column: None,
            frames: Vec::new(),
        };
        for prefix in [
            "Синтаксис сыыһата (",
            "Сыыһа (",
            "Ошибка объявления (",
            "Ошибка типов (",
            "Толоруу сыыһата (",
        ] {
            let Some(rest) = message.strip_prefix(prefix) else {
                continue;
            };
            let Some((location, detail)) = rest.split_once("): ") else {
                break;
            };
            let mut parts = location.split(':');
            let line = parts
                .next()
                .and_then(|v| v.parse::<usize>().ok())
                .filter(|v| *v > 0);
            let column = parts
                .next()
                .map(|v| v.parse::<usize>().ok().filter(|v| *v > 0));
            if line.is_some() && parts.next().is_none() && column.is_none_or(|v| v.is_some()) {
                diagnostic.line = line;
                diagnostic.column = column.flatten();
                diagnostic.message = detail.to_string();
            }
            break;
        }
        diagnostic
    }

    pub fn render(&self) -> String {
        let mut out = self.render_source();
        if !self.frames.is_empty() {
            out.push_str("Вызовы (от главной программы к месту ошибки):\n");
            for frame in &self.frames {
                let _ = write!(out, "  {}", frame.function);
                if let Some(file) = &frame.file {
                    let _ = write!(out, " — {file}");
                    if let Some(line) = frame.line {
                        let _ = write!(out, ":{line}");
                        if let Some(column) = frame.column {
                            let _ = write!(out, ":{column}");
                        }
                    }
                }
                out.push('\n');
            }
        }
        out
    }

    fn render_source(&self) -> String {
        let mut out = format!("Ошибка: {}\n", self.message);
        let Some(line) = self.line else {
            let _ = writeln!(out, " --> {}", self.source.name);
            return out;
        };
        if let Some(column) = self.column {
            let _ = writeln!(out, " --> {}:{}:{}", self.source.name, line, column);
        } else {
            let _ = writeln!(out, " --> {}:{}", self.source.name, line);
        }
        let Some(text) = self.source.text.split('\n').nth(line - 1) else {
            return out;
        };
        let text = text.trim_end_matches('\r');
        let mut expanded = String::new();
        let mut offset = 0;
        let target = self.column.map(|col| col - 1);
        for (index, ch) in text.chars().enumerate() {
            if target == Some(index) {
                offset = expanded.chars().count();
            }
            if ch == '\t' {
                let spaces = 4 - expanded.chars().count() % 4;
                expanded.extend(std::iter::repeat_n(' ', spaces));
            } else {
                expanded.push(ch);
            }
        }
        if target.is_some_and(|col| col >= text.chars().count()) {
            offset = expanded.chars().count();
        }
        let width = line.to_string().len();
        let _ = writeln!(out, " {:width$} |", "");
        let _ = writeln!(out, " {line} | {expanded}");
        if self.column.is_some() {
            let _ = writeln!(out, " {:width$} | {}^", "", " ".repeat(offset));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source(text: &str) -> Arc<SourceFile> {
        Arc::new(SourceFile {
            name: "саха.taas".into(),
            text: text.into(),
        })
    }

    #[test]
    fn caret_uses_character_columns_and_expands_tabs() {
        let d =
            Diagnostic::from_message(source("\tҕө @\r\n"), "Сыыһа (1:5): неизвестный символ '@'");
        let rendered = d.render();
        assert!(rendered.contains("саха.taas:1:5"), "{rendered}");
        assert!(rendered.contains(" 1 |     ҕө @"), "{rendered}");
        assert!(rendered.contains("   |        ^"), "{rendered}");
        assert!(!rendered.contains('\r'));
    }

    #[test]
    fn runtime_line_does_not_invent_a_column() {
        let d = Diagnostic::from_message(
            source("баар n = 0\n1 / n"),
            "Толоруу сыыһата (2): деление на ноль",
        );
        assert_eq!(d.column, None);
        assert!(d.render().contains("саха.taas:2\n"));
        assert!(!d.render().contains('^'));
    }

    #[test]
    fn eof_and_unlocated_errors_are_safe() {
        let d = Diagnostic::from_message(
            source("баар x =\n"),
            "Синтаксис сыыһата (2:1): ожидалось выражение",
        );
        assert!(d.render().contains(" 2 | \n   | ^"));
        for message in [
            "native(55): failure",
            "Сыыһа (x:2): bad",
            "Сыыһа (1:0): bad",
            "Сыыһа (1:2:3): bad",
        ] {
            let d = Diagnostic::from_message(source(""), message);
            assert_eq!(d.line, None, "{message}");
            assert!(d.render().contains(message));
        }
    }
}
