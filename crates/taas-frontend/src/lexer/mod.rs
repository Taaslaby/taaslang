pub mod highlight;
pub mod morph;
pub mod token;

use morph::{is_suffix, normalize_dialect, parse_morph_word, Tense};
use token::{Span, Token, TokenKind};

pub struct Lexer<'a> {
    chars: Vec<char>,
    pos: usize,
    line: usize,
    col: usize,
    _src: &'a str,
    /// Начало последнего токена (индекс символа) — для подсветки
    tok_start: usize,
    /// Диапазоны комментариев (индексы символов) — для подсветки
    comments: Vec<(usize, usize)>,
}

impl<'a> Lexer<'a> {
    pub fn new(src: &'a str) -> Self {
        Self {
            chars: src.chars().collect(),
            pos: 0,
            line: 1,
            col: 1,
            _src: src,
            tok_start: 0,
            comments: Vec::new(),
        }
    }

    fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }

    fn peek_next(&self) -> Option<char> {
        self.chars.get(self.pos + 1).copied()
    }

    fn advance(&mut self) -> Option<char> {
        let ch = self.chars.get(self.pos).copied()?;
        self.pos += 1;
        if ch == '\n' {
            self.line += 1;
            self.col = 1;
        } else {
            self.col += 1;
        }
        Some(ch)
    }

    fn skip_whitespace_and_comments(&mut self) {
        loop {
            while let Some(c) = self.peek() {
                if c.is_whitespace() {
                    self.advance();
                } else {
                    break;
                }
            }
            if self.peek() == Some('/') && self.peek_next() == Some('/') {
                let start = self.pos;
                while let Some(c) = self.peek() {
                    if c == '\n' {
                        break;
                    }
                    self.advance();
                }
                self.comments.push((start, self.pos));
            } else {
                break;
            }
        }
    }

    pub fn tokenize(&mut self) -> Result<Vec<Token>, String> {
        let mut tokens = Vec::new();
        loop {
            let tok = self.next_token()?;
            let eof = matches!(tok.kind, TokenKind::Eof);
            tokens.push(tok);
            if eof {
                return Ok(tokens);
            }
        }
    }

    /// Читает один токен. После ошибки лексер можно продолжать: плохой символ уже пропущен.
    fn next_token(&mut self) -> Result<Token, String> {
        {
            let before = self.pos;
            self.skip_whitespace_and_comments();
            let spaced = self.pos > before;
            self.tok_start = self.pos;
            let span = Span {
                line: self.line,
                col: self.col,
            };
            let Some(ch) = self.advance() else {
                return Ok(Token {
                    kind: TokenKind::Eof,
                    span,
                    spaced,
                });
            };

            let kind = match ch {
                '+' => TokenKind::Plus,
                '-' => {
                    // Проверяем падежный суффикс после числа/выражения: -тэн, -тан, -тэҥ
                    let rest: String = self.chars[self.pos..].iter().take(4).collect();
                    if rest.starts_with("тэн") || rest.starts_with("тан") || rest.starts_with("тэҥ")
                    {
                        for _ in 0..3 {
                            self.advance();
                        }
                        TokenKind::FromCase
                    } else {
                        TokenKind::Minus
                    }
                }
                '*' => TokenKind::Star,
                '/' => TokenKind::Slash,
                '%' => TokenKind::Percent,
                '(' => TokenKind::LParen,
                ')' => TokenKind::RParen,
                '{' => TokenKind::LBrace,
                '}' => TokenKind::RBrace,
                '[' => TokenKind::LBracket,
                ']' => TokenKind::RBracket,
                ',' => TokenKind::Comma,
                ';' => TokenKind::Semicolon,
                ':' => TokenKind::Colon,
                '.' => TokenKind::Dot,
                '=' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::EqEq
                    } else if self.peek() == Some('>') {
                        self.advance();
                        TokenKind::FatArrow
                    } else {
                        TokenKind::Eq
                    }
                }
                '!' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::BangEq
                    } else {
                        return Err(format!(
                            "Сыыһа ({}:{}): '!' кэнниттэн '=' наада (эбэтэр 'буолбатах' туттуҥ)",
                            span.line, span.col
                        ));
                    }
                }
                '<' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::LtEq
                    } else {
                        TokenKind::Lt
                    }
                }
                '>' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::GtEq
                    } else {
                        TokenKind::Gt
                    }
                }
                '"' => self.read_string(span)?,
                c if c.is_ascii_digit() => self.read_number(c, span)?,
                c if is_ident_start(c) => self.read_ident(c),
                other => {
                    return Err(format!(
                        "Сыыһа ({}:{}): биллибэт бэлиэ '{}'",
                        span.line, span.col, other
                    ));
                }
            };

            Ok(Token { kind, span, spaced })
        }
    }

    fn read_string(&mut self, span: Span) -> Result<TokenKind, String> {
        let mut s = String::new();
        while let Some(c) = self.advance() {
            match c {
                '"' => return Ok(TokenKind::Str(s)),
                '\\' => match self.advance() {
                    Some('n') => s.push('\n'),
                    Some('t') => s.push('\t'),
                    Some('"') => s.push('"'),
                    Some('\\') => s.push('\\'),
                    Some(other) => s.push(other),
                    None => {
                        return Err(format!(
                            "Сыыһа ({}:{}): сабыллыбатах строка",
                            span.line, span.col
                        ));
                    }
                },
                other => s.push(other),
            }
        }
        Err(format!(
            "Сыыһа ({}:{}): сабыллыбатах строка",
            span.line, span.col
        ))
    }

    fn read_number(&mut self, first: char, span: Span) -> Result<TokenKind, String> {
        let mut s = String::new();
        s.push(first);
        let mut is_float = false;
        while let Some(c) = self.peek() {
            if c.is_ascii_digit() {
                s.push(c);
                self.advance();
            } else if c == '.' && !is_float && self.peek_next().is_some_and(|n| n.is_ascii_digit())
            {
                is_float = true;
                s.push(c);
                self.advance();
            } else {
                break;
            }
        }
        if is_float {
            let v = s.parse::<f64>().map_err(|_| {
                format!("Сыыһа ({}:{}): сыыһа чыыһыла '{}'", span.line, span.col, s)
            })?;
            Ok(TokenKind::Float(v))
        } else {
            let v = s.parse::<i64>().map_err(|_| {
                format!("Сыыһа ({}:{}): сыыһа чыыһыла '{}'", span.line, span.col, s)
            })?;
            Ok(TokenKind::Int(v))
        }
    }

    /// После '-' стоит известный суффикс (а не имя для вычитания).
    fn suffix_ahead(&self) -> bool {
        let word: String = self.chars[self.pos + 1..]
            .iter()
            .take_while(|c| is_ident_continue(**c))
            .collect();
        is_suffix(&word)
    }

    fn read_ident(&mut self, first: char) -> TokenKind {
        let mut s = String::new();
        s.push(first);
        while let Some(c) = self.peek() {
            if is_ident_continue(c) {
                s.push(c);
                self.advance();
            } else if c == '-' && self.suffix_ahead() {
                // Дефисный суффикс времени/обращения: сигм-бит, ахсаан-ыа, киир-ҥ
                s.push(c);
                self.advance();
            } else {
                break;
            }
        }

        if s.contains('-') {
            let mw = parse_morph_word(&s);
            if mw.tense != Tense::Bare || mw.honorific {
                return TokenKind::Word {
                    root: mw.root,
                    tense: mw.tense,
                    honorific: mw.honorific,
                };
            }
        }

        let norm = normalize_dialect(&s);
        match norm.as_str() {
            "уур" | "баар" => TokenKind::Uur,
            "өскөтүн" | "өскө" => TokenKind::Oskotun,
            "арай" => TokenKind::Arai,
            "буоллаҕына" => TokenKind::Buollagyna,
            "атыннык" | "атын" => TokenKind::Atynnyk,
            "тухары" => TokenKind::Tuhary,
            "үлэтэ" | "үлэ" => TokenKind::Ulete,
            "кылаас" | "тыл" => TokenKind::Kylaas,
            "саҕалаа" => TokenKind::Sagalaa,
            "тэҥҥэ" => TokenKind::Tenge,
            "төннөр" | "биэр" => TokenKind::Tonnor,
            "кырдьык" | "сөп" => TokenKind::Kyrdyk,
            "сымыйа" | "сыыһа" => TokenKind::Symyia,
            "суох" => TokenKind::Suoh,
            "биллибэт" => TokenKind::Billibet,
            "дуо" => TokenKind::Duo,
            "көрдөрөр" => TokenKind::Kordoror,
            "харыс" => TokenKind::Harys,
            "ааттаммат" => TokenKind::Aattammat,
            "көмүллүбэтэх" => TokenKind::Komullubeteh,
            "буоллун" => TokenKind::Buollun,
            "уонна" => TokenKind::Uonna,
            "эбэтэр" => TokenKind::Ebeter,
            "буолбатах" => TokenKind::Buolbatah,
            "тэн" => TokenKind::Ten,
            "дылы" | "диэри" => TokenKind::Dyly,
            "иһигэр" => TokenKind::Ihiger,
            "тал" => TokenKind::Tal,
            // Словесные операторы v1.0
            "эбии" => TokenKind::Plus,
            "көҕүрэт" => TokenKind::Minus,
            "төгүл" => TokenKind::Star,
            "түҥэт" => TokenKind::Slash,
            "улахан" => TokenKind::Gt,
            "кыра" => TokenKind::Lt,
            "тэҥ" => TokenKind::EqEq,
            _ => TokenKind::Ident(norm),
        }
    }
}

fn is_ident_start(c: char) -> bool {
    c.is_alphabetic() || c == '_'
}

fn is_ident_continue(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}
