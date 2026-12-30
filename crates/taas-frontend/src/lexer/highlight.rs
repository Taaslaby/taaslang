use std::ops::Range;

use super::morph::Tense;
use super::token::TokenKind;
use super::Lexer;

/// Класс фрагмента кода для подсветки в редакторе.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HlKind {
    Keyword,
    Operator,
    Constant,
    Ident,
    Number,
    Str,
    Comment,
    Punct,
    /// Суффикс `-быт`: завершённое значение
    Completed,
    /// Суффикс `-ыа`: обещание
    Intent,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HlSpan {
    /// Байтовый диапазон в исходной строке
    pub range: Range<usize>,
    pub kind: HlKind,
}

/// Размечает код тем же лексером, что и компилятор. Ошибки не прерывают разметку.
pub fn highlight(src: &str) -> Vec<HlSpan> {
    let byte_at: Vec<usize> = src
        .char_indices()
        .map(|(b, _)| b)
        .chain(std::iter::once(src.len()))
        .collect();
    let mut lexer = Lexer::new(src);
    let mut out = Vec::new();

    loop {
        let res = lexer.next_token();
        let range = byte_at[lexer.tok_start]..byte_at[lexer.pos];
        let kind = match res {
            Ok(tok) => match tok.kind {
                TokenKind::Eof => break,
                TokenKind::Word { tense, .. } => {
                    let suffix_kind = match tense {
                        Tense::Completed => HlKind::Completed,
                        Tense::Intent => HlKind::Intent,
                        Tense::Bare => HlKind::Ident,
                    };
                    // Корень — как имя, цепочка суффиксов — цветом времени
                    match src[range.clone()].find('-') {
                        Some(dash) => {
                            let split = range.start + dash;
                            out.push(HlSpan {
                                range: range.start..split,
                                kind: HlKind::Ident,
                            });
                            out.push(HlSpan {
                                range: split..range.end,
                                kind: suffix_kind,
                            });
                        }
                        None => out.push(HlSpan {
                            range,
                            kind: suffix_kind,
                        }),
                    }
                    continue;
                }
                kind => classify(&kind),
            },
            Err(_) => HlKind::Error,
        };
        if !range.is_empty() {
            out.push(HlSpan { range, kind });
        }
    }

    out.extend(lexer.comments.iter().map(|&(a, b)| HlSpan {
        range: byte_at[a]..byte_at[b],
        kind: HlKind::Comment,
    }));
    out.sort_by_key(|s| s.range.start);
    out
}

fn classify(kind: &TokenKind) -> HlKind {
    use TokenKind::*;
    match kind {
        Int(_) | Float(_) => HlKind::Number,
        Str(_) | FormatStr(_) => HlKind::Str,
        Ident(_) => HlKind::Ident,
        Kyrdyk | Symyia | Suoh | Billibet => HlKind::Constant,
        PlusEq | MinusEq | StarEq | AtEq | SlashEq | PercentEq | DotDot | DotDotEq | Plus
        | Minus | Star | At | Slash | Percent | Eq | EqEq | Bang | BangEq | Lt | LtEq | Gt
        | GtEq | SovLt | SovGt | SovEq | Arrow | FatArrow | FromCase | Uonna | Ebeter
        | Buolbatah => HlKind::Operator,
        LParen | RParen | LBrace | RBrace | LBracket | RBracket | Comma | Semicolon | Colon
        | Dot => HlKind::Punct,
        _ => HlKind::Keyword,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(src: &str) -> Vec<(&str, HlKind)> {
        highlight(src)
            .into_iter()
            .map(|s| (&src[s.range], s.kind))
            .collect()
    }

    #[test]
    fn highlights_keywords_suffixes_and_comments() {
        let k = kinds("баар x = (0.5)сигм-ыа // обещание\nарай сөп буоллаҕына ^");
        assert_eq!(k[0], ("баар", HlKind::Keyword));
        assert_eq!(k[1], ("x", HlKind::Ident));
        assert_eq!(k[2], ("=", HlKind::Operator));
        assert_eq!(k[4], ("0.5", HlKind::Number));
        assert_eq!(k[6], ("сигм", HlKind::Ident));
        assert_eq!(k[7], ("-ыа", HlKind::Intent));
        assert_eq!(k[8], ("// обещание", HlKind::Comment));
        assert_eq!(k[10], ("сөп", HlKind::Constant));
        assert_eq!(k.last().unwrap(), &("^", HlKind::Error));
    }

    #[test]
    fn highlights_sakha_harmony_and_negation() {
        let k = kinds("арай x оҕо-ттон кыра буолбатаҕына (1)көр-бүт; !сөп");
        assert!(k.contains(&("-ттон", HlKind::Operator)));
        assert!(k.contains(&("буолбатаҕына", HlKind::Keyword)));
        assert!(k.contains(&("-бүт", HlKind::Completed)));
        assert!(k.contains(&("!", HlKind::Operator)));
        assert!(kinds("A @= B").contains(&("@=", HlKind::Operator)));
    }
}

#[cfg(test)]
mod format_highlight_tests {
    use super::*;

    #[test]
    fn formatted_strings_cover_the_prefix_and_do_not_overlap_embedded_comments() {
        let source = "баар x = т\"ҕ {1 // } ignored\n + 2}\" // tail";
        let spans = highlight(source);
        assert!(spans
            .windows(2)
            .all(|pair| pair[0].range.end <= pair[1].range.start));
        let string = spans.iter().find(|span| span.kind == HlKind::Str).unwrap();
        assert_eq!(
            &source[string.range.clone()],
            "т\"ҕ {1 // } ignored\n + 2}\""
        );
        let comment = spans
            .iter()
            .find(|span| span.kind == HlKind::Comment)
            .unwrap();
        assert_eq!(&source[comment.range.clone()], "// tail");
    }
}
