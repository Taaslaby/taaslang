use crate::lexer::morph::Tense;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Span {
    pub line: usize,
    pub col: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub enum TokenKind {
    // Литералы
    Int(i64),
    Float(f64),
    Str(String),
    Ident(String),
    /// Слово с морфологическими суффиксами (например: сигм-бит, ахсаан-ыа, киир-ҥ)
    Word {
        root: String,
        tense: Tense,
        honorific: bool,
    },

    // Ключевые слова (саха)
    Uur,        // уур / баар (let)
    Oskotun,    // өскөтүн / өскө (if)
    Arai,       // арай (допустим / if SOV)
    Buollagyna, // буоллаҕына (если / then)
    Atynnyk,    // атыннык / атын (else)
    Tuhary,     // тухары (while)
    Ulete,      // үлэтэ / үлэ (fn)
    Kylaas,     // кылаас / тыл (class)
    Sagalaa,    // саҕалаа (запусти / call 0-arg)
    Tenge,      // тэҥҥэ (параллельно / spawn)
    Tonnor,     // төннөр / биэр (return)
    Kyrdyk,     // кырдьык / сөп (true)
    Symyia,     // сымыйа / сыыһа (false)
    Suoh,       // суох / һуох (nil / пусто)
    Billibet,   // биллибэт (неизвестно)
    Duo,        // дуо (спросить/вычислить -ыа)
    Kordoror,   // көрдөрөр (видимое)
    Harys,      // харыс (оберегаемое)
    Aattammat,  // ааттаммат (приватное / табу)
    Komullubeteh, // көмүллүбэтэх (непогребённое)
    Buollun,    // буоллун (да будет)
    Uonna,      // уонна (and)
    Ebeter,     // эбэтэр (or)
    Buolbatah,  // буолбатах (not)
    Ten,        // тэн (от — для диапазона)
    FromCase,   // -тан / -тэн / -тэҥ (исходный падеж «чем ...» для SOV-сравнения)
    Dyly,       // дылы / диэри (до — для диапазона)
    Ihiger,     // иһигэр (внутри / in)
    Tal,        // тал (выбери: сопоставление с образцом)

    // Операторы
    Plus,
    Minus,
    Star,
    Slash,
    Percent,
    Eq,
    EqEq,
    BangEq,
    Lt,
    LtEq,
    Gt,
    GtEq,
    FatArrow, // => (в ветках тал)

    // Разделители
    LParen,
    RParen,
    LBrace,
    RBrace,
    LBracket,
    RBracket,
    Comma,
    Semicolon,
    Colon,
    Dot,

    Eof,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Token {
    pub kind: TokenKind,
    pub span: Span,
    /// Перед токеном был пробел, перевод строки или комментарий
    pub spaced: bool,
}
