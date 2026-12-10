use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaasError {
    /// Произнесение: нарушение времени/типа
    Pronunciation(String),
    /// Слышимость: обращение к ааттаммат по имени
    Audibility(String),
    /// Чин: обращение к харыс без уважения (-ҥ) или не из рода
    Rank(String),
    /// Обряд: непогребённое местное значение
    Ritual(String),
}

impl fmt::Display for TaasError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TaasError::Pronunciation(msg) => write!(f, "[произнесение] {}", msg),
            TaasError::Audibility(msg) => write!(f, "[слышимость] {}", msg),
            TaasError::Rank(msg) => write!(f, "[чин / сэмэлээһин] {}", msg),
            TaasError::Ritual(msg) => write!(f, "[обряд] {}", msg),
        }
    }
}
