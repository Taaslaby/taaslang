use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ScalarType {
    F32,
    F64,
    I32,
    I64,
    U32,
    Bool,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Type {
    Scalar(ScalarType),
    Vector(u8, ScalarType),
    Matrix2,
}
impl Type {
    pub fn scalar_name(name: &str) -> Option<ScalarType> {
        Some(match name {
            "УЧ32" => ScalarType::F32,
            "УЧ64" => ScalarType::F64,
            "БЧ32" => ScalarType::I32,
            "БЧ64" => ScalarType::I64,
            "АЧ32" => ScalarType::U32,
            "Логика" | "bool" => ScalarType::Bool,
            _ => return None,
        })
    }
    pub fn vector_name(name: &str) -> Option<u8> {
        match name {
            "хайы2" => Some(2),
            "хайы3" => Some(3),
            "хайы4" => Some(4),
            _ => None,
        }
    }
}
impl fmt::Display for Type {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (width, scalar) = match *self {
            Self::Scalar(s) => (None, s),
            Self::Vector(n, s) => (Some(n), s),
            Self::Matrix2 => return f.write_str("матрица2<УЧ32>"),
        };
        let name = match scalar {
            ScalarType::F32 => "УЧ32",
            ScalarType::F64 => "УЧ64",
            ScalarType::I32 => "БЧ32",
            ScalarType::I64 => "БЧ64",
            ScalarType::U32 => "АЧ32",
            ScalarType::Bool => "Логика",
        };
        if let Some(width) = width {
            write!(f, "хайы{width}<{name}>")
        } else {
            write!(f, "{name}")
        }
    }
}

#[derive(Debug, Clone)]
pub struct TypedParam {
    pub name: String,
    pub ty: Option<Type>,
}

/// Index of a single geometric or color component.
pub fn vector_component(name: &str) -> Option<usize> {
    match name {
        "x" | "r" => Some(0),
        "y" | "g" => Some(1),
        "z" | "b" => Some(2),
        "w" | "a" => Some(3),
        _ => None,
    }
}
