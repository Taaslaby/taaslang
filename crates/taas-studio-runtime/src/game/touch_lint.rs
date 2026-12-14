//! Conservative advice about actor context and literal contacts. Both Studio and
//! check --game pass their existing AST. No parsing of generated names,
//! loading of modules, code execution or changes to the runtime result.
use super::descriptor;
use std::collections::{BTreeMap, BTreeSet};
use taas_frontend::{
    ast::{Expr, FormatPart, Stmt, UnaryOp},
    lexer::token::Span,
};

pub struct Warning {
    pub at: Span,
    pub message: String,
    pub hint: &'static str,
}

#[derive(Clone, Copy)]
enum Owner<'a> {
    Hero,
    Literal(i64),
    Function(&'a str),
    Unknown,
}

struct Query<'a> {
    module: &'a str,
    owner: Owner<'a>,
    target: i64,
    at: Span,
}

#[derive(Default)]
struct Survey<'a> {
    modules: BTreeMap<&'a str, &'a str>,
    bindings: BTreeMap<&'a str, usize>,
    uses: BTreeMap<&'a str, usize>,
    handlers: BTreeMap<&'a str, (&'a str, i64)>,
    placed: BTreeSet<i64>,
    dynamic_scene: bool,
    queries: Vec<Query<'a>>,
    actor_calls: Vec<(&'a str, Owner<'a>, Span, bool)>,
    places_level: bool,
}

fn literal(expr: &Expr) -> Option<i64> {
    match expr.unlocated() {
        Expr::Int(n) => Some(*n),
        Expr::Unary {
            op: UnaryOp::Neg,
            expr,
        } => match expr.unlocated() {
            Expr::Int(n) => n.checked_neg(),
            _ => None,
        },
        _ => None,
    }
}

fn bare(mut stmt: &Stmt) -> &Stmt {
    while let Stmt::Located { stmt: inner, .. } = stmt {
        stmt = inner;
    }
    stmt
}

pub fn warnings(statements: &[Stmt]) -> Vec<Warning> {
    let mut scene = Survey::default();
    for stmt in statements {
        if let Stmt::Import { path, alias } = bare(stmt) {
            if descriptor::NAMES.contains(&path.as_str()) {
                scene.modules.insert(alias.as_deref().unwrap_or(path), path);
            }
        }
    }
    if scene.modules.is_empty() {
        return vec![];
    }
    scene.walk(statements, Owner::Hero, true);
    // An escaped module reference, a dynamic placement, or another import
    // can create sprites our literal scan did not see.
    scene.dynamic_scene |= scene
        .modules
        .keys()
        .any(|name| scene.uses.contains_key(name) || scene.bindings.get(name) != Some(&1));
    let (neutral, frames) = scene.declarations(statements);
    let diagnostics = scene.actor_calls.iter().filter_map(|&(module, owner, at, always)| {
        if scene.bindings.get(module) != Some(&1) {
            return None;
        }
        let missing = match owner {
            Owner::Hero => always || neutral,
            Owner::Function(name) if matches!(name, "саҕырат" | "саҥарт" | "обновить")
                && scene.owner(owner) == Some(0) =>
                always || neutral || (frames && !scene.places_level),
            _ => false,
        };
        missing.then(|| Warning {
            at,
            hint: "actorScope",
            message: "У команды нет владельца. Перенесите её в событие нужного спрайта, например «Каждый кадр».".into(),
        })
    });
    diagnostics
        .chain(scene.queries.iter().filter_map(|q| scene.warning(q)))
        .take(16)
        .collect()
}

