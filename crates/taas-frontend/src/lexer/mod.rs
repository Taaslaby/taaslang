pub mod highlight;
pub mod morph;
pub mod token;

use morph::{is_suffix, normalize_dialect, parse_morph_word, Tense};
use token::{FormatTokenPart, Span, Token, TokenKind};

pub struct Lexer<'a> {
    chars: Vec<char>,
    pos: usize,
    line: usize,
    col: usize,
    _src: &'a str,
    /// Начало последнего токена (индекс символа) — для подсветки
    tok_start: usize,
    property_name: bool,
    format_depth: usize,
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
            property_name: false,
            format_depth: 0,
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
                '+' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::PlusEq
                    } else {
                        TokenKind::Plus
                    }
                }
                '-' => {
                    if self.peek() == Some('>') {
                        self.advance();
                        TokenKind::Arrow
                    } else if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::MinusEq
                    } else if let Some(len) = self.match_from_case() {
                        // Падежный суффикс исходного падежа (таһаарыы түһүк): -тан/-тэн/-тон/-төн и др.
                        for _ in 0..len {
                            self.advance();
                        }
                        TokenKind::FromCase
                    } else {
                        TokenKind::Minus
                    }
                }
                '*' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::StarEq
                    } else {
                        TokenKind::Star
                    }
                }
                '/' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::SlashEq
                    } else {
                        TokenKind::Slash
                    }
                }
                '%' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::PercentEq
                    } else {
                        TokenKind::Percent
                    }
                }
                '@' => {
                    if self.peek() == Some('=') {
                        self.advance();
                        TokenKind::AtEq
                    } else {
                        TokenKind::At
                    }
                }
                '(' => TokenKind::LParen,
                ')' => TokenKind::RParen,
                '{' => TokenKind::LBrace,
                '}' => TokenKind::RBrace,
                '[' => TokenKind::LBracket,
                ']' => TokenKind::RBracket,
                ',' => TokenKind::Comma,
                ';' => TokenKind::Semicolon,
                ':' => TokenKind::Colon,
                '.' => {
                    if self.peek() == Some('.') {
                        self.advance();
                        if self.peek() == Some('=') {
                            self.advance();
                            TokenKind::DotDotEq
                        } else {
                            TokenKind::DotDot
                        }
                    } else {
                        TokenKind::Dot
                    }
                }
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
                        TokenKind::Bang
                    }
                }
                '&' | '|' => {
                    if self.peek() != Some(ch) {
                        return Err(format!(
                            "Сыыһа ({}:{}): используйте '{}'",
                            span.line,
                            span.col,
                            if ch == '&' { "&&" } else { "||" }
                        ));
                    }
                    self.advance();
                    if ch == '&' {
                        TokenKind::Uonna
                    } else {
                        TokenKind::Ebeter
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
                'f' | 'т' if self.peek() == Some('"') && !self.property_name => {
                    self.advance(); // Opening quote after the prefix.
                    let start = self.tok_start;
                    let result = self.read_format_string(span);
                    self.tok_start = start;
                    result?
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

            self.property_name = matches!(kind, TokenKind::Dot);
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
                    Some('r') => s.push('\r'),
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

    fn format_error(span: Span, message: &str) -> String {
        format!("Сыыһа ({}:{}): {}", span.line, span.col, message)
    }

    fn read_format_string(&mut self, span: Span) -> Result<TokenKind, String> {
        if self.format_depth >= 64 {
            return Err(Self::format_error(
                span,
                "слишком глубокая вложенность форматированных строк",
            ));
        }
        self.format_depth += 1;
        let comments = self.comments.len();
        let result = self.read_format_parts(span);
        self.format_depth -= 1;
        // Highlight the complete formatted token as a string, without overlapping comments.
        self.comments.truncate(comments);
        result.map(TokenKind::FormatStr)
    }

    fn read_format_parts(&mut self, span: Span) -> Result<Vec<FormatTokenPart>, String> {
        let mut parts = Vec::new();
        let mut literal = String::new();
        loop {
            let at = Span {
                line: self.line,
                col: self.col,
            };
            let Some(ch) = self.advance() else {
                return Err(Self::format_error(
                    span,
                    "не закрыта форматированная строка",
                ));
            };
            match ch {
                '"' => {
                    if !literal.is_empty() {
                        parts.push(FormatTokenPart::Literal(literal));
                    }
                    return Ok(parts);
                }
                '\\' => {
                    let escaped = self.advance().ok_or_else(|| {
                        Self::format_error(span, "не закрыта форматированная строка")
                    })?;
                    literal.push(match escaped {
                        'n' => '\n',
                        'r' => '\r',
                        't' => '\t',
                        other => other,
                    });
                }
                '{' if self.peek() == Some('{') => {
                    self.advance();
                    literal.push('{');
                }
                '}' if self.peek() == Some('}') => {
                    self.advance();
                    literal.push('}');
                }
                '{' => {
                    if !literal.is_empty() {
                        parts.push(FormatTokenPart::Literal(std::mem::take(&mut literal)));
                    }
                    parts.push(FormatTokenPart::Expression(
                        self.read_format_expression(at)?,
                    ));
                }
                '}' => {
                    return Err(Self::format_error(
                        at,
                        "одиночная '}' в форматированной строке; используйте '}}'",
                    ))
                }
                other => literal.push(other),
            }
        }
    }

    fn read_format_expression(&mut self, opening: Span) -> Result<Vec<Token>, String> {
        self.property_name = false;
        let mut expected = vec![TokenKind::RBrace];
        let mut tokens = Vec::new();
        loop {
            let mut token = self.next_token()?;
            match &token.kind {
                TokenKind::LParen => expected.push(TokenKind::RParen),
                TokenKind::LBracket => expected.push(TokenKind::RBracket),
                TokenKind::LBrace => expected.push(TokenKind::RBrace),
                TokenKind::RParen | TokenKind::RBracket | TokenKind::RBrace => {
                    if expected.last() != Some(&token.kind) {
                        return Err(Self::format_error(
                            token.span,
                            "непарная скобка во вставке форматированной строки",
                        ));
                    }
                    expected.pop();
                    if expected.is_empty() {
                        if tokens.is_empty() {
                            return Err(Self::format_error(
                                opening,
                                "пустая вставка форматированной строки",
                            ));
                        }
                        token.kind = TokenKind::Eof;
                        tokens.push(token);
                        return Ok(tokens);
                    }
                }
                TokenKind::Eof => {
                    return Err(Self::format_error(
                        opening,
                        "не закрыта вставка форматированной строки; ожидалась '}'",
                    ))
                }
                _ => {}
            }
            tokens.push(token);
        }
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

    fn match_from_case(&self) -> Option<usize> {
        const SUFFIXES: &[&str] = &[
            "ттан", "ттэн", "ттон", "ттөн", "тан", "тэн", "тон", "төн", "дан", "дэн", "дон", "дөн",
            "нан", "нэн", "нон", "нөн", "тэҥ",
        ];
        for suffix in SUFFIXES {
            let len = suffix.chars().count();
            if self
                .chars
                .get(self.pos..self.pos + len)
                .is_some_and(|slice| {
                    slice.iter().copied().eq(suffix.chars())
                        && !self
                            .chars
                            .get(self.pos + len)
                            .copied()
                            .is_some_and(is_ident_continue)
                })
            {
                return Some(len);
            }
        }
        None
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
                // Дефисный суффикс времени: сигм-бит, ахсаан-ыа
                s.push(c);
                self.advance();
            } else {
                break;
            }
        }

        // A name after '.' is an exact property/key, even when it spells a keyword.
        if self.property_name {
            return TokenKind::Ident(s);
        }

        if s.contains('-') {
            let mw = parse_morph_word(&s);
            if mw.tense != Tense::Bare {
                return TokenKind::Word {
                    root: mw.root,
                    tense: mw.tense,
                };
            }
        }

        // Exact whole-token English aliases; literals/comments and member names
        // never pass through this keyword table. No source rewriting.
        let english = match s.as_str() {
            "fn" => Some(TokenKind::Ulete),
            "let" => Some(TokenKind::Uur),
            "const" => Some(TokenKind::Immutable),
            "if" => Some(TokenKind::EnglishIf),
            "else" => Some(TokenKind::Atynnyk),
            "while" => Some(TokenKind::Tuhary),
            "break" => Some(TokenKind::Break),
            "continue" => Some(TokenKind::Continue),
            "return" => Some(TokenKind::Tonnor),
            "true" => Some(TokenKind::Kyrdyk),
            "false" => Some(TokenKind::Symyia),
            "and" => Some(TokenKind::Uonna),
            "or" => Some(TokenKind::Ebeter),
            "not" => Some(TokenKind::Buolbatah),
            _ => None,
        };
        if let Some(kind) = english {
            return kind;
        }
        let norm = normalize_dialect(&s);
        match norm.as_str() {
            "тыытыллыбат" | "тыытыллабат" => TokenKind::Immutable,
            "уур" | "баар" | "аргумент" => TokenKind::Uur,
            "өскөтүн" | "өскө" => TokenKind::Oskotun,
            "арай" => TokenKind::Arai,
            "буоллаҕына" => TokenKind::Buollagyna,
            "буолбатаҕына" => TokenKind::Buolbatagyna,
            "атыннык" | "атын" => TokenKind::Atynnyk,
            "хас" => TokenKind::For,
            "тохтоо" => TokenKind::Break,
            "салҕаа" => TokenKind::Continue,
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
            "уонна" => TokenKind::Uonna,
            "эбэтэр" => TokenKind::Ebeter,
            "буолбатах" => TokenKind::Buolbatah,
            "тэн" | "тан" => TokenKind::Ten,
            "дылы" | "диэри" => TokenKind::Dyly,
            "иһигэр" => TokenKind::Ihiger,
            "тал" => TokenKind::Tal,
            "киллэр" => TokenKind::Killer,
            // Словесные сравнения сохраняются.
            "улахан" => TokenKind::SovGt,
            "кыра" => TokenKind::SovLt,
            "тэҥ" => TokenKind::SovEq,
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
