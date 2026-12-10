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
    pub honorific: bool, // суффикс -ҥ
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

/// Разбирает слово с дефисными суффиксами:
/// например: `сигм-бит`, `сэрэй-бит-ҥ`, `ахсаан-ыа`, `сэрэй-бытта`.
pub fn parse_morph_word(raw: &str) -> MorphWord {
    let norm = normalize_dialect(raw);
    let parts: Vec<&str> = norm.split('-').collect();
    if parts.len() == 1 {
        return MorphWord {
            root: norm,
            tense: Tense::Bare,
            honorific: false,
        };
    }

    let root = parts[0].to_string();
    let mut tense = Tense::Bare;
    let mut honorific = false;

    for &suf in &parts[1..] {
        match suf {
            "быт" | "бит" | "бытта" | "биттэ" => tense = Tense::Completed,
            "ыа" | "иэ" | "уо" | "үө" => tense = Tense::Intent,
            "ҥ" => honorific = true,
            _ => {}
        }
    }

    MorphWord {
        root,
        tense,
        honorific,
    }
}

/// Известный дефисный суффикс времени/обращения. Только такие суффиксы
/// приклеиваются к слову; `a-b` остаётся вычитанием.
pub fn is_suffix(s: &str) -> bool {
    matches!(
        s,
        "быт" | "бит" | "бытта" | "биттэ" | "ыа" | "иэ" | "уо" | "үө" | "ҥ"
    )
}
