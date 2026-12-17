use super::{Arity, Info};
use std::collections::BTreeMap;
use std::sync::Arc;
use taas_bytecode::value::Value;

pub(super) fn globals() -> BTreeMap<String, Info> {
    taas_vm::builtin_names()
        .into_iter()
        .map(|name| {
            let arity = match name.as_str() {
                "аргуменнар" => Some(Arity::exact(0)),
                "уһуна" | "ыл" | "ыраастаа" => Some(Arity::exact(1)),
                "эп" | "сот" | "бул_нүөмэр" | "ыыт" | "мин" | "макс" | "түбэһиэх" => {
                    Some(Arity::exact(2))
                }
                "ук" => Some(Arity::exact(3)),
                "нүөмэрдээ" => Some(Arity {
                    min: 1,
                    max: Some(2),
                }),
                // These natives accept extra arguments today: reflect actual runtime semantics.
                "синус" | "косинус" | "силис" | "түөр" | "эксп" | "бүтүн" | "абс" | "чыыһыла" => {
                    Some(Arity { min: 1, max: None })
                }
                _ => None,
            };
            (name, arity.map(Info::Function).unwrap_or(Info::Unknown))
        })
        .collect()
}

pub(super) fn module(name: &str) -> Option<Info> {
    // Build trusted export tables only. No native callable or user code is invoked.
    let value = match name {
        "файл" => taas_vm::stdlib::file::build(),
        "строка" => taas_vm::stdlib::string::build(),
        "таас" => taas_vm::stdlib::taas::build(),
        "тензор" => taas_vm::stdlib::tensor::build(),
        _ => return None,
    };
    let Value::Module(module) = value else {
        return None;
    };
    let exports = module.exports.lock().ok()?;
    let mut result = BTreeMap::new();
    for key in exports.keys() {
        let arity = match (name, key.as_str()) {
            ("строка", "разбить") => Some(Arity {
                min: 1,
                max: Some(2),
            }),
            ("строка", "заменить" | "часть") => Some(Arity::exact(3)),
            ("строка", "найти") => Some(Arity::exact(2)),
            ("строка", "строки" | "обрезать" | "нижний" | "слова") => {
                Some(Arity::exact(1))
            }
            ("тензор", "случайная" | "түбэһиэх") => Some(Arity {
                min: 2,
                max: Some(3),
            }),
            (
                "тензор",
                "нули"
                | "нууллар"
                | "нүөллэр"
                | "поэлементно_умножить"
                | "адамара"
                | "сыыһа"
                | "алҕас"
                | "сохранить",
            ) => Some(Arity::exact(2)),
            (
                "тензор",
                "матрица"
                | "массив"
                | "загрузить"
                | "транспонировать"
                | "эргит"
                | "сумма_строк"
                | "эрээт_суммата"
                | "саптары_хомуй"
                | "сигмоида"
                | "производная_сигмоиды"
                | "сигмоида_дьайыыта"
                | "relu"
                | "производная_relu"
                | "relu_дьайыыта",
            ) => Some(Arity::exact(1)),
            ("файл", "аах_тургут" | "тиһик_тургут") => {
                Some(Arity::exact(1))
            }
            ("файл", "суруй" | "холбоо") | ("таас", "холбоо_строка") => {
                Some(Arity { min: 2, max: None })
            }
            ("файл", "аах" | "баар_дуо" | "тиһик" | "аат")
            | ("таас", "ыыт" | "байткод" | "строкалар") => {
                Some(Arity { min: 1, max: None })
            }
            // New exports remain known names but need an explicit signature to check arity.
            _ => None,
        };
        result.insert(
            key.clone(),
            arity.map(Info::Function).unwrap_or(Info::Unknown),
        );
    }
    Some(Info::Module(Arc::new(result)))
}