impl<'a> Survey<'a> {
    // Only unconditional declarations with a unique import count. A helper
    // called from several handlers is never assigned an owner by guessing.
    fn declarations(&self, statements: &[Stmt]) -> (bool, bool) {
        let (mut neutral, mut frames) = (false, false);
        for stmt in statements {
            let Stmt::Expr(expr) = bare(stmt) else {
                continue;
            };
            let Expr::Call { callee, args } = expr.unlocated() else {
                continue;
            };
            let Expr::GetProp { target, name } = callee.unlocated() else {
                continue;
            };
            let Expr::Var(alias) = target.unlocated() else {
                continue;
            };
            if self.bindings.get(alias.as_str()) != Some(&1) {
                continue;
            }
            let Some(cmd) = self
                .modules
                .get(alias.as_str())
                .and_then(|module| descriptor::bindings(module))
                .and_then(|mut items| items.find(|(method, _)| *method == name))
                .map(|(_, cmd)| cmd)
            else {
                continue;
            };
            if cmd.args.len() == args.len() {
                neutral |= cmd.name == "босхо";
                frames |= cmd.name == "кадр";
            }
        }
        (neutral, frames)
    }

    fn owner(&self, owner: Owner<'a>) -> Option<i64> {
        match owner {
            Owner::Hero => Some(0),
            Owner::Literal(id) => Some(id),
            Owner::Function(name) if self.bindings.get(name) == Some(&1) => {
                let is_tick = matches!(name, "саҕырат" | "саҥарт" | "обновить");
                match self.uses.get(name).copied().unwrap_or(0) {
                    0 if is_tick => Some(0),
                    // A unique direct registration. A helper called elsewhere,
                    // two registrations or a possible rebind are not proof.
                    1 if !is_tick => self.handlers.get(name).and_then(|(module, id)| {
                        (self.bindings.get(module) == Some(&1)).then_some(*id)
                    }),
                    _ => None,
                }
            }
            _ => None,
        }
    }

    fn warning(&self, q: &Query) -> Option<Warning> {
        if self.bindings.get(q.module) != Some(&1) {
            return None;
        }
        let id = q.target;
        let (hint, message) = if !(0..=16).contains(&id) {
            (
                "touchRange",
                format!(
                    "Цель {id} вне диапазона. Укажите 0 для героя или номер спрайта от 1 до 16."
                ),
            )
        } else if self.owner(q.owner)? == id {
            (
                "touchSelf",
                format!("Объект № {id} не касается самого себя. Выберите другую цель."),
            )
        } else if id != 0 && !self.dynamic_scene && !self.placed.contains(&id) {
            (
                "touchMissing",
                format!("Спрайт № {id} не добавлен. Добавьте его или выберите другую цель."),
            )
        } else {
            return None;
        };
        Some(Warning {
            at: q.at,
            hint,
            message,
        })
    }

    fn bind(&mut self, name: &'a str) {
        *self.bindings.entry(name).or_default() += 1;
    }

