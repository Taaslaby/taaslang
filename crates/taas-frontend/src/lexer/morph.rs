/// Время глагола — тип значения в TaasLang v1.0.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tense {
    /// Голый корень (незавершённое)
    Bare,
    /// -быт / -бит / -бытта — завершённое значение
    Completed,
    /// -ыа / -иэ — намерение (ленивое обещание, вычисляется по `дуо`)
    Intent,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MorphWord {
    pub root: String,
    pub tense: Tense,
}

/// Нормализация диалекта (слой произношения):
/// һуох -> суох, кордөрөр -> көрдөрөр, -бытта -> -быт.
pub fn normalize_dialect(word: &str) -> String {
    match word {
        "һуох" => "суох".to_string(),
        "кордөрөр" => "көрдөрөр".to_string(),
        other => other.to_string(),
    }
}

fn suffix_tense(s: &str) -> Option<Tense> {
    match s {
        "быт" | "бит" | "бут" | "бүт" | "бытта" | "биттэ" | "бутта" | "бүттэ" | "пыт" | "пит"
        | "пут" | "пүт" | "пытта" | "питтэ" | "путта" | "пүттэ" | "мыт" | "мит" | "мут" | "мүт"
        | "мытта" | "миттэ" | "мутта" | "мүттэ" => Some(Tense::Completed),
        "ыа" | "иэ" | "уо" | "үө" => Some(Tense::Intent),
        _ => None,
    }
}

/// Разбирает слово с дефисными суффиксами:
/// например: `сигм-бит`, `көр-бүт`, `ахсаан-ыа`, `сэрэй-биттэ`.
pub fn parse_morph_word(raw: &str) -> MorphWord {
    let norm = normalize_dialect(raw);
    let parts: Vec<&str> = norm.split('-').collect();
    if parts.len() == 1 {
        return MorphWord {
            root: norm,
            tense: Tense::Bare,
        };
    }

    let root = parts[0].to_string();
    let mut tense = Tense::Bare;

    for &suf in &parts[1..] {
        if let Some(t) = suffix_tense(suf) {
            tense = t;
        }
    }

    MorphWord { root, tense }
}

/// Известный дефисный суффикс времени. Только такие суффиксы
/// приклеиваются к слову; `a-b` остаётся вычитанием.
pub fn is_suffix(s: &str) -> bool {
    suffix_tense(s).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_tense_suffixes_are_recognized() {
        assert!(!is_suffix("ҥ"));
        assert!(is_suffix("бит"));
        assert!(is_suffix("бүт"));
        assert!(is_suffix("бут"));
        assert!(is_suffix("пыт"));
        assert!(is_suffix("пүт"));
        assert!(is_suffix("мыт"));
        assert!(is_suffix("мүт"));
        assert!(is_suffix("ыа"));
        assert!(is_suffix("үө"));
        assert_eq!(
            parse_morph_word("көр-бүт"),
            MorphWord {
                root: "көр".into(),
                tense: Tense::Completed
            }
        );
        assert_eq!(
            parse_morph_word("сап-пыт"),
            MorphWord {
                root: "сап".into(),
                tense: Tense::Completed
            }
        );
        assert_eq!(
            parse_morph_word("күн-мүт"),
            MorphWord {
                root: "күн".into(),
                tense: Tense::Completed
            }
        );
    }
}
