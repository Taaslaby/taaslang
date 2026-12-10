#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Visibility {
    Visible,   // көрдөрөр
    Protected, // харыс
    Taboo,     // ааттаммат
}

#[derive(Debug, Clone)]
pub enum Expr {
    Int(i64),
    Float(f64),
    Bool(bool),
    Nil,
    Str(String),
    Var(String),
    Array(Vec<Expr>),
    Index {
        target: Box<Expr>,
        index: Box<Expr>,
    },
    GetProp {
        target: Box<Expr>,
        name: String,
    },
    Unary {
        op: UnaryOp,
        expr: Box<Expr>,
    },
    Binary {
        left: Box<Expr>,
        op: BinaryOp,
        right: Box<Expr>,
    },
    Call {
        callee: Box<Expr>,
        args: Vec<Expr>,
    },
    /// Ленивое обещание (-ыа): (x)сигм-ыа
    LazyCall {
        callee: Box<Expr>,
        args: Vec<Expr>,
    },
    /// Спросить ленивое значение: x дуо
    Force(Box<Expr>),
    Range {
        start: Box<Expr>,
        end: Box<Expr>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnaryOp {
    Neg,
    Not,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinaryOp {
    Add,
    Sub,
    Mul,
    Div,
    Mod,
    Eq,
    Neq,
    Lt,
    LtEq,
    Gt,
    GtEq,
    And,
    Or,
    In,
}

/// Ветка `тал`: срабатывает, если значение равно одному из образцов
/// (или попадает в диапазон `a тэн b дылы`).
#[derive(Debug, Clone)]
pub struct MatchArm {
    pub patterns: Vec<Expr>,
    pub body: Vec<Stmt>,
}

#[derive(Debug, Clone)]
pub enum Stmt {
    Let {
        name: String,
        value: Expr,
    },
    Assign {
        name: String,
        value: Expr,
    },
    IndexAssign {
        target: Expr,
        index: Expr,
        value: Expr,
    },
    SetProp {
        target: Expr,
        name: String,
        value: Expr,
    },
    ClassDecl {
        name: String,
        methods: Vec<Stmt>,
    },
    If {
        cond: Expr,
        then_branch: Vec<Stmt>,
        else_branch: Option<Vec<Stmt>>,
    },
    While {
        cond: Expr,
        body: Vec<Stmt>,
    },
    FnDecl {
        name: String,
        visibility: Visibility,
        params: Vec<String>,
        body: Vec<Stmt>,
    },
    Return(Option<Expr>),
    /// Обряд погребения: көмүллүбэтэх суох буоллун
    Bury,
    Spawn {
        callee: Expr,
        args: Vec<Expr>,
    },
    Expr(Expr),
    /// Маркер: следующие инструкции относятся к этой строке исходника
    Line(usize),
    /// `тал значение { образец, ... => ...  атын => ... }`
    Match {
        subject: Expr,
        arms: Vec<MatchArm>,
        default: Option<Vec<Stmt>>,
    },
}
