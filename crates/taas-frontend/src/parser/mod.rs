use crate::ast::{BinaryOp, Expr, MatchArm, Stmt, UnaryOp, Visibility};
use crate::lexer::morph::Tense;
use crate::lexer::token::{Token, TokenKind};

pub struct Parser {
    tokens: Vec<Token>,
    pos: usize,
}

impl Parser {
    pub fn new(tokens: Vec<Token>) -> Self {
        Self { tokens, pos: 0 }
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
        stmts.push(Stmt::Line(self.peek().span.line));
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

    fn parse_stmt(&mut self) -> Result<Stmt, String> {
        match &self.peek().kind {
            TokenKind::Suoh if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Ident(_))) => {
                // v1.0: суох sig []  (пустой массив)
                self.advance();
                let name = self.consume_ident("переменнай аата наада")?;
                let value = self.parse_expr()?;
                Ok(Stmt::Let { name, value })
            }
            TokenKind::Billibet => {
                // v1.0: биллибэт x  (неизвестное значение)
                self.advance();
                let name = self.consume_ident("переменнай аата наада")?;
                Ok(Stmt::Let {
                    name,
                    value: Expr::Nil,
                })
            }
            TokenKind::Komullubeteh => {
                // v1.0: көмүллүбэтэх суох буоллун
                self.advance();
                self.consume(&TokenKind::Suoh, "'суох' күүтүллэр")?;
                self.consume(&TokenKind::Buollun, "'буоллун' күүтүллэр")?;
                Ok(Stmt::Bury)
            }
            TokenKind::Uur => {
                self.advance();
                let name = self.consume_ident("переменнай аата наада")?;
                self.consume(&TokenKind::Eq, "'=' күүтүллэр")?;
                let value = self.parse_expr()?;
                Ok(Stmt::Let { name, value })
            }
            TokenKind::Arai => {
                self.advance();
                let cond = self.parse_expr()?;
                self.consume(&TokenKind::Buollagyna, "'буоллаҕына' күүтүллэр")?;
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
            TokenKind::Oskotun => {
                self.advance();
                let cond = self.parse_expr()?;
                if matches!(self.peek().kind, TokenKind::Buollagyna) {
                    self.advance();
                }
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
            TokenKind::Ulete => {
                self.advance();
                let visibility = match self.peek().kind {
                    TokenKind::Kordoror => {
                        self.advance();
                        Visibility::Visible
                    }
                    TokenKind::Harys => {
                        self.advance();
                        Visibility::Protected
                    }
                    TokenKind::Aattammat => {
                        self.advance();
                        Visibility::Taboo
                    }
                    _ => Visibility::Visible,
                };
                let name = self.consume_ident("функция аата наада")?;
                let mut params = Vec::new();
                if matches!(self.peek().kind, TokenKind::LParen) {
                    self.advance();
                    if !matches!(self.peek().kind, TokenKind::RParen) {
                        loop {
                            params.push(self.consume_ident("параметр аата наада")?);
                            if matches!(self.peek().kind, TokenKind::Comma) {
                                self.advance();
                            } else {
                                break;
                            }
                        }
                    }
                    self.consume(&TokenKind::RParen, "')' күүтүллэр")?;
                }
                let body = self.parse_block()?;
                Ok(Stmt::FnDecl {
                    name,
                    visibility,
                    params,
                    body,
                })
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
            TokenKind::Ident(_) if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Kylaas)) => {
                // SOV: Имя кылаас { ... }
                let name = self.consume_ident("кылаас аата наада")?;
                self.advance(); // кылаас
                let methods = self.parse_block()?;
                Ok(Stmt::ClassDecl { name, methods })
            }
            TokenKind::Ident(_) if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Ulete)) => {
                // SOV объявление: имя үлэ { ... }
                let name = self.consume_ident("функция аата наада")?;
                self.advance(); // үлэ
                let body = self.parse_block()?;
                Ok(Stmt::FnDecl {
                    name,
                    visibility: Visibility::Visible,
                    params: Vec::new(),
                    body,
                })
            }
            TokenKind::Ident(_) if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Sagalaa)) => {
                // SOV запуск: имя саҕалаа
                let name = self.consume_ident("функция аата наада")?;
                self.advance(); // саҕалаа
                Ok(Stmt::Expr(Expr::Call {
                    callee: Box::new(Expr::Var(name)),
                    args: Vec::new(),
                }))
            }
            TokenKind::Ident(_) if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Tenge)) => {
                // Многопоточный запуск: имя тэҥҥэ саҕалаа
                let name = self.consume_ident("функция аата наада")?;
                self.advance(); // тэҥҥэ
                self.consume(&TokenKind::Sagalaa, "'саҕалаа' күүтүллэр")?;
                Ok(Stmt::Spawn {
                    callee: Expr::Var(name),
                    args: Vec::new(),
                })
            }
            TokenKind::Ident(_) if matches!(self.peek_next().map(|t| &t.kind), Some(TokenKind::Eq)) => {
                let name = self.consume_ident("аат наада")?;
                self.advance(); // '='
                let value = self.parse_expr()?;
                Ok(Stmt::Assign { name, value })
            }
            _ => {
                let expr = self.parse_expr()?;
                if matches!(self.peek().kind, TokenKind::Tuhary) {
                    // SOV-цикл: k < k_end тухары { ... }
                    self.advance();
                    let body = self.parse_block()?;
                    return Ok(Stmt::While { cond: expr, body });
                }
                if matches!(self.peek().kind, TokenKind::Tuhary) {
                    // SOV-цикл: условие тухары { ... }
                    self.advance();
                    let body = self.parse_block()?;
                    return Ok(Stmt::While { cond: expr, body });
                }
                if matches!(self.peek().kind, TokenKind::Tenge) {
                    self.advance();
                    if let Expr::Call { callee, args } = expr {
                        return Ok(Stmt::Spawn {
                            callee: *callee,
                            args,
                        });
                    }
                }
                if matches!(self.peek().kind, TokenKind::Eq) {
                    if let Expr::Index { target, index } = expr {
                        self.advance();
                        let value = self.parse_expr()?;
                        return Ok(Stmt::IndexAssign {
                            target: *target,
                            index: *index,
                            value,
                        });
                    }
                    if let Expr::GetProp { target, name } = expr {
                        self.advance();
                        let value = self.parse_expr()?;
                        return Ok(Stmt::SetProp {
                            target: *target,
                            name,
                            value,
                        });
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
        self.consume(&TokenKind::LBrace, "'{' күүтүллэр (тал значение { ... })")?;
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
                self.consume(&TokenKind::FatArrow, "образец кэнниттэн '=>' күүтүллэр")?;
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
            self.advance();
            let right = self.parse_and()?;
            left = Expr::Binary {
                left: Box::new(left),
                op: BinaryOp::Or,
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_and(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_equality()?;
        while matches!(self.peek().kind, TokenKind::Uonna) {
            self.advance();
            let right = self.parse_equality()?;
            left = Expr::Binary {
                left: Box::new(left),
                op: BinaryOp::And,
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_equality(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_comparison()?;
        loop {
            let op = match self.peek().kind {
                TokenKind::EqEq => BinaryOp::Eq,
                TokenKind::BangEq => BinaryOp::Neq,
                _ => break,
            };
            self.advance();
            let right = self.parse_comparison()?;
            left = Expr::Binary {
                left: Box::new(left),
                op,
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_comparison(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_range()?;
        loop {
            let op = match self.peek().kind {
                TokenKind::Lt => BinaryOp::Lt,
                TokenKind::LtEq => BinaryOp::LtEq,
                TokenKind::Gt => BinaryOp::Gt,
                TokenKind::GtEq => BinaryOp::GtEq,
                TokenKind::Ihiger => BinaryOp::In,
                _ => {
                    // SOV-сравнение: z 12.0 [-тэҥ/-тэн] улахан|кыра|тэҥ
                    if matches!(
                        self.peek().kind,
                        TokenKind::Int(_)
                            | TokenKind::Float(_)
                            | TokenKind::Ident(_)
                            | TokenKind::LParen
                            | TokenKind::Minus
                    ) && self.has_sov_cmp_ahead()
                    {
                        let right = self.parse_range()?;
                        if matches!(self.peek().kind, TokenKind::FromCase) {
                            self.advance();
                        }
                        let sov_op = match self.peek().kind {
                            TokenKind::Gt => BinaryOp::Gt,
                            TokenKind::Lt => BinaryOp::Lt,
                            TokenKind::EqEq => BinaryOp::Eq,
                            _ => {
                                let t = self.peek();
                                return Err(format!(
                                    "Синтаксис сыыһата ({}:{}): 'улахан', 'кыра' эбэтэр 'тэҥ' күүтүллэр",
                                    t.span.line, t.span.col
                                ));
                            }
                        };
                        self.advance();
                        left = Expr::Binary {
                            left: Box::new(left),
                            op: sov_op,
                            right: Box::new(right),
                        };
                        continue;
                    }
                    break;
                }
            };
            self.advance();
            let right = self.parse_range()?;
            left = Expr::Binary {
                left: Box::new(left),
                op,
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn has_sov_cmp_ahead(&self) -> bool {
        // Вторая часть сравнения должна стоять на той же строке, что и первая
        let line = self.tokens[self.pos.saturating_sub(1)].span.line;
        for tok in self.tokens[self.pos..].iter().take(6) {
            if tok.span.line != line {
                return false;
            }
            if matches!(
                tok.kind,
                TokenKind::FromCase | TokenKind::Gt | TokenKind::Lt | TokenKind::EqEq
            ) {
                return true;
            }
        }
        false
    }

    fn parse_range(&mut self) -> Result<Expr, String> {
        let left = self.parse_term()?;
        if matches!(self.peek().kind, TokenKind::Ten) {
            self.advance();
            let end = self.parse_term()?;
            self.consume(&TokenKind::Dyly, "'дылы' күүтүллэр")?;
            return Ok(Expr::Range {
                start: Box::new(left),
                end: Box::new(end),
            });
        }
        Ok(left)
    }

    /// `z -12.0 кыра`: минус с пробелом слева и вплотную к числу справа — знак числа
    /// во второй части SOV-сравнения, а не вычитание.
    fn is_sov_negative(&self) -> bool {
        let t = self.peek();
        t.spaced
            && self
                .peek_next()
                .is_some_and(|n| !n.spaced && n.span.line == t.span.line)
            && self.has_sov_cmp_ahead()
    }

    fn parse_term(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_factor()?;
        loop {
            let op = match self.peek().kind {
                TokenKind::Minus if self.is_sov_negative() => break,
                TokenKind::Plus => BinaryOp::Add,
                TokenKind::Minus => BinaryOp::Sub,
                _ => break,
            };
            self.advance();
            let right = self.parse_factor()?;
            left = Expr::Binary {
                left: Box::new(left),
                op,
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_factor(&mut self) -> Result<Expr, String> {
        let mut left = self.parse_unary()?;
        loop {
            let op = match self.peek().kind {
                TokenKind::Star => BinaryOp::Mul,
                TokenKind::Slash => BinaryOp::Div,
                TokenKind::Percent => BinaryOp::Mod,
                _ => break,
            };
            self.advance();
            let right = self.parse_unary()?;
            left = Expr::Binary {
                left: Box::new(left),
                op,
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_unary(&mut self) -> Result<Expr, String> {
        match self.peek().kind {
            TokenKind::Minus => {
                self.advance();
                let expr = self.parse_unary()?;
                Ok(Expr::Unary {
                    op: UnaryOp::Neg,
                    expr: Box::new(expr),
                })
            }
            TokenKind::Buolbatah => {
                self.advance();
                let expr = self.parse_unary()?;
                Ok(Expr::Unary {
                    op: UnaryOp::Not,
                    expr: Box::new(expr),
                })
            }
            _ => self.parse_postfix(),
        }
    }

    fn parse_postfix(&mut self) -> Result<Expr, String> {
        let mut expr = self.parse_primary()?;
        loop {
            let prev_line = self.tokens[self.pos.saturating_sub(1)].span.line;
            if matches!(self.peek().kind, TokenKind::LParen) && self.peek().span.line == prev_line {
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
                expr = Expr::Call {
                    callee: Box::new(expr),
                    args,
                };
            } else if matches!(self.peek().kind, TokenKind::LBracket)
                && self.peek().span.line == prev_line
            {
                self.advance();
                let index = self.parse_expr()?;
                self.consume(&TokenKind::RBracket, "']' күүтүллэр")?;
                expr = Expr::Index {
                    target: Box::new(expr),
                    index: Box::new(index),
                };
            } else if matches!(self.peek().kind, TokenKind::Dot)
                && self.peek().span.line == prev_line
            {
                self.advance();
                let name = self.consume_ident("точка кэнниттэн аат наада")?;
                expr = Expr::GetProp {
                    target: Box::new(expr),
                    name,
                };
            } else if matches!(self.peek().kind, TokenKind::Duo)
                && self.peek().span.line == prev_line
            {
                // x дуо — спросить/вычислить ленивое обещание (-ыа)
                self.advance();
                expr = Expr::Force(Box::new(expr));
            } else {
                break;
            }
        }
        Ok(expr)
    }

    fn parse_primary(&mut self) -> Result<Expr, String> {
        let tok = self.peek().clone();
        match tok.kind {
            TokenKind::Int(v) => {
                self.advance();
                Ok(Expr::Int(v))
            }
            TokenKind::Float(v) => {
                self.advance();
                Ok(Expr::Float(v))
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
                self.advance();
                Ok(Expr::Var(name))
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
                match self.peek().kind.clone() {
                    TokenKind::Ident(callee_name) => {
                        self.advance();
                        Ok(Expr::Call {
                            callee: Box::new(Expr::Var(callee_name)),
                            args,
                        })
                    }
                    TokenKind::Word { root, tense, .. } => {
                        self.advance();
                        match tense {
                            Tense::Intent => Ok(Expr::LazyCall {
                                callee: Box::new(Expr::Var(root)),
                                args,
                            }),
                            Tense::Completed | Tense::Bare => Ok(Expr::Call {
                                callee: Box::new(Expr::Var(root)),
                                args,
                            }),
                        }
                    }
                    _ if args.len() == 1 => Ok(args.into_iter().next().unwrap()),
                    _ => Err(format!(
                        "Синтаксис сыыһата ({}:{}): '(...)' кэнниттэн функция аата наада",
                        tok.span.line, tok.span.col
                    )),
                }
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
