//! Studio lint compiles in memory. Never instantiate a VM, resolve imports,
//! install a module or touch the running game when checking a draft.
use std::sync::Arc;
use taas_frontend::diagnostic::{Diagnostic, SourceFile};

use crate::{json_str, StudioRuntime};

impl StudioRuntime {
    pub fn check(source: &str) -> String {
        // Parse just once: the compiler and the advisory pass share the AST.
        let compiled = taas_frontend::parse_source(source).and_then(|statements| {
            taas_bytecode::compiler::Compiler::compile_program(&statements)?;
            Ok(crate::game::touch_lint::warnings(&statements))
        });
        match compiled {
            Ok(warnings) => {
                let items = warnings.into_iter().filter_map(|warning| {
                    let (line, column) = (warning.at.line, warning.at.col);
                    let (start, end) = byte_range(source, line, Some(column))?;
                    Some(format!(
                        r#"{{"severity":"warning","hint":{},"message":{},"line":{line},"column":{column},"startByte":{start},"endByte":{end}}}"#,
                        json_str(warning.hint), json_str(&warning.message)
                    ))
                }).collect::<Vec<_>>().join(",");
                format!(r#"{{"ok":true,"diagnostics":[{items}]}}"#)
            }
            Err(message) => {
                let file = Arc::new(SourceFile {
                    name: "блоктар.taas".into(),
                    text: source.into(),
                });
                describe(&Diagnostic::from_message(file, &message))
            }
        }
    }
}

// Lexer columns count Unicode scalar values, not bytes or UTF-16 code units.
// Offsets are half-open UTF-8 byte ranges like the highlighter. Preserve a
// missing column and don't guess a location for unpositioned compiler errors.
fn byte_range(source: &str, line: usize, column: Option<usize>) -> Option<(usize, usize)> {
    let line = line.checked_sub(1)?;
    let start = if line == 0 {
        0
    } else {
        source.match_indices('\n').nth(line - 1)?.0 + 1
    };
    let text = source[start..].split('\n').next()?.trim_end_matches('\r');
    if let Some(column) = column {
        let index = column.checked_sub(1)?;
        if let Some((at, ch)) = text.char_indices().nth(index) {
            return Some((start + at, start + at + ch.len_utf8()));
        }
        let end = start + text.len();
        return Some((end, end));
    }
    Some((
        start + text.len() - text.trim_start().len(),
        start + text.len(),
    ))
}

fn describe(diagnostic: &Diagnostic) -> String {
    let position = diagnostic
        .line
        .and_then(|line| {
            let (start, end) = byte_range(&diagnostic.source.text, line, diagnostic.column)?;
            let column = diagnostic
                .column
                .map_or_else(|| "null".into(), |col| col.to_string());
            Some(format!(
                r#""line":{line},"column":{column},"startByte":{start},"endByte":{end}"#
            ))
        })
        .unwrap_or_else(|| r#""line":null,"column":null,"startByte":null,"endByte":null"#.into());
    format!(
        r#"{{"ok":false,"diagnostics":[{{"severity":"error","message":{},{position}}}]}}"#,
        json_str(&diagnostic.message)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn byte_ranges_preserve_unicode_tabs_and_missing_columns() {
        let source = "үө\r\n\tҕ🙂x\n";
        let emoji = source.find('🙂').unwrap();
        assert_eq!(byte_range(source, 2, Some(3)), Some((emoji, emoji + 4)));
        assert_eq!(
            byte_range(source, 2, None),
            Some(("үө\r\n\t".len(), source.len() - 1))
        );
        assert_eq!(
            byte_range(source, 3, Some(1)),
            Some((source.len(), source.len()))
        );
        assert_eq!(byte_range(source, 4, Some(1)), None);
        assert_eq!(byte_range(source, 0, None), None);
    }

    #[test]
    fn reserved_identifier_points_at_the_correct_generated_token() {
        let source = "суруй(\"Саха 🙂\")\nбаар арай = 0\n";
        let result = StudioRuntime::check(source);
        let at = source.find("арай").unwrap();
        assert!(result.contains(r#""line":2,"column":6"#), "{result}");
        assert!(
            result.contains(&format!(r#""startByte":{at},"endByte":{}"#, at + 2)),
            "{result}"
        );
    }

    #[test]
    fn check_neither_executes_nor_resolves_imports_nor_resets_the_game() {
        let mut game = StudioRuntime::default();
        let start = "киллэр \"оонньуу\" о курдук\nо.спрайт(1, \"fox\", 50, 50)\nо.физика(1, 900)\n";
        assert!(game.start(start).contains(r#""has_loop":true"#));
        let source = "киллэр \"missing_module\" м курдук\nсуруй(1 / 0)\n";
        assert_eq!(
            StudioRuntime::check(source),
            r#"{"ok":true,"diagnostics":[]}"#
        );
        assert!(StudioRuntime::check("баар арай = 0").contains(r#""ok":false"#));
        assert!(game.step("0 0.08").contains(r#""vy":72"#));
    }
}