    // Recognize only immediate module.method(...) calls; resolve aliases and
    // argument roles against the real host catalogue, including Russian names.
    fn game_call(&mut self, callee: &'a Expr, args: &'a [Expr], owner: Owner<'a>) -> Option<()> {
        let Expr::GetProp { target, name } = callee.unlocated() else {
            return None;
        };
        let Expr::Var(alias) = target.unlocated() else {
            return None;
        };
        let module = *self.modules.get(alias.as_str())?;
        let (_, cmd) = descriptor::bindings(module)?.find(|(method, _)| *method == name)?;
        if args.len() != cmd.args.len() {
            return Some(());
        }
        self.places_level |= matches!(cmd.name, "сцена" | "эйгэ");
        let actor_only = matches!(
            cmd.name,
            "көрдөр" | "кистээ" | "кистээ_мс" | "күүт" | "ойуу_тал" | "кэлэр_ойуу"
        );
        if actor_only || matches!(cmd.name, "хамсат" | "x" | "y" | "таарыйар") {
            if let Expr::Located { span, .. } = callee {
                self.actor_calls.push((alias, owner, *span, actor_only));
            }
        }
        if args.is_empty() {
            return Some(());
        }
        match cmd.args[0].slot {
            "INDEX" => match literal(&args[0]) {
                Some(id) => {
                    self.placed.insert(id);
                }
                None => self.dynamic_scene = true,
            },
            "OWNER" => {
                if let Some(id) = literal(&args[0]) {
                    if cmd.args.last()?.kind.callback_arity().is_some() && (0..=16).contains(&id) {
                        if let Some(Expr::Var(f)) = args.last().map(Expr::unlocated) {
                            self.handlers.insert(f, (alias, id));
                        }
                    }
                    if cmd.args.get(1)?.slot == "TARGET" {
                        // An explicit pair, independent of the surrounding
                        // callback. Check both ends, but self only once.
                        if let (Some(target), Expr::Located { span, .. }) =
                            (literal(&args[1]), &args[1])
                        {
                            self.queries.push(Query {
                                module: alias,
                                owner: Owner::Literal(id),
                                target,
                                at: *span,
                            });
                            if id != target {
                                if let Expr::Located { span, .. } = &args[0] {
                                    self.queries.push(Query {
                                        module: alias,
                                        owner: Owner::Literal(target),
                                        target: id,
                                        at: *span,
                                    });
                                }
                            }
                        }
                    }
                }
            }
            "TARGET" => {
                if let (Some(target), Expr::Located { span, .. }) = (literal(&args[0]), &args[0]) {
                    self.queries.push(Query {
                        module: alias,
                        owner,
                        target,
                        at: *span,
                    });
                }
            }
            _ => {}
        }
        Some(())
    }

    fn expr(&mut self, e: &'a Expr, owner: Owner<'a>) {
        match e.unlocated() {
            Expr::Var(name) => *self.uses.entry(name).or_default() += 1,
            Expr::Call { callee, args } => {
                if self.game_call(callee, args, owner).is_none() {
                    self.expr(callee, owner);
                }
                for arg in args {
                    self.expr(arg, owner);
                }
            }
            Expr::LazyCall { callee, args } => {
                self.expr(callee, Owner::Unknown);
                for arg in args {
                    self.expr(arg, Owner::Unknown);
                }
            }
            Expr::Fn { params, body } => {
                for p in params {
                    self.bind(p);
                }
                self.walk(body, Owner::Unknown, false);
            }
            Expr::If {
                cond,
                then_value,
                else_value,
            } => {
                for part in [cond, then_value, else_value] {
                    self.expr(part, owner);
                }
            }
            Expr::FormatString(parts) => {
                for part in parts {
                    if let FormatPart::Expression(e) = part {
                        self.expr(e, owner);
                    }
                }
            }
            Expr::Array(items) => {
                for item in items {
                    self.expr(item, owner);
                }
            }
            Expr::Dict(items) => {
                for (key, value) in items {
                    self.expr(key, owner);
                    self.expr(value, owner);
                }
            }
            Expr::Index {
                target: a,
                index: b,
            }
            | Expr::Range {
                start: a, end: b, ..
            }
            | Expr::Binary {
                left: a, right: b, ..
            } => {
                self.expr(a, owner);
                self.expr(b, owner);
            }
            Expr::Unary { expr, .. } | Expr::GetProp { target: expr, .. } | Expr::Force(expr) => {
                self.expr(expr, owner)
            }
            _ => {}
        }
    }

