use crate::lexer::token::Span;
use crate::types::{Type, TypedParam};

#[derive(Debug, Clone)]
pub enum Expr {
    Type(Type),
    Located {
        span: Span,
        expr: Box<Expr>,
    },
    If {
        cond: Box<Expr>,
        then_value: Box<Expr>,
        else_value: Box<Expr>,
    },
    Int(i64),
    Float(f64),
    Bool(bool),
    Nil,
    Str(String),
    FormatString(Vec<FormatPart>),
    Var(String),
    Array(Vec<Expr>),
    Dict(Vec<(Expr, Expr)>),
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
        inclusive: bool,
        start: Box<Expr>,
        end: Box<Expr>,
    },
    /// Анонимная функция: `үлэ(x) { ... }` или `үлэ { ... }`
    Fn {
        params: Vec<String>,
        body: Vec<Stmt>,
    },
}

#[derive(Debug, Clone)]
pub enum FormatPart {
    Literal(String),
    Expression(Box<Expr>),
}

impl Expr {
    pub fn at(self, span: Span) -> Self {
        Self::Located {
            span,
            expr: Box::new(self),
        }
    }

    pub fn unlocated(&self) -> &Self {
        match self {
            Self::Located { expr, .. } => expr.unlocated(),
            _ => self,
        }
    }

    pub fn into_unlocated(self) -> Self {
        match self {
            Self::Located { expr, .. } => expr.into_unlocated(),
            _ => self,
        }
    }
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
    MatMul,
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
    TypedLet {
        mutable: bool,
        name: String,
        ty: Type,
        value: Expr,
    },
    TypedFn {
        name: String,
        params: Vec<TypedParam>,
        result: Option<Type>,
        body: Vec<Stmt>,
    },
    Located {
        span: Span,
        stmt: Box<Stmt>,
    },
    Position(Span),
    For {
        name: String,
        value_name: Option<String>,
        iterable: Expr,
        body: Vec<Stmt>,
    },
    Break,
    Continue,
    Block(Vec<Stmt>),
    Let {
        mutable: bool,
        name: String,
        value: Expr,
    },
    /// Подключить модуль/библиотеку: `киллэр "аат"` или `киллэр "путь" псевдоним`
    Import {
        path: String,
        alias: Option<String>,
    },
    CompoundAssign {
        target: Expr,
        op: BinaryOp,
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

        params: Vec<String>,
        body: Vec<Stmt>,
    },
    Return(Option<Expr>),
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

impl Stmt {
    pub fn at(self, span: Span) -> Self {
        Self::Located {
            span,
            stmt: Box::new(self),
        }
    }
}
