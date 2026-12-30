use crate::ast::{BinaryOp, Expr, FormatPart, MatchArm, Stmt, UnaryOp};
use crate::lexer::morph::Tense;
use crate::lexer::token::{FormatTokenPart, Span, Token, TokenKind};
use crate::types::{Type, TypedParam};

// Next word-form comparison at the same nesting level and on the same line.
// Jump across balanced operand groups instead of searching their contents.
// A linear index keeps long expressions and repeated spaced '-' cheap.
fn index_sov(tokens: &[Token]) -> Vec<Option<usize>> {
    use TokenKind::*;
    let mut closes = vec![None; tokens.len()];
    let mut open = Vec::new();
    for (i, tok) in tokens.iter().enumerate() {
        match tok.kind {
            LParen | LBracket | LBrace => open.push(i),
            RParen | RBracket | RBrace => {
                if let Some(start) = open.pop() {
                    if matches!(
                        (&tokens[start].kind, &tok.kind),
                        (LParen, RParen) | (LBracket, RBracket) | (LBrace, RBrace)
                    ) {
                        closes[start] = Some(i);
                    }
                }
            }
            _ => {}
        }
    }

    let mut next = vec![None; tokens.len()];
    for (i, tok) in tokens.iter().enumerate().rev() {
        next[i] = match tok.kind {
            SovEq | SovLt | SovGt => Some(i),
            LBrace | RParen | RBracket | RBrace | Comma | Semicolon | Colon | Eq | EqEq
            | BangEq | Lt | LtEq | Gt | GtEq | Uonna | Ebeter | Buollagyna | Buolbatagyna
            | Atynnyk | Tuhary | FatArrow | Eof => None,
            _ => {
                let start = match tok.kind {
                    LParen | LBracket => closes[i]
                        .filter(|&j| tokens[j].span.line == tok.span.line)
                        .map(|j| j + 1),
                    _ => Some(i + 1),
                };
                start
                    .filter(|&j| tokens.get(j).is_some_and(|t| t.span.line == tok.span.line))
                    .and_then(|j| next[j])
            }
        };
    }
    next
}

type FnSignatureAndBody = (Vec<TypedParam>, Option<Type>, Vec<Stmt>);

pub struct Parser {
    next_sov: Vec<Option<usize>>,
    sov_stop: Option<usize>,
    tokens: Vec<Token>,
    pos: usize,
}

impl Parser {
    pub fn new(tokens: Vec<Token>) -> Self {
        let next_sov = index_sov(&tokens);
        Self {
            tokens,
            pos: 0,
            next_sov,
            sov_stop: None,
        }
    }

    fn peek(&self) -> &Token {
        &self.tokens[self.pos.min(self.tokens.len() - 1)]
    }

    fn peek_next(&self) -> Option<&Token> {
        self.tokens.get(self.pos + 1)
    }

    fn advance(&mut self) -> &Token {
        let tok = &self.tokens[self.pos.min(self.tokens.len() - 1)];
        if self.pos < self.tokens.len() - 1 {
            self.pos += 1;
        }
        tok
    }

    fn is_eof(&self) -> bool {
        matches!(self.peek().kind, TokenKind::Eof)
    }

    fn consume(&mut self, expected: &TokenKind, msg: &str) -> Result<(), String> {
        if &self.peek().kind == expected {
            self.advance();
            Ok(())
        } else {
            let t = self.peek();
            Err(format!(
                "Синтаксис сыыһата ({}:{}): {} (көһүннэ {:?})",
                t.span.line, t.span.col, msg, t.kind
            ))
        }
    }

    fn consume_ident(&mut self, msg: &str) -> Result<String, String> {
        let t = self.peek().clone();
        if let TokenKind::Ident(name) = t.kind {
            self.advance();
            Ok(name)
        } else {
            Err(format!(
                "Синтаксис сыыһата ({}:{}): {} (көһүннэ {:?})",
                t.span.line, t.span.col, msg, t.kind
            ))
        }
    }

    fn skip_semicolons(&mut self) {
        while matches!(self.peek().kind, TokenKind::Semicolon) {
            self.advance();
        }
    }

    /// Утверждение вместе с маркером его строки.
    fn push_stmt(&mut self, stmts: &mut Vec<Stmt>) -> Result<(), String> {
        stmts.push(Stmt::Position(self.peek().span));
        stmts.push(self.parse_stmt()?);
        Ok(())
    }

    pub fn parse(&mut self) -> Result<Vec<Stmt>, String> {
        let mut stmts = Vec::new();
        self.skip_semicolons();
        while !self.is_eof() {
            self.push_stmt(&mut stmts)?;
            self.skip_semicolons();
        }
        Ok(stmts)
    }

    fn parse_block(&mut self) -> Result<Vec<Stmt>, String> {
        self.consume(&TokenKind::LBrace, "'{' күүтүллэр")?;
        let mut stmts = Vec::new();
        self.skip_semicolons();
        while !matches!(self.peek().kind, TokenKind::RBrace | TokenKind::Eof) {
            self.push_stmt(&mut stmts)?;
            self.skip_semicolons();
        }
        self.consume(&TokenKind::RBrace, "'}' күүтүллэр")?;
        Ok(stmts)
    }