    fn walk(&mut self, stmts: &'a [Stmt], owner: Owner<'a>, top: bool) {
        for stmt in stmts {
            match bare(stmt) {
                Stmt::Import { path, alias } => {
                    let base = path.rsplit(['/', '\\']).next().unwrap_or(path);
                    self.bind(
                        alias
                            .as_deref()
                            .unwrap_or_else(|| base.strip_suffix(".taas").unwrap_or(base)),
                    );
                    if !top || !descriptor::NAMES.contains(&path.as_str()) {
                        self.dynamic_scene = true;
                    }
                }
                Stmt::FnDecl { name, params, body } => {
                    self.bind(name);
                    for p in params {
                        self.bind(p);
                    }
                    self.walk(
                        body,
                        if top {
                            Owner::Function(name)
                        } else {
                            Owner::Unknown
                        },
                        false,
                    );
                }
                Stmt::TypedFn {
                    name, params, body, ..
                } => {
                    self.bind(name);
                    for p in params {
                        self.bind(&p.name);
                    }
                    self.walk(
                        body,
                        if top {
                            Owner::Function(name)
                        } else {
                            Owner::Unknown
                        },
                        false,
                    );
                }
                Stmt::ClassDecl { name, methods } => {
                    self.bind(name);
                    self.walk(methods, Owner::Unknown, false);
                }
                Stmt::Let { name, value, .. }
                | Stmt::TypedLet { name, value, .. }
                | Stmt::Assign { name, value } => {
                    self.bind(name);
                    self.expr(value, owner);
                }
                Stmt::Block(body) => self.walk(body, owner, false),
                Stmt::If {
                    cond,
                    then_branch,
                    else_branch,
                } => {
                    self.expr(cond, owner);
                    self.walk(then_branch, owner, false);
                    if let Some(other) = else_branch {
                        self.walk(other, owner, false);
                    }
                }
                Stmt::For {
                    name,
                    value_name,
                    iterable,
                    body,
                } => {
                    self.bind(name);
                    if let Some(value) = value_name {
                        self.bind(value);
                    }
                    self.expr(iterable, owner);
                    self.walk(body, owner, false);
                }
                Stmt::While { cond, body } => {
                    self.expr(cond, owner);
                    self.walk(body, owner, false);
                }
                Stmt::Match {
                    subject,
                    arms,
                    default,
                } => {
                    self.expr(subject, owner);
                    for arm in arms {
                        for p in &arm.patterns {
                            self.expr(p, owner);
                        }
                        self.walk(&arm.body, owner, false);
                    }
                    if let Some(body) = default {
                        self.walk(body, owner, false);
                    }
                }
                Stmt::Spawn { callee, args } => {
                    self.expr(callee, Owner::Unknown);
                    for arg in args {
                        self.expr(arg, Owner::Unknown);
                    }
                }
                Stmt::CompoundAssign { target, value, .. }
                | Stmt::SetProp { target, value, .. }
                | Stmt::IndexAssign { target, value, .. } => {
                    if let Expr::Var(name) = target.unlocated() {
                        self.bind(name);
                    }
                    self.expr(target, owner);
                    self.expr(value, owner);
                    if let Stmt::IndexAssign { index, .. } = bare(stmt) {
                        self.expr(index, owner);
                    }
                }
                Stmt::Expr(e) | Stmt::Return(Some(e)) => self.expr(e, owner),
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::StudioRuntime;
    const GAME: &str = "киллэр \"оонньуу\" о курдук\n";
    const CLEAR: &str = r#"{"ok":true,"diagnostics":[]}"#;

    #[test]
    fn touch_warnings_are_advisory_precise_and_follow_real_handlers() {
        let source = format!("{GAME}суруй(\"Саха 🙂\", о.таарыйар(0))\n");
        let text = StudioRuntime::check(&source);
        let at = source.find("(0)").unwrap() + 1;
        assert!(
            text.contains(r#""ok":true"#)
                && text.contains(r#""severity":"warning","hint":"touchSelf""#),
            "{text}"
        );
        assert!(
            text.contains(&format!(r#""startByte":{at},"endByte":{}"#, at + 1)),
            "{text}"
        );
        for (src,hint) in [
            ("үлэ саҕырат(dt) { өскөтүн о.таарыйар(0) буоллаҕына { суруй(1) } }","touchSelf"),
            ("о.спрайт(2, \"default\", 40, 40)\nүлэ а() { суруй(о.таарыйар(2)) }\nо.баттаа(2, а)", "touchSelf"),
            ("үлэ а() { суруй(о.таарыйар(2)) }\nо.ыл(2, \"A\", а)", "touchSelf"),
            ("суруй(о.таарыйар(7))", "touchMissing"),
            ("суруй(о.таарыйар(-1))", "touchRange"),
            ("суруй(о.таарыйар(17))", "touchRange"),
        ] {
            let text = StudioRuntime::check(&format!("{GAME}{src}"));
            assert!(text.contains(hint),"{src}: {text}");
        }
        let ru = "киллэр \"игра\" г курдук\nсуруй(г.касается(0))";
        assert!(StudioRuntime::check(ru).contains("touchSelf"));
        let alias = "киллэр \"ооньуу\" э курдук\nсуруй(э.таарыйар(0))";
        assert!(StudioRuntime::check(alias).contains("touchSelf"));
    }

    #[test]
    fn touching_skips_unknown_owners_dynamic_targets_and_shadowed_imports() {
        for src in [
            "баар n = 0\nсуруй(о.таарыйар(n))",
            "баар n = 4\nо.спрайт(n, \"default\", 40, 40)\nсуруй(о.таарыйар(4))",
            "үлэ а() { суруй(о.таарыйар(1)) }\nо.баттаа(1, а)\nо.баттаа(2, а)",
            "үлэ а() { суруй(о.таарыйар(0)) }\nо.баттаа(0, а)\nа()",
            "үлэ а() { суруй(о.таарыйар(0)) }\nо.саҕалаа(1, а)",
            "үлэ а(о) { суруй(о.таарыйар(22)) }",
            "үлэ а() { суруй(о.таарыйар(0)) }\nүлэ саҕырат(dt) { а() }",
            "үлэ саҕырат(dt) { суруй(о.таарыйар(0)) }\nүлэ а() { саҕырат(1) }",
            "баар м = о\nм.спрайт(2, \"default\", 10, 10)\nсуруй(о.таарыйар(2))",
            "үлэ саҕырат(dt) { суруй(о.таарыйар(2)) }\nо.баттаа(2, саҕырат)",
            "суруй(\"о.таарыйар(0)\")",
        ] {
            let text = StudioRuntime::check(&format!("{GAME}{src}"));
            assert_eq!(text, CLEAR, "{src}");
        }
        assert_eq!(
            StudioRuntime::check("киллэр \"другой\" о курдук\nсуруй(о.таарыйар(0))"),
            CLEAR
        );
    }

    #[test]
    fn touching_edge_is_inclusive_and_blink_resets_without_changing_physics() {
        let source = format!(
            r#"{GAME}
о.сцена(100, 100)
о.спрайт(1, "default", 128, 128)
о.спрайт(2, "default", 129, 128)
үлэ а() {{ о.кистээ_мс(120) }}
о.баттаа(1, а)
үлэ саҕырат(dt) {{
    о.суруй("MISS")
    өскөтүн о.таарыйар(1) буоллаҕына {{ о.суруй("EDGE") }}
    өскөтүн о.таарыйар(2) буоллаҕына {{ о.суруй("WRONG") }}
    өскөтүн о.таарыйар(3) буоллаҕына {{ о.суруй("ABSENT") }}
    өскөтүн о.таарыйар(0) буоллаҕына {{ о.суруй("SELF") }}
}}"#
        );
        let mut rt = StudioRuntime::default();
        let initial = rt.start(&source);
        assert!(initial.contains(r#""ok":true"#), "{initial}");
        for (step, expected) in [
            ("0 0.04", "EDGE"),
            ("0 0.04 1", "MISS"),
            ("0 0.08", "MISS"),
            ("0 0.04", "EDGE"),
        ] {
            let frame = rt.step(step);
            assert!(
                frame.contains(&format!(r#""text":"{expected}""#)),
                "{frame}"
            );
            assert!(frame.contains(r#""x":100,"y":100"#));
        }
    }
}
