use crate::lexer::morph::Tense;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Span {
    pub line: usize,
    pub col: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub enum FormatTokenPart {
    Literal(String),
    Expression(Vec<Token>),
}

#[derive(Debug, Clone, PartialEq)]
pub enum TokenKind {
    // Литералы
    Int(i64),
    Float(f64),
    Str(String),
    FormatStr(Vec<FormatTokenPart>),
    Ident(String),
    /// Слово с морфологическими суффиксами (например: сигм-бит, ахсаан-ыа)
    Word {
        root: String,
        tense: Tense,
    },

    // Ключевые слова (саха)
    Immutable,    // тыытыллабат (неизменяемое имя)
    Uur,          // уур / баар / аргумент (let)
    Oskotun,      // өскөтүн / өскө (if)
    EnglishIf,    // if (brace-delimited condition)
    Arai,         // арай (допустим / if SOV)
    Buollagyna,   // буоллаҕына (если / then)
    Buolbatagyna, // буолбатаҕына (если не / unless)
    Atynnyk,      // атыннык / атын (else)
    For,          // хас
    Break,        // тохтоо
    Continue,     // салҕаа
    Tuhary,       // тухары (while)
    Ulete,        // үлэтэ / үлэ (fn)
    Kylaas,       // кылаас / тыл (class)
    Sagalaa,      // саҕалаа (запусти / call 0-arg)
    Tenge,        // тэҥҥэ (параллельно / spawn)
    Tonnor,       // төннөр / биэр (return)
    Kyrdyk,       // кырдьык / сөп (true)
    Symyia,       // сымыйа / сыыһа (false)
    Suoh,         // суох / һуох (nil / пусто)
    Billibet,     // биллибэт (неизвестно)
    Duo,          // дуо (спросить/вычислить -ыа)
    Kordoror,     // көрдөрөр (видимое)
    Uonna,        // уонна (and)
    Ebeter,       // эбэтэр (or)
    Buolbatah,    // буолбатах (not)
    Ten,          // тэн (от — для диапазона)
    FromCase,     // -тан / -тэн / -тон / -төн и др. (исходный падеж «чем ...» для SOV-сравнения)
    Dyly,         // дылы / диэри (до — для диапазона)
    Ihiger,       // иһигэр (внутри / in)
    Tal,          // тал (выбери: сопоставление с образцом)
    Killer,       // киллэр (подключить модуль / библиотеку)

    // Операторы
    Plus,
    Minus,
    Star,
    At,
    Slash,
    Percent,
    PlusEq,
    MinusEq,
    StarEq,
    AtEq,
    SlashEq,
    PercentEq,
    DotDot,
    DotDotEq,
    Eq,
    EqEq,
    SovEq, // тэҥ (word form; unlike '==', can follow its second operand)
    SovLt, // кыра
    SovGt, // улахан
    Bang,
    BangEq,
    Lt,
    LtEq,
    Gt,
    GtEq,
    Arrow,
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
