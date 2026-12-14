use taas_bytecode::value::{Value, Vector32};

pub(super) fn construct(width: u8, args: &[Value]) -> Result<Vector32, String> {
    let width = usize::from(width);
    if !(2..=4).contains(&width) {
        return Err("Неверная ширина вектора".into());
    }
    let mut values = [0.0; 4];
    if let [Value::Float32(n)] = args {
        values[..width].fill(*n);
    } else {
        let mut count = 0;
        for arg in args {
            let components = match arg {
                Value::Float32(n) => std::slice::from_ref(n),
                Value::Vector32(v) => v.components(),
                _ => return Err("Компоненты вектора должны иметь тип УЧ32".into()),
            };
            let end = count + components.len();
            values[..width]
                .get_mut(count..end)
                .ok_or("Слишком много компонентов вектора")?
                .copy_from_slice(components);
            count = end;
        }
        if !args.is_empty() && count != width {
            return Err(format!("Конструктор вектора требует {width} компонентов"));
        }
    }
    Vector32::from_components(&values[..width]).ok_or_else(|| "Неверная ширина вектора".into())
}

pub(super) fn swizzle(vector: Vector32, name: &str) -> Result<Value, String> {
    if let Some(index) = taas_frontend::types::vector_component(name) {
        return vector
            .components()
            .get(index)
            .copied()
            .map(Value::Float32)
            .ok_or_else(|| format!("У вектора нет компонента {name:?}"));
    }
    let alphabet = if name.bytes().all(|c| b"xyzw".contains(&c)) {
        b"xyzw"
    } else {
        b"rgba"
    };
    if !(1..=4).contains(&name.len()) {
        return Err(format!("Неверная выборка компонентов {name:?}"));
    }
    let mut values = [0.0; 4];
    for (out, ch) in values.iter_mut().zip(name.bytes()) {
        *out = alphabet
            .iter()
            .position(|&component| component == ch)
            .and_then(|index| vector.components().get(index))
            .copied()
            .ok_or_else(|| format!("У вектора нет компонента в выборке {name:?}"))?;
    }
    if name.len() == 1 {
        Ok(Value::Float32(values[0]))
    } else {
        Vector32::from_components(&values[..name.len()])
            .map(Value::Vector32)
            .ok_or_else(|| "Неверная ширина вектора".into())
    }
}

/// A scalar УЧ32 is repeated across the components of the other operand.
pub(super) fn binary(
    a: &Value,
    b: &Value,
    op: fn(f32, f32) -> f32,
    division: bool,
) -> Result<Option<Vector32>, String> {
    let (a, b) = match (a, b) {
        (Value::Vector32(a), Value::Vector32(b)) => (*a, *b),
        (Value::Vector32(a), Value::Float32(b)) => (*a, a.map(|_| *b)),
        (Value::Float32(a), Value::Vector32(b)) => (b.map(|_| *a), *b),
        (_, Value::Vector32(_)) | (Value::Vector32(_), _) => {
            return Err("Операция с вектором требует вектора той же ширины или УЧ32".into());
        }
        _ => return Ok(None),
    };
    if a.components().len() != b.components().len() {
        return Err("Размерности векторов должны совпадать".into());
    }
    if division && b.components().contains(&0.0) {
        return Err("Нуулга түҥэтии!".into());
    }
    let mut out = [0.0; 4];
    for (out, (&x, &y)) in out
        .iter_mut()
        .zip(a.components().iter().zip(b.components()))
    {
        *out = op(x, y);
    }
    Vector32::from_components(&out[..a.components().len()])
        .map(Some)
        .ok_or_else(|| "Неверная ширина вектора".into())
}

pub(super) fn with_component(vector: Vector32, name: &str, value: f32) -> Result<Vector32, String> {
    let index = taas_frontend::types::vector_component(name)
        .filter(|&i| i < vector.components().len())
        .ok_or_else(|| format!("Нужен один существующий компонент вектора, получено {name:?}"))?;
    let mut result = vector;
    match &mut result {
        Vector32::Two(values) => values[index] = value,
        Vector32::Three(values) => values[index] = value,
        Vector32::Four(values) => values[index] = value,
    }
    Ok(result)
}
