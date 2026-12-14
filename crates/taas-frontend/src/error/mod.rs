use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaasError {
    /// Произнесение: нарушение времени/типа
    Pronunciation(String),
}

impl fmt::Display for TaasError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TaasError::Pronunciation(msg) => write!(f, "[произнесение] {}", msg),
        }
    }
}