    fn parse_block_or_stmt(&mut self) -> Result<Vec<Stmt>, String> {
        if matches!(self.peek().kind, TokenKind::LBrace) {
            self.parse_block()
        } else {
            let mut stmts = Vec::new();
            self.push_stmt(&mut stmts)?;
            Ok(stmts)
        }
    }

    fn parse_type(&mut self) -> Result<Type, String> {
        let span = self.peek().span;
        let name = self.consume_ident("ожидалось имя типа")?;
        if let Some(scalar) = Type::scalar_name(&name) {
            return Ok(Type::Scalar(scalar));
        }
        if name == "матрица2" {
            self.consume(&TokenKind::Lt, "после матрица2 нужно '<'")?;
            let component = self.consume_ident("ожидался УЧ32")?;
            if Type::scalar_name(&component) != Some(crate::types::ScalarType::F32) {
                return Err(format!(
                    "Синтаксис сыыһата ({}:{}): матрица2 требует УЧ32",
                    span.line, span.col
                ));
            }
            self.consume(&TokenKind::Gt, "ожидалась '>' после типа матрицы")?;
            return Ok(Type::Matrix2);
        }
        if let Some(width) = Type::vector_name(&name) {
            self.consume(&TokenKind::Lt, "после векторного типа нужно '<'")?;
            let scalar_name = self.consume_ident("ожидался скалярный тип вектора")?;
            let scalar = Type::scalar_name(&scalar_name).ok_or_else(|| {
                format!(
                    "Синтаксис сыыһата ({}:{}): неизвестный скалярный тип {}",
                    span.line, span.col, scalar_name
                )
            })?;
            self.consume(&TokenKind::Gt, "ожидалась '>' после типа вектора")?;
            return Ok(Type::Vector(width, scalar));
        }
        Err(format!(
            "Синтаксис сыыһата ({}:{}): неизвестный тип {}",
            span.line, span.col, name
        ))
    }

    fn parse_fn_params_and_body(&mut self) -> Result<FnSignatureAndBody, String> {
        let mut params = Vec::new();
        if matches!(self.peek().kind, TokenKind::LParen) {
            self.advance();
            if !matches!(self.peek().kind, TokenKind::RParen) {
                loop {
                    let name = self.consume_ident("параметр аата наада")?;
                    let ty = if matches!(self.peek().kind, TokenKind::Colon) {
                        self.advance();
                        Some(self.parse_type()?)
                    } else {
                        None
                    };
                    params.push(TypedParam { name, ty });
                    if matches!(self.peek().kind, TokenKind::Comma) {
                        self.advance();
                    } else {
                        break;
                    }
                }
            }
            self.consume(&TokenKind::RParen, "')' күүтүллэр")?;
        }
        let result = if matches!(self.peek().kind, TokenKind::Colon | TokenKind::Arrow) {
            self.advance();
            Some(self.parse_type()?)
        } else {
            None
        };
        let body = self.parse_block()?;
        Ok((params, result, body))
    }

    fn named_function(&mut self, name: String) -> Result<Stmt, String> {
        let (params, result, body) = self.parse_fn_params_and_body()?;
        if result.is_some() || params.iter().any(|p| p.ty.is_some()) {
            Ok(Stmt::TypedFn {
                name,
                params,
                result,
                body,
            })
        } else {
            Ok(Stmt::FnDecl {
                name,
                params: params.into_iter().map(|p| p.name).collect(),
                body,
            })
        }
    }

