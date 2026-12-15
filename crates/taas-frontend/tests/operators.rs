use taas_frontend::{
    ast::{Expr, Stmt},
    lexer::{token::TokenKind, Lexer},
    parse_source,
};

fn shape(expr: &Expr) -> String {
    match expr.unlocated() {
        Expr::Int(n) => n.to_string(),
        Expr::Bool(val) => val.to_string(),
        Expr::Nil => "nil".into(),
        Expr::Var(name) => name.clone(),
        Expr::Binary { left, op, right } => format!("{op:?}({}, {})", shape(left), shape(right)),
        Expr::Unary { op, expr } => format!("{op:?}({})", shape(expr)),
        Expr::Call { callee, args } => format!(
            "call({}, [{}])",
            shape(callee),
            args.iter().map(shape).collect::<Vec<_>>().join(", ")
        ),
        Expr::GetProp { target, name } => format!("{}.{}", shape(target), name),
        Expr::Index { target, index } => format!("{}[{}]", shape(target), shape(index)),
        other => panic!("missing AST case: {other:?}"),
    }
}

fn expression(source: &str) -> String {
    let source = format!("суруй({source})");
    let ast = parse_source(&source).unwrap_or_else(|e| panic!("{source}: {e}"));
    let [Stmt::Position(_), Stmt::Expr(expr)] = ast.as_slice() else {
        panic!("unexpected tree: {ast:?}");
    };
    let Expr::Call { args, .. } = expr.unlocated() else {
        panic!("expected output call: {expr:?}");
    };
    assert_eq!(args.len(), 1);
    shape(&args[0])
}

#[test]
fn written_and_symbolic_comparisons_have_the_same_tree() {
    for (a, b, expected) in [
        ("7 -2 < 6", "7 - 2 < 6", "Lt(Sub(7, 2), 6)"),
        ("7 -2 кыра", "7 < -2", "Lt(7, Neg(2))"),
        (
            "8 1+2+3+4 кыра",
            "8 < 1+2+3+4",
            "Lt(8, Add(Add(Add(1, 2), 3), 4))",
        ),
        ("2 (1 + 2)-тан кыра", "2 < (1 + 2)", "Lt(2, Add(1, 2))"),
        ("2 2 тэҥ < 3", "2 == 2 < 3", "Eq(2, Lt(2, 3))"),
        (
            "3 2+1 тэҥ && !сыыһа",
            "3 == 2+1 уонна буолбатах сыыһа",
            "And(Eq(3, Add(2, 1)), Not(false))",
        ),
        (
            "2 (f(1, 2).кыра[0] + 4)-төн кыра",
            "2 < f(1, 2).кыра[0] + 4",
            "Lt(2, Add(call(f, [1, 2]).кыра[0], 4))",
        ),
        (
            "2 f(3, 5).тэҥ[0]-тэн кыра",
            "2 < f(3, 5).тэҥ[0]",
            "Lt(2, call(f, [3, 5]).тэҥ[0])",
        ),
        ("f (1) 3 кыра", "f(1) < 3", "Lt(call(f, [1]), 3)"),
        ("f (1) кыра 3", "f(1) < 3", "Lt(call(f, [1]), 3)"),
        ("3 улахан 2", "3 > 2", "Gt(3, 2)"),
        ("сөп тэҥ кырдьык", "сөп == кырдьык", "Eq(true, true)"),
        ("2 3-тон улахан", "2 > 3", "Gt(2, 3)"),
    ] {
        assert_eq!(expression(a), expected, "{a}");
        assert_eq!(expression(b), expected, "{b}");
    }
    let long = (0..256).map(|_| "1").collect::<Vec<_>>().join("+");
    let spoken = format!("2 ({long})-тан кыра");
    assert_eq!(expression(&spoken), expression(&format!("2 < ({long})")));
}

#[test]
fn words_and_case_markers_do_not_capture_properties_arguments_or_next_lines() {
    let kinds: Vec<_> = Lexer::new("кыра кырача x.кыра < тэҥ x.тэҥ == һуох 3-тэн 3-тэнкэ")
        .tokenize()
        .unwrap()
        .into_iter()
        .map(|t| t.kind)
        .collect();
    use TokenKind::*;
    assert_eq!(
        kinds,
        [
            SovLt,
            Ident("кырача".into()),
            Ident("x".into()),
            Dot,
            Ident("кыра".into()),
            Lt,
            SovEq,
            Ident("x".into()),
            Dot,
            Ident("тэҥ".into()),
            EqEq,
            Suoh,
            Int(3),
            FromCase,
            Int(3),
            Minus,
            Ident("тэнкэ".into()),
            Eof
        ]
    );
    assert_eq!(expression("f(1, 2 3-тэн кыра)"), "call(f, [1, Lt(2, 3)])");
    assert_eq!(
        expression("f(2 (1+2)-тан кыра, 3)"),
        "call(f, [Lt(2, Add(1, 2)), 3])"
    );
    assert_eq!(
        expression("f(7 -2 < 6, 2 3-тэн кыра)"),
        "call(f, [Lt(Sub(7, 2), 6), Lt(2, 3)])"
    );
    assert!(parse_source("суруй(2\n3 кыра)").is_err());
    assert!(parse_source("суруй(f(2, 3)-тэн)").is_err());
    assert!(parse_source("суруй(2 3-тэн <)").is_err());
}

#[test]
fn negation_precedence_is_explicit_in_the_ast() {
    for (source, expected) in [
        ("!!сөп", "Not(Not(true))"),
        ("буолбатах буолбатах сыыһа", "Not(Not(false))"),
        ("!суох", "Not(nil)"),
        ("!x == y", "Eq(Not(x), y)"),
        ("буолбатах x == y", "Eq(Not(x), y)"),
        ("x == y буолбатах", "Not(Eq(x, y))"),
        ("x y тэҥ буолбатах", "Not(Eq(x, y))"),
        ("!x уонна y эбэтэр z", "Or(And(Not(x), y), z)"),
        ("(x буолбатах) буолбатах", "Not(Not(x))"),
    ] {
        assert_eq!(expression(source), expected, "{source}");
    }
    assert!(parse_source("суруй(1 == 2 буолбатах буолбатах)")
        .unwrap_err()
        .contains("буолбатах"));
    assert!(parse_source("арай сөп буолбатах буолбатаҕына суруй(1)")
        .unwrap_err()
        .contains("буолбатах"));
    let ast = parse_source("арай (x буолбатах) буолбатаҕына суруй(1)").unwrap();
    let Stmt::If { cond, .. } = &ast[1] else {
        panic!("{ast:?}");
    };
    assert_eq!(shape(cond), "Not(Not(x))");
}

#[test]
fn spoken_and_symbolic_locations_point_to_their_operators() {
    for (source, col) in [("суруй(2 3-тэн кыра)", 15), ("суруй(2 < 3)", 9)] {
        let ast = parse_source(source).unwrap();
        let Stmt::Expr(expr) = &ast[1] else {
            panic!("{ast:?}");
        };
        let Expr::Call { args, .. } = expr.unlocated() else {
            panic!("{expr:?}");
        };
        let Expr::Located { span, .. } = &args[0] else {
            panic!("{args:?}");
        };
        assert_eq!((span.line, span.col), (1, col), "{source}");
    }
}