    fn parse_stmt(&mut self) -> Result<Stmt, String> {
        match &self.peek().kind {
            TokenKind::For => {
                self.advance();
                if matches!(&self.peek().kind, TokenKind::Ident(word) if word == "биирдии")
                    && matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Ident(_)))
                {
                    self.advance();
                }
                let name = self.consume_ident("после 'хас' нужно имя переменной")?;
                let value_name = if matches!(self.peek().kind, TokenKind::Comma) {
                    self.advance();
                    Some(self.consume_ident("после запятой нужно имя значения")?)
                } else {
                    None
                };
                self.consume(&TokenKind::Ihiger, "после имён в 'хас' нужно 'иһигэр'")?;
                let iterable = self.parse_expr()?;
                let body = self.parse_block()?;
                Ok(Stmt::For {
                    name,
                    value_name,
                    iterable,
                    body,
                })
            }
            TokenKind::Break => {
                self.advance();
                Ok(Stmt::Break)
            }
            TokenKind::Continue => {
                self.advance();
                Ok(Stmt::Continue)
            }
            TokenKind::LBrace => Ok(Stmt::Block(self.parse_block()?)),
            TokenKind::Killer => {
                let line = self.peek().span.line;
                self.advance();
                let tok = self.peek().clone();
                let path = match tok.kind {
                    TokenKind::Str(s) => {
                        self.advance();
                        s
                    }
                    TokenKind::Ident(s) => {
                        self.advance();
                        s
                    }
                    _ => {
                        return Err(format!(
                            "Синтаксис сыыһата ({}:{}): 'киллэр' кэнниттэн модуль аата наада",
                            tok.span.line, tok.span.col
                        ));
                    }
                };
                let alias = if self.peek().span.line == line
                    && matches!(self.peek().kind, TokenKind::Ident(_))
                {
                    Some(self.consume_ident("псевдоним наада")?)
                } else {
                    None
                };
                // Contextual suffix: keep ordinary identifiers named курдук valid elsewhere.
                if alias.is_some()
                    && self.peek().span.line == line
                    && matches!(&self.peek().kind, TokenKind::Ident(word) if word == "курдук")
                {
                    self.advance();
                }
                Ok(Stmt::Import { path, alias })
            }
            TokenKind::Kordoror => {
                self.advance();
                match self.peek().kind {
                    TokenKind::Uur | TokenKind::Immutable => {
                        let mutable = matches!(self.peek().kind, TokenKind::Uur);
                        self.advance();
                        let name = self.consume_ident("переменнай аата наада")?;
                        let annotation = if matches!(self.peek().kind, TokenKind::Colon) {
                            self.advance();
                            Some(self.parse_type()?)
                        } else {
                            None
                        };
                        self.consume(&TokenKind::Eq, "'=' күүтүллэр")?;
                        let value = self.parse_expr()?;
                        if let Some(ty) = annotation {
                            return Ok(Stmt::TypedLet {
                                mutable,
                                name,
                                ty,
                                value,
                            });
                        }
                        Ok(Stmt::Let {
                            name,
                            value,
                            mutable,
                        })
                    }
                    TokenKind::Ulete => {
                        self.advance();
                        let name = self.consume_ident("функция аата наада")?;
                        self.named_function(name)
                    }
                    _ => {
                        let t = self.peek();
                        Err(format!(
                            "Синтаксис сыыһата ({}:{}): 'баар' эбэтэр 'үлэ' күүтүллэр (көһүннэ {:?})",
                            t.span.line, t.span.col, t.kind
                        ))
                    }
                }
            }
            TokenKind::Suoh
                if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Ident(_))) =>
            {
                // v1.0: суох sig []  (пустой массив)
                self.advance();
                let name = self.consume_ident("переменнай аата наада")?;
                let value = self.parse_expr()?;
                Ok(Stmt::Let {
                    name,
                    value,
                    mutable: true,
                })
            }
            TokenKind::Billibet => {
                // v1.0: биллибэт x  (неизвестное значение)
                self.advance();
                let name = self.consume_ident("переменнай аата наада")?;
                Ok(Stmt::Let {
                    name,
                    value: Expr::Nil,
                    mutable: true,
                })
            }
            TokenKind::Uur | TokenKind::Immutable => {
                let mutable = matches!(self.peek().kind, TokenKind::Uur);
                self.advance();
                let name = self.consume_ident("переменнай аата наада")?;
                let annotation = if matches!(self.peek().kind, TokenKind::Colon) {
                    self.advance();
                    Some(self.parse_type()?)
                } else {
                    None
                };
                self.consume(&TokenKind::Eq, "'=' күүтүллэр")?;
                let value = self.parse_expr()?;
                if let Some(ty) = annotation {
                    return Ok(Stmt::TypedLet {
                        mutable,
                        name,
                        ty,
                        value,
                    });
                }
                Ok(Stmt::Let {
                    name,
                    value,
                    mutable,
                })
            }
            TokenKind::Arai | TokenKind::Oskotun | TokenKind::EnglishIf => {
                let english = matches!(self.advance().kind, TokenKind::EnglishIf);
                let cond = self.parse_expr()?;
                let cond = if english && matches!(self.peek().kind, TokenKind::LBrace) {
                    cond
                } else {
                    self.parse_condition_marker(
                        cond,
                        "'буоллаҕына' эбэтэр 'буолбатаҕына' күүтүллэр",
                    )?
                };
                let then_branch = self.parse_block_or_stmt()?;
                let else_branch = if matches!(self.peek().kind, TokenKind::Atynnyk) {
                    self.advance();
                    Some(self.parse_block_or_stmt()?)
                } else {
                    None
                };
                Ok(Stmt::If {
                    cond,
                    then_branch,
                    else_branch,
                })
            }
            TokenKind::Tal => self.parse_match(),
            TokenKind::Tuhary => {
                self.advance();
                let cond = self.parse_expr()?;
                let body = self.parse_block()?;
                Ok(Stmt::While { cond, body })
            }
            TokenKind::Ulete
                if !matches!(
                    self.peek_next().map(|t| &t.kind),
                    Some(TokenKind::LParen | TokenKind::LBrace)
                ) =>
            {
                self.advance();
                if matches!(self.peek().kind, TokenKind::Kordoror) {
                    self.advance();
                }
                let name = self.consume_ident("функция аата наада")?;
                self.named_function(name)
            }
            TokenKind::Tonnor => {
                self.advance();
                if matches!(
                    self.peek().kind,
                    TokenKind::RBrace | TokenKind::Semicolon | TokenKind::Eof
                ) {
                    Ok(Stmt::Return(None))
                } else {
                    Ok(Stmt::Return(Some(self.parse_expr()?)))
                }
            }
            TokenKind::Kylaas => {
                // кылаас Имя { ... }
                self.advance();
                let name = self.consume_ident("кылаас аата наада")?;
                let methods = self.parse_block()?;
                Ok(Stmt::ClassDecl { name, methods })
            }
            TokenKind::Ident(_)
                if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Kylaas)) =>
            {
                // SOV: Имя кылаас { ... }
                let name = self.consume_ident("кылаас аата наада")?;
                self.advance(); // кылаас
                let methods = self.parse_block()?;
                Ok(Stmt::ClassDecl { name, methods })
            }
            TokenKind::Ident(_)
                if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Ulete)) =>
            {
                // SOV объявление: имя үлэ { ... }
                let name = self.consume_ident("функция аата наада")?;
                self.advance(); // үлэ
                let body = self.parse_block()?;
                Ok(Stmt::FnDecl {
                    name,

                    params: Vec::new(),
                    body,
                })
            }
            TokenKind::Ident(_)
                if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Sagalaa)) =>
            {
                // SOV запуск: имя саҕалаа
                let name = self.consume_ident("функция аата наада")?;
                self.advance(); // саҕалаа
                Ok(Stmt::Expr(Expr::Call {
                    callee: Box::new(Expr::Var(name)),
                    args: Vec::new(),
                }))
            }
            TokenKind::Ident(_)
                if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Tenge)) =>
            {
                // Многопоточный запуск: имя тэҥҥэ саҕалаа
                let name = self.consume_ident("функция аата наада")?;
                self.advance(); // тэҥҥэ
                self.consume(&TokenKind::Sagalaa, "'саҕалаа' күүтүллэр")?;
                Ok(Stmt::Spawn {
                    callee: Expr::Var(name),
                    args: Vec::new(),
                })
            }
            TokenKind::Ident(_)
                if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Eq)) =>
            {
                let name = self.consume_ident("аат наада")?;
                let span = self.advance().span; // '='
                let value = self.parse_expr()?;
                Ok(Stmt::Assign { name, value }.at(span))
            }
            _ => {
                let expr = self.parse_expr()?;
                if matches!(self.peek().kind, TokenKind::Tuhary) {
                    // SOV-цикл: условие тухары { ... }
                    self.advance();
                    let body = self.parse_block()?;
                    return Ok(Stmt::While { cond: expr, body });
                }
                if matches!(self.peek().kind, TokenKind::Tenge) {
                    self.advance();
                    if let Expr::Call { callee, args } = expr.clone().into_unlocated() {
                        return Ok(Stmt::Spawn {
                            callee: *callee,
                            args,
                        });
                    }
                }
                let compound_op = match self.peek().kind {
                    TokenKind::PlusEq => Some(BinaryOp::Add),
                    TokenKind::MinusEq => Some(BinaryOp::Sub),
                    TokenKind::StarEq => Some(BinaryOp::Mul),
                    TokenKind::AtEq => Some(BinaryOp::MatMul),
                    TokenKind::SlashEq => Some(BinaryOp::Div),
                    TokenKind::PercentEq => Some(BinaryOp::Mod),
                    _ => None,
                };
                if let Some(op) = compound_op {
                    if !matches!(
                        expr.unlocated(),
                        Expr::Var(_) | Expr::Index { .. } | Expr::GetProp { .. }
                    ) {
                        let t = self.peek();
                        return Err(format!(
                            "Синтаксис сыыһата ({}:{}): слева от присваивания нужны переменная, индекс или поле",
                            t.span.line, t.span.col
                        ));
                    }
                    let span = self.advance().span;
                    let value = self.parse_expr()?;
                    return Ok(Stmt::CompoundAssign {
                        target: expr,
                        op,
                        value,
                    }
                    .at(span));
                }
                if matches!(self.peek().kind, TokenKind::Eq) {
                    let span = self.peek().span;
                    let expr = expr.into_unlocated();
                    if let Expr::Index { target, index } = expr {
                        self.advance();
                        let value = self.parse_expr()?;
                        return Ok(Stmt::IndexAssign {
                            target: *target,
                            index: *index,
                            value,
                        }
                        .at(span));
                    }
                    if let Expr::GetProp { target, name } = expr {
                        self.advance();
                        let value = self.parse_expr()?;
                        return Ok(Stmt::SetProp {
                            target: *target,
                            name,
                            value,
                        }
                        .at(span));
                    }
                    let t = self.peek();
                    return Err(format!(
                        "Синтаксис сыыһата ({}:{}): манна '=' туруоруллубат",
                        t.span.line, t.span.col
                    ));
                }
                Ok(Stmt::Expr(expr))
            }
        }
    }

    /// `тал значение { образец, образец => утверждение-или-блок ... атын => ... }`
    fn parse_match(&mut self) -> Result<Stmt, String> {
        self.advance(); // тал
        let subject = self.parse_expr()?;
        self.consume(&TokenKind::LBrace, "'{' күүтүллэр (тал суолта { ... })")?;
        let mut arms = Vec::new();
        let mut default = None;
        self.skip_semicolons();
        while !matches!(self.peek().kind, TokenKind::RBrace | TokenKind::Eof) {
            if matches!(self.peek().kind, TokenKind::Atynnyk) {
                self.advance();
                self.consume(&TokenKind::FatArrow, "'атын' кэнниттэн '=>' күүтүллэр")?;
                default = Some(self.parse_block_or_stmt()?);
            } else {
                let mut patterns = vec![self.parse_expr()?];
                while matches!(self.peek().kind, TokenKind::Comma) {
                    self.advance();
                    patterns.push(self.parse_expr()?);
                }
                self.consume(&TokenKind::FatArrow, "холобур кэнниттэн '=>' күүтүллэр")?;
                let body = self.parse_block_or_stmt()?;
                arms.push(MatchArm { patterns, body });
            }
            self.skip_semicolons();
        }
        self.consume(&TokenKind::RBrace, "'}' күүтүллэр (тал бүтүүтэ)")?;
        Ok(Stmt::Match {
            subject,
            arms,
            default,
        })
    }

    fn parse_expr(&mut self) -> Result<Expr, String> {
        self.parse_or()
    }

    fn parse_or(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_and()?;
        while matches!(self.peek().kind, TokenKind::Ebeter) {
            let span = self.advance().span;
            let right = self.parse_and()?;
            left = Expr::Binary {
                left: Box::new(left),
                op: BinaryOp::Or,
                right: Box::new(right),
            }
            .at(span);
        }
        Ok(left)
    }

    fn parse_and(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_equality()?;
        while matches!(self.peek().kind, TokenKind::Uonna) {
            let span = self.advance().span;
            let right = self.parse_equality()?;
            left = Expr::Binary {
                left: Box::new(left),
                op: BinaryOp::And,
                right: Box::new(right),
            }
            .at(span);
        }
        Ok(left)
    }

    fn parse_condition_marker(&mut self, cond: Expr, msg: &str) -> Result<Expr, String> {
        match self.peek().kind {
            TokenKind::Buollagyna => {
                self.advance();
                Ok(cond)
            }
            TokenKind::Buolbatagyna => {
                if self.pos > 0 && matches!(self.tokens[self.pos - 1].kind, TokenKind::Buolbatah) {
                    let t = self.peek();
                    return Err(format!(
                        "Синтаксис сыыһата ({}:{}): 'буолбатах буолбатаҕына' диэн хос мэлдьэһии сатаммат — 'буолбатаҕына' эбэтэр 'буоллаҕына' биирин туттуҥ",
                        t.span.line, t.span.col
                    ));
                }
                let span = self.advance().span;
                Ok(Expr::Unary {
                    op: UnaryOp::Not,
                    expr: Box::new(cond),
                }
                .at(span))
            }
            _ => {
                let t = self.peek();
                Err(format!(
                    "Синтаксис сыыһата ({}:{}): {} (көһүннэ {:?})",
                    t.span.line, t.span.col, msg, t.kind
                ))
            }
        }
    }

    fn parse_equality(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_comparison()?;
        loop {
            if matches!(self.peek().kind, TokenKind::Buolbatah)
                && self.peek().span.line == self.tokens[self.pos.saturating_sub(1)].span.line
            {
                if self.pos > 0 && matches!(self.tokens[self.pos - 1].kind, TokenKind::Buolbatah) {
                    let t = self.peek();
                    return Err(format!(
                        "Синтаксис сыыһата ({}:{}): 'буолбатах' хос суруллубат",
                        t.span.line, t.span.col
                    ));
                }
                let span = self.advance().span;
                left = Expr::Unary {
                    op: UnaryOp::Not,
                    expr: Box::new(left),
                }
                .at(span);
                continue;
            }

            // Spoken equality occupies precisely the same tier as symbol
            // equality. Operators after the word may still bind tighter
            // to its right operand: a b тэҥ < c means a == (b < c).
            let (op, span, right) = match self.peek().kind {
                TokenKind::EqEq | TokenKind::SovEq => {
                    let span = self.advance().span;
                    (BinaryOp::Eq, span, self.parse_comparison()?)
                }
                TokenKind::BangEq => {
                    let span = self.advance().span;
                    (BinaryOp::Neq, span, self.parse_comparison()?)
                }
                _ => match self.sov_marker() {
                    Some(i) if matches!(self.tokens[i].kind, TokenKind::SovEq) => {
                        let Some((right, span)) = self.sov_rhs(i) else {
                            break;
                        };
                        (BinaryOp::Eq, span, self.comparison_tail(right)?)
                    }
                    _ => break,
                },
            };
            left = Expr::Binary {
                left: Box::new(left),
                op,
                right: Box::new(right),
            }
            .at(span);
        }
        Ok(left)
    }

    fn parse_comparison(&mut self) -> Result<Expr, String> {
        let left = self.parse_range()?;
        self.comparison_tail(left)
    }

    fn comparison_tail(&mut self, mut left: Expr) -> Result<Expr, String> {
        loop {
            let infix = match self.peek().kind {
                TokenKind::Lt | TokenKind::SovLt => Some(BinaryOp::Lt),
                TokenKind::LtEq => Some(BinaryOp::LtEq),
                TokenKind::Gt | TokenKind::SovGt => Some(BinaryOp::Gt),
                TokenKind::GtEq => Some(BinaryOp::GtEq),
                TokenKind::Ihiger => Some(BinaryOp::In),
                _ => None,
            };
            let (op, span, right) = if let Some(op) = infix {
                let span = self.advance().span;
                (op, span, self.parse_range()?)
            } else if let Some(i) = self.sov_marker() {
                let op = match self.tokens[i].kind {
                    TokenKind::SovLt => BinaryOp::Lt,
                    TokenKind::SovGt => BinaryOp::Gt,
                    _ => break,
                };
                let Some((right, span)) = self.sov_rhs(i) else {
                    break;
                };
                (op, span, right)
            } else {
                break;
            };
            left = Expr::Binary {
                left: Box::new(left),
                op,
                right: Box::new(right),
            }
            .at(span);
        }
        Ok(left)
    }

    // Only actual Sakha words can mark a postponed operator. '='/'<' and
    // aliased property names must not change arithmetic or postfix parsing.
    fn sov_marker(&self) -> Option<usize> {
        if self.peek().span.line != self.tokens[self.pos.saturating_sub(1)].span.line
            || !matches!(
                self.peek().kind,
                TokenKind::Int(_)
                    | TokenKind::Float(_)
                    | TokenKind::Ident(_)
                    | TokenKind::LParen
                    | TokenKind::Minus
            )
        {
            return None;
        }
        self.next_sov[self.pos].filter(|&i| self.sov_stop.is_none_or(|stop| i < stop))
    }

    // Confirm that the tokens before the marker form exactly one operand.
    // In particular, f (x) 3 кыра still means f(x) < 3, not f < (x) 3.
    fn sov_rhs(&mut self, marker: usize) -> Option<(Expr, Span)> {
        let start = self.pos;
        let outer = self.sov_stop.replace(marker);
        let right = self.parse_range();
        if self.pos + 1 == marker && matches!(self.peek().kind, TokenKind::FromCase) {
            self.advance();
        }
        self.sov_stop = outer;
        if self.pos == marker {
            if let Ok(right) = right {
                let span = self.advance().span;
                return Some((right, span));
            }
        }
        self.pos = start;
        None
    }

    fn is_sov_rhs_here(&mut self) -> bool {
        let start = self.pos;
        let parenthesized = matches!(self.peek().kind, TokenKind::LParen);
        let found = self.sov_marker().is_some_and(|i| {
            // Preserve established spaced calls followed by a word used as
            // an infix operator: f (x) кыра y. An explicit case suffix
            // selects the postfix spelling even if something follows it.
            if parenthesized
                && !matches!(self.tokens[i - 1].kind, TokenKind::FromCase)
                && self.tokens.get(i + 1).is_some_and(|tok| {
                    tok.span.line == self.tokens[i].span.line
                        && matches!(
                            tok.kind,
                            TokenKind::Int(_)
                                | TokenKind::Float(_)
                                | TokenKind::Ident(_)
                                | TokenKind::Str(_)
                                | TokenKind::LParen
                                | TokenKind::LBracket
                                | TokenKind::Minus
                                | TokenKind::Bang
                                | TokenKind::Kyrdyk
                                | TokenKind::Symyia
                                | TokenKind::Suoh
                        )
                })
            {
                return false;
            }
            self.sov_rhs(i).is_some()
        });
        self.pos = start;
        found
    }

    fn has_dyly_ahead(&self) -> bool {
        let line = self.peek().span.line;
        let mut depth = 0usize;
        for tok in self.tokens.get(self.pos + 1..).unwrap_or(&[]) {
            if tok.span.line != line {
                return false;
            }
            match tok.kind {
                TokenKind::LParen | TokenKind::LBracket | TokenKind::LBrace => depth += 1,
                TokenKind::RParen | TokenKind::RBracket | TokenKind::RBrace => {
                    if depth == 0 {
                        return false;
                    }
                    depth -= 1;
                }
                TokenKind::Dyly if depth == 0 => return true,
                TokenKind::Lt
                | TokenKind::LtEq
                | TokenKind::Gt
                | TokenKind::GtEq
                | TokenKind::EqEq
                | TokenKind::BangEq
                | TokenKind::SovEq
                | TokenKind::SovLt
                | TokenKind::SovGt
                | TokenKind::Uonna
                | TokenKind::Ebeter
                | TokenKind::Buollagyna
                | TokenKind::Buolbatagyna
                | TokenKind::Atynnyk
                | TokenKind::Tuhary
                | TokenKind::Comma
                | TokenKind::Semicolon
                | TokenKind::FatArrow
                | TokenKind::Eof
                    if depth == 0 =>
                {
                    return false;
                }
                _ => {}
            }
        }
        false
    }

    fn parse_range(&mut self) -> Result<Expr, String> {
        let left = self.parse_term()?;
        if matches!(self.peek().kind, TokenKind::DotDot | TokenKind::DotDotEq) {
            let inclusive = matches!(self.peek().kind, TokenKind::DotDotEq);
            let span = self.advance().span;
            let end = self.parse_term()?;
            return Ok(Expr::Range {
                start: Box::new(left),
                end: Box::new(end),
                inclusive,
            }
            .at(span));
        }
        if matches!(self.peek().kind, TokenKind::Ten)
            || (matches!(self.peek().kind, TokenKind::FromCase) && self.has_dyly_ahead())
        {
            let span = self.advance().span;
            let end = self.parse_term()?;
            self.consume(&TokenKind::Dyly, "'дылы' күүтүллэр")?;
            return Ok(Expr::Range {
                inclusive: true,
                start: Box::new(left),
                end: Box::new(end),
            }
            .at(span));
        }
        Ok(left)
    }

    /// `z -12.0 кыра`: минус с пробелом слева и вплотную к числу справа — знак числа
    /// во второй части SOV-сравнения, а не вычитание.
    fn is_sov_negative(&mut self) -> bool {
        let t = self.peek();
        t.spaced
            && self
                .peek_next()
                .is_some_and(|n| !n.spaced && n.span.line == t.span.line)
            && self.is_sov_rhs_here()
    }

    fn parse_term(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_factor()?;
        loop {
            if matches!(self.peek().kind, TokenKind::Minus) && self.is_sov_negative() {
                break;
            }
            let op = match self.peek().kind {
                TokenKind::Plus => BinaryOp::Add,
                TokenKind::Minus => BinaryOp::Sub,
                _ => break,
            };
            let span = self.advance().span;
            let right = self.parse_factor()?;
            left = Expr::Binary {
                left: Box::new(left),
                op,
                right: Box::new(right),
            }
            .at(span);
        }
        Ok(left)
    }

    fn parse_factor(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_unary()?;
        loop {
            let op = match self.peek().kind {
                TokenKind::Star => BinaryOp::Mul,
                TokenKind::At => BinaryOp::MatMul,
                TokenKind::Slash => BinaryOp::Div,
                TokenKind::Percent => BinaryOp::Mod,
                _ => break,
            };
            let span = self.advance().span;
            let right = self.parse_unary()?;
            left = Expr::Binary {
                left: Box::new(left),
                op,
                right: Box::new(right),
            }
            .at(span);
        }
        Ok(left)
    }

    fn parse_unary(&mut self) -> Result<Expr, String> {
        match self.peek().kind {
            TokenKind::Minus => {
                let span = self.advance().span;
                let expr = self.parse_unary()?;
                Ok(Expr::Unary {
                    op: UnaryOp::Neg,
                    expr: Box::new(expr),
                }
                .at(span))
            }
            TokenKind::Bang | TokenKind::Buolbatah => {
                let span = self.advance().span;
                let expr = self.parse_unary()?;
                Ok(Expr::Unary {
                    op: UnaryOp::Not,
                    expr: Box::new(expr),
                }
                .at(span))
            }
            _ => self.parse_postfix(),
        }
    }

    fn parse_postfix(&mut self) -> Result<Expr, String> {
        let mut expr = self.parse_primary()?;
        loop {
            let prev_line = self.tokens[self.pos.saturating_sub(1)].span.line;
            if matches!(self.peek().kind, TokenKind::LParen)
                && self.peek().span.line == prev_line
                && !(self.peek().spaced && self.is_sov_rhs_here())
            {
                let span = self.advance().span;
                let mut args = Vec::new();
                if !matches!(self.peek().kind, TokenKind::RParen) {
                    loop {
                        args.push(self.parse_expr()?);
                        if matches!(self.peek().kind, TokenKind::Comma) {
                            self.advance();
                        } else {
                            break;
                        }
                    }
                }
                self.consume(&TokenKind::RParen, "')' күүтүллэр")?;
                expr = Expr::Call {
                    callee: Box::new(expr),
                    args,
                }
                .at(span);
            } else if matches!(self.peek().kind, TokenKind::LBracket)
                && self.peek().span.line == prev_line
            {
                let span = self.advance().span;
                let index = self.parse_expr()?;
                self.consume(&TokenKind::RBracket, "']' күүтүллэр")?;
                expr = Expr::Index {
                    target: Box::new(expr),
                    index: Box::new(index),
                }
                .at(span);
            } else if matches!(self.peek().kind, TokenKind::Dot)
                && self.peek().span.line == prev_line
            {
                let span = self.advance().span;
                let name = self.consume_ident("'.' кэнниттэн аат наада")?;
                expr = Expr::GetProp {
                    target: Box::new(expr),
                    name,
                }
                .at(span);
            } else if matches!(self.peek().kind, TokenKind::Duo)
                && self.peek().span.line == prev_line
            {
                // x дуо — спросить/вычислить ленивое обещание (-ыа)
                let span = self.advance().span;
                expr = Expr::Force(Box::new(expr)).at(span);
            } else {
                break;
            }
        }
        Ok(expr)
    }

    fn parse_primary(&mut self) -> Result<Expr, String> {
        let span = self.peek().span;
        self.parse_primary_inner().map(|expr| expr.at(span))
    }

    fn parse_primary_inner(&mut self) -> Result<Expr, String> {
        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::Arai | TokenKind::Oskotun | TokenKind::EnglishIf => {
                self.advance();
                let cond = self.parse_expr()?;
                let cond = self.parse_condition_marker(
                    cond,
                    "после условия нужно 'буоллаҕына' или 'буолбатаҕына'",
                )?;
                let then_value = self.parse_expr()?;
                self.consume(
                    &TokenKind::Atynnyk,
                    "условное выражение требует 'атыннык' и значение",
                )?;
                let else_value = self.parse_expr()?;
                Ok(Expr::If {
                    cond: Box::new(cond),
                    then_value: Box::new(then_value),
                    else_value: Box::new(else_value),
                })
            }
            TokenKind::Int(v) => {
                self.advance();
                Ok(Expr::Int(v))
            }
            TokenKind::Float(v) => {
                self.advance();
                Ok(Expr::Float(v))
            }
            TokenKind::FormatStr(parts) => {
                self.advance();
                let mut parsed = Vec::new();
                for part in parts {
                    parsed.push(match part {
                        FormatTokenPart::Literal(text) => FormatPart::Literal(text),
                        FormatTokenPart::Expression(tokens) => {
                            let mut parser = Self::new(tokens);
                            let expression = parser.parse_expr()?;
                            if !parser.is_eof() {
                                let at = parser.peek().span;
                                return Err(format!(
                                    "Синтаксис сыыһата ({}:{}): вставка требует одно выражение",
                                    at.line, at.col
                                ));
                            }
                            FormatPart::Expression(Box::new(expression))
                        }
                    });
                }
                Ok(Expr::FormatString(parsed))
            }
            TokenKind::Str(s) => {
                self.advance();
                Ok(Expr::Str(s))
            }
            TokenKind::Kyrdyk => {
                self.advance();
                Ok(Expr::Bool(true))
            }
            TokenKind::Symyia => {
                self.advance();
                Ok(Expr::Bool(false))
            }
            TokenKind::Suoh => {
                self.advance();
                Ok(Expr::Nil)
            }
            TokenKind::Ident(name) => {
                let next = self.peek_next().map(|t| &t.kind);
                if ((Type::vector_name(&name).is_some() || name == "матрица2")
                    && next == Some(&TokenKind::Lt))
                    || (Type::scalar_name(&name).is_some() && next == Some(&TokenKind::LParen))
                {
                    return Ok(Expr::Type(self.parse_type()?));
                }
                self.advance();
                Ok(Expr::Var(name))
            }
            TokenKind::Ulete => {
                // Анонимная функция: үлэ(x) { ... } или үлэ { ... }
                self.advance();
                let (params, result, body) = self.parse_fn_params_and_body()?;
                if result.is_some() || params.iter().any(|p| p.ty.is_some()) {
                    return Err(format!(
                        "Синтаксис сыыһата ({}:{}): типизированные анонимные функции пока не поддерживаются",
                        tok.span.line, tok.span.col
                    ));
                }
                Ok(Expr::Fn {
                    params: params.into_iter().map(|p| p.name).collect(),
                    body,
                })
            }
            TokenKind::LParen => {
                self.advance();
                let mut args = Vec::new();
                if !matches!(self.peek().kind, TokenKind::RParen) {
                    loop {
                        args.push(self.parse_expr()?);
                        if matches!(self.peek().kind, TokenKind::Comma) {
                            self.advance();
                        } else {
                            break;
                        }
                    }
                }
                self.consume(&TokenKind::RParen, "')' күүтүллэр")?;
                // Постфиксный вызов: (арг)функция, (арг)функция-бит, (арг)функция-ыа
                let span = self.peek().span;
                match self.peek().kind.clone() {
                    TokenKind::Ident(callee_name) => {
                        self.advance();
                        Ok(Expr::Call {
                            callee: Box::new(Expr::Var(callee_name).at(span)),
                            args,
                        }
                        .at(span))
                    }
                    TokenKind::Word { root, tense, .. } => {
                        self.advance();
                        match tense {
                            Tense::Intent => Ok(Expr::LazyCall {
                                callee: Box::new(Expr::Var(root).at(span)),
                                args,
                            }
                            .at(span)),
                            Tense::Completed | Tense::Bare => Ok(Expr::Call {
                                callee: Box::new(Expr::Var(root).at(span)),
                                args,
                            }
                            .at(span)),
                        }
                    }
                    _ if args.len() == 1 => Ok(args.into_iter().next().unwrap()),
                    _ => Err(format!(
                        "Синтаксис сыыһата ({}:{}): '(...)' кэнниттэн функция аата наада",
                        tok.span.line, tok.span.col
                    )),
                }
            }
            TokenKind::LBrace => {
                self.advance();
                let mut entries = Vec::new();
                if !matches!(self.peek().kind, TokenKind::RBrace) {
                    loop {
                        let key = self.parse_expr()?;
                        self.consume(&TokenKind::Colon, "в словаре после ключа нужно ':'")?;
                        let value = self.parse_expr()?;
                        entries.push((key, value));
                        if !matches!(self.peek().kind, TokenKind::Comma) {
                            break;
                        }
                        self.advance();
                        if matches!(self.peek().kind, TokenKind::RBrace) {
                            break;
                        }
                    }
                }
                self.consume(&TokenKind::RBrace, "ожидалась '}' после словаря")?;
                Ok(Expr::Dict(entries))
            }
            TokenKind::LBracket => {
                self.advance();
                let mut items = Vec::new();
                if !matches!(self.peek().kind, TokenKind::RBracket) {
                    loop {
                        items.push(self.parse_expr()?);
                        if matches!(self.peek().kind, TokenKind::Comma) {
                            self.advance();
                        } else {
                            break;
                        }
                    }
                }
                self.consume(&TokenKind::RBracket, "']' күүтүллэр")?;
                Ok(Expr::Array(items))
            }
            _ => Err(format!(
                "Синтаксис сыыһата ({}:{}): күүтүллүбэтэх токен {:?}",
                tok.span.line, tok.span.col, tok.kind
            )),
        }
    }
}
