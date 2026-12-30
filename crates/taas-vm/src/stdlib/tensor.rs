//! Dense 2D operations for explicit immutable matrices and legacy nested arrays.
mod persistence;
use super::ModuleBuilder;
use crate::clock::unix_nanos;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use taas_bytecode::value::{MatrixData, Value};

const MAX_CELLS: usize = 1_000_000;
static SEED_COUNTER: AtomicU64 = AtomicU64::new(0);

type NativeResult = Result<Value, String>;

fn arity(args: &[Value], min: usize, max: usize, name: &str) -> Result<(), String> {
    if !(min..=max).contains(&args.len()) {
        return Err(format!(
            "тензор.{name}: ожидается {min}..{max} аргументов, получено {}",
            args.len()
        ));
    }
    Ok(())
}

fn number(value: &Value, name: &str) -> Result<f64, String> {
    value
        .as_f64()
        .filter(|n| n.is_finite())
        .ok_or_else(|| format!("тензор.{name}: ожидается конечное число"))
}

fn cells(rows: usize, cols: usize, name: &str) -> Result<usize, String> {
    rows.checked_mul(cols)
        .filter(|n| rows > 0 && cols > 0 && *n <= MAX_CELLS)
        .ok_or_else(|| {
            format!("тензор.{name}: нужны положительные размеры, не более {MAX_CELLS} элементов")
        })
}

fn dimension(value: &Value, name: &str) -> Result<usize, String> {
    let Value::Int(n) = value else {
        return Err(format!(
            "тензор.{name}: размер должен быть положительным целым"
        ));
    };
    usize::try_from(*n)
        .ok()
        .filter(|n| *n > 0)
        .ok_or_else(|| format!("тензор.{name}: размер должен быть положительным целым"))
}

struct Matrix {
    rows: usize,
    cols: usize,
    data: Vec<f64>,
}
impl Matrix {
    fn read(value: &Value, name: &str) -> Result<Self, String> {
        if let Value::Matrix(matrix) = value {
            return Ok(Self {
                rows: matrix.rows(),
                cols: matrix.cols(),
                data: matrix.data().to_vec(),
            });
        }
        let Value::Array(rows) = value else {
            return Err(format!("тензор.{name}: ожидается двумерная матрица"));
        };
        // Release each lock before inspecting children; cyclic arrays must report a type error.
        let rows = rows
            .lock()
            .map_err(|_| format!("тензор.{name}: матрица недоступна"))?
            .clone();
        if rows.is_empty() {
            return Err(format!(
                "тензор.{name}: пустая матрица не задаёт размерность"
            ));
        }
        let mut cols = None;
        let mut data = Vec::new();
        for row in &rows {
            let values = row.sequence_values().ok_or_else(|| {
                format!("тензор.{name}: каждая строка должна быть массивом чисел")
            })?;
            let width = *cols.get_or_insert(values.len());
            cells(rows.len(), width, name)?;
            if values.len() != width {
                return Err(format!("тензор.{name}: строки матрицы имеют разную длину"));
            }
            for value in values {
                data.push(number(&value, name)?);
            }
        }
        Ok(Self {
            rows: rows.len(),
            cols: cols.unwrap_or(0),
            data,
        })
    }
    fn value(self, name: &str) -> NativeResult {
        if self.data.iter().any(|n| !n.is_finite()) {
            return Err(format!(
                "тензор.{name}: результат не является конечным числом"
            ));
        }
        let rows = self
            .data
            .chunks(self.cols)
            .map(|row| {
                Value::Array(Arc::new(Mutex::new(
                    row.iter().copied().map(Value::Float).collect(),
                )))
            })
            .collect();
        Ok(Value::Array(Arc::new(Mutex::new(rows))))
    }
    fn result(self, name: &str, typed: bool) -> NativeResult {
        if typed {
            let matrix = MatrixData::new(self.rows, self.cols, self.data)
                .map_err(|error| format!("тензор.{name}: {error}"))?;
            Ok(Value::Matrix(Arc::new(matrix)))
        } else {
            self.value(name)
        }
    }
    fn shape(&self) -> String {
        format!("{}x{}", self.rows, self.cols)
    }
}

fn zeros(args: &[Value]) -> NativeResult {
    let name = "нули";
    arity(args, 2, 2, name)?;
    let (rows, cols) = (dimension(&args[0], name)?, dimension(&args[1], name)?);
    Matrix {
        rows,
        cols,
        data: vec![0.0; cells(rows, cols, name)?],
    }
    .value(name)
}

fn random(args: &[Value]) -> NativeResult {
    let name = "случайная";
    arity(args, 2, 3, name)?;
    let (rows, cols) = (dimension(&args[0], name)?, dimension(&args[1], name)?);
    let count = cells(rows, cols, name)?;
    let mut state = match args.get(2) {
        Some(Value::Int(seed)) => *seed as u64,
        Some(_) => return Err(format!("тензор.{name}: seed должен быть целым")),
        None => unix_nanos().wrapping_add(SEED_COUNTER.fetch_add(1, Ordering::Relaxed)),
    };
    let data = (0..count)
        .map(|_| {
            // SplitMix64. Reproducible initialization, not a cryptographic generator.
            state = state.wrapping_add(0x9e3779b97f4a7c15);
            let mut z = state;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
            z ^= z >> 31;
            2.0 * ((z >> 11) as f64 / 9007199254740992.0) - 1.0
        })
        .collect();
    Matrix { rows, cols, data }.value(name)
}

fn elementwise(
    args: &[Value],
    name: &str,
    operation: fn(f64, f64) -> f64,
    broadcast: bool,
) -> NativeResult {
    arity(args, 2, 2, name)?;
    let a = Matrix::read(&args[0], name)?;
    let b = Matrix::read(&args[1], name)?;
    if a.cols != b.cols || (a.rows != b.rows && !(broadcast && (a.rows == 1 || b.rows == 1))) {
        return Err(format!(
            "тензор.{name}: несовместимые размеры {} и {}",
            a.shape(),
            b.shape()
        ));
    }
    let rows = a.rows.max(b.rows);
    let count = cells(rows, a.cols, name)?;
    let data = (0..count)
        .map(|i| operation(a.data[i % a.data.len()], b.data[i % b.data.len()]))
        .collect();
    Matrix {
        rows,
        cols: a.cols,
        data,
    }
    .result(
        name,
        args.iter().any(|value| matches!(value, Value::Matrix(_))),
    )
}

fn multiply(args: &[Value]) -> NativeResult {
    let name = "@";
    arity(args, 2, 2, name)?;
    let scalar_matrix = match (&args[0], &args[1]) {
        (Value::Int(_) | Value::Float(_), Value::Array(_) | Value::Matrix(_)) => {
            Some((&args[1], &args[0]))
        }
        (Value::Array(_) | Value::Matrix(_), Value::Int(_) | Value::Float(_)) => {
            Some((&args[0], &args[1]))
        }
        _ => None,
    };
    if let Some((matrix, scalar)) = scalar_matrix {
        let mut matrix = Matrix::read(matrix, name)?;
        let scalar = number(scalar, name)?;
        matrix.data.iter_mut().for_each(|n| *n *= scalar);
        return matrix.result(
            name,
            args.iter().any(|value| matches!(value, Value::Matrix(_))),
        );
    }
    let a = Matrix::read(&args[0], name)?;
    let b = Matrix::read(&args[1], name)?;
    if a.cols != b.rows {
        return Err(format!(
            "тензор.{name}: нельзя умножить {} на {}: внутренние размеры должны совпадать",
            a.shape(),
            b.shape()
        ));
    }
    let mut data = vec![0.0; cells(a.rows, b.cols, name)?];
    for i in 0..a.rows {
        for k in 0..a.cols {
            for j in 0..b.cols {
                data[i * b.cols + j] += a.data[i * a.cols + k] * b.data[k * b.cols + j];
            }
        }
    }
    Matrix {
        rows: a.rows,
        cols: b.cols,
        data,
    }
    .result(
        name,
        args.iter().any(|value| matches!(value, Value::Matrix(_))),
    )
}

pub(crate) fn transpose(args: &[Value]) -> NativeResult {
    let name = "транспонировать";
    arity(args, 1, 1, name)?;
    let a = Matrix::read(&args[0], name)?;
    let mut data = vec![0.0; a.data.len()];
    for i in 0..a.rows {
        for j in 0..a.cols {
            data[j * a.rows + i] = a.data[i * a.cols + j];
        }
    }
    Matrix {
        rows: a.cols,
        cols: a.rows,
        data,
    }
    .result(
        name,
        args.iter().any(|value| matches!(value, Value::Matrix(_))),
    )
}

fn sigmoid(x: f64) -> f64 {
    if x >= 0.0 {
        1.0 / (1.0 + (-x).exp())
    } else {
        let exp = x.exp();
        exp / (1.0 + exp)
    }
}

fn activation(args: &[Value], name: &str, operation: fn(f64) -> f64) -> NativeResult {
    arity(args, 1, 1, name)?;
    if matches!(args[0], Value::Int(_) | Value::Float(_)) {
        return Ok(Value::Float(operation(number(&args[0], name)?)));
    }
    let mut matrix = Matrix::read(&args[0], name)?;
    matrix.data.iter_mut().for_each(|n| *n = operation(*n));
    matrix.result(
        name,
        args.iter().any(|value| matches!(value, Value::Matrix(_))),
    )
}

fn sum_rows(args: &[Value]) -> NativeResult {
    let name = "сумма_строк";
    arity(args, 1, 1, name)?;
    let a = Matrix::read(&args[0], name)?;
    let mut data = vec![0.0; a.cols];
    for row in a.data.chunks(a.cols) {
        for (sum, n) in data.iter_mut().zip(row) {
            *sum += n;
        }
    }
    Matrix {
        rows: 1,
        cols: a.cols,
        data,
    }
    .result(
        name,
        args.iter().any(|value| matches!(value, Value::Matrix(_))),
    )
}

fn mse(args: &[Value]) -> NativeResult {
    let name = "сыыһа";
    arity(args, 2, 2, name)?;
    let a = Matrix::read(&args[0], name)?;
    let b = Matrix::read(&args[1], name)?;
    if a.rows != b.rows || a.cols != b.cols {
        return Err(format!(
            "тензор.{name}: разные размеры {} и {}",
            a.shape(),
            b.shape()
        ));
    }
    let result = a
        .data
        .iter()
        .zip(&b.data)
        .map(|(x, y)| (x - y).powi(2) / a.data.len() as f64)
        .sum::<f64>();
    if !result.is_finite() {
        return Err(format!(
            "тензор.{name}: результат не является конечным числом"
        ));
    }
    Ok(Value::Float(result))
}

fn hadamard(args: &[Value]) -> NativeResult {
    elementwise(args, "поэлементно_умножить", |a, b| a * b, false)
}

fn sigmoid_derivative(args: &[Value]) -> NativeResult {
    activation(args, "производная_сигмоиды", |x| {
        let y = sigmoid(x);
        y * (1.0 - y)
    })
}

fn relu_derivative(args: &[Value]) -> NativeResult {
    activation(args, "производная_relu", |x| {
        if x > 0.0 {
            1.0
        } else {
            0.0
        }
    })
}

pub(crate) fn binary(op: &str, a: Value, b: Value) -> NativeResult {
    let typed = |v: &Value| matches!(v, Value::Matrix(_));
    if !typed(&a) && !typed(&b) {
        return Err(format!("{op}: ожидается явная матрица"));
    }
    if matches!(a, Value::Array(_) | Value::MatrixRow { .. })
        || matches!(b, Value::Array(_) | Value::MatrixRow { .. })
    {
        return Err(format!("{op}: оберните массив в тензор.матрица(...)"));
    }
    if op == "@" {
        if !typed(&a) || !typed(&b) {
            return Err("@: нужны две явные матрицы".into());
        }
        return multiply(&[a, b]);
    }
    if !typed(&a) || !typed(&b) {
        if op == "/" && !typed(&a) {
            return Err("/: слева должна быть матрица, справа число".into());
        }
        let (mut matrix, scalar, left) = if typed(&a) {
            (Matrix::read(&a, op)?, number(&b, op)?, false)
        } else {
            (Matrix::read(&b, op)?, number(&a, op)?, true)
        };
        if op == "/" && scalar == 0.0 {
            return Err("/: деление матрицы на ноль".into());
        }
        for n in &mut matrix.data {
            *n = match op {
                "+" => *n + scalar,
                "-" if left => scalar - *n,
                "-" => *n - scalar,
                "*" => *n * scalar,
                "/" => *n / scalar,
                _ => return Err("неизвестная матричная операция".into()),
            };
        }
        return matrix.result(op, true);
    }
    match op {
        "+" => elementwise(&[a, b], "+", |x, y| x + y, true),
        "-" => elementwise(&[a, b], "-", |x, y| x - y, true),
        "*" => elementwise(&[a, b], "*", |x, y| x * y, false),
        _ => Err(format!(
            "{op}: неподдерживаемая операция над двумя матрицами"
        )),
    }
}

pub fn build() -> Value {
    ModuleBuilder::new("тензор")
        .native("сохранить", persistence::save)
        .native("загрузить", persistence::load)
        .native("матрица", |args| {
            arity(args, 1, 1, "матрица")?;
            Matrix::read(&args[0], "матрица")?.result("матрица", true)
        })
        .native("массив", |args| {
            arity(args, 1, 1, "массив")?;
            Matrix::read(&args[0], "массив")?.value("массив")
        })
        .native("нули", zeros)
        .native("случайная", random)
        .native("поэлементно_умножить", hadamard)
        .native("транспонировать", transpose)
        .native("сумма_строк", sum_rows)
        .native("сыыһа", mse)
        .native("сигмоида", |args| {
            activation(args, "сигмоида", sigmoid)
        })
        .native("производная_сигмоиды", sigmoid_derivative)
        .native("relu", |args| activation(args, "relu", |x| x.max(0.0)))
        .native("производная_relu", relu_derivative)
        // Compatibility names use exactly the same implementation and validation.
        .native("нууллар", zeros)
        .native("нүөллэр", zeros)
        .native("түбэһиэх", random)
        .native("адамара", hadamard)
        .native("эргит", transpose)
        .native("эрээт_суммата", sum_rows)
        .native("саптары_хомуй", sum_rows)
        .native("алҕас", mse)
        .native("сигмоида_дьайыыта", sigmoid_derivative)
        .native("relu_дьайыыта", relu_derivative)
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn invoke(name: &str, args: &[Value]) -> NativeResult {
        let Value::Module(module) = build() else {
            panic!("module")
        };
        let native = module.exports.lock().unwrap()[name].clone();
        let Value::Native { func, .. } = native else {
            panic!("native")
        };
        func(args)
    }
    fn matrix(rows: &[&[f64]]) -> Value {
        Value::Array(Arc::new(Mutex::new(
            rows.iter()
                .map(|row| {
                    Value::Array(Arc::new(Mutex::new(
                        row.iter().copied().map(Value::Float).collect(),
                    )))
                })
                .collect(),
        )))
    }

    #[test]
    fn zeros_create_independent_rows_and_calls() {
        let a = zeros(&[Value::Int(2), Value::Int(2)]).unwrap();
        let b = zeros(&[Value::Int(2), Value::Int(2)]).unwrap();
        let Value::Array(rows) = &a else {
            panic!("array")
        };
        let first = rows.lock().unwrap()[0].clone();
        let Value::Array(first) = first else {
            panic!("row")
        };
        first.lock().unwrap()[0] = Value::Float(5.0);
        assert_eq!(a.to_string(), "[[5, 0], [0, 0]]");
        assert_eq!(b.to_string(), "[[0, 0], [0, 0]]");
    }

    #[test]
    fn matrix_products_scaling_transpose_bias_broadcast_and_hadamard_have_distinct_meanings() {
        let a = matrix(&[&[1., 2., 3.], &[4., 5., 6.]]);
        let b = matrix(&[&[7., 8.], &[9., 10.], &[11., 12.]]);
        assert_eq!(
            multiply(&[a.clone(), b]).unwrap().to_string(),
            "[[58, 64], [139, 154]]"
        );
        assert_eq!(
            transpose(std::slice::from_ref(&a)).unwrap().to_string(),
            "[[1, 4], [2, 5], [3, 6]]"
        );
        assert_eq!(
            multiply(&[a.clone(), Value::Float(0.5)])
                .unwrap()
                .to_string(),
            "[[0.5, 1, 1.5], [2, 2.5, 3]]"
        );
        assert_eq!(
            multiply(&[Value::Int(2), a.clone()]).unwrap().to_string(),
            "[[2, 4, 6], [8, 10, 12]]"
        );
        let bias = matrix(&[&[10., 20., 30.]]);
        assert_eq!(
            elementwise(&[a.clone(), bias.clone()], "+", |a, b| a + b, true)
                .unwrap()
                .to_string(),
            "[[11, 22, 33], [14, 25, 36]]"
        );
        assert_eq!(
            elementwise(&[bias, a.clone()], "-", |a, b| a - b, true)
                .unwrap()
                .to_string(),
            "[[9, 18, 27], [6, 15, 24]]"
        );
        assert_eq!(
            invoke("поэлементно_умножить", &[a.clone(), a.clone()])
                .unwrap()
                .to_string(),
            "[[1, 4, 9], [16, 25, 36]]"
        );
        assert_eq!(
            sum_rows(std::slice::from_ref(&a)).unwrap().to_string(),
            "[[5, 7, 9]]"
        );
        assert_eq!(a.to_string(), "[[1, 2, 3], [4, 5, 6]]");
        assert_eq!(
            mse(&[matrix(&[&[1., 3.]]), matrix(&[&[0., 1.]])])
                .unwrap()
                .as_f64(),
            Some(2.5)
        );
    }

    #[test]
    fn activation_derivatives_match_finite_differences_and_saturate_without_overflow() {
        for x in [-20.0, -2.0, 0.0, 2.0, 20.0] {
            let derivative = invoke("производная_сигмоиды", &[Value::Float(x)])
                .unwrap()
                .as_f64()
                .unwrap();
            let numeric = (sigmoid(x + 1e-5) - sigmoid(x - 1e-5)) / 2e-5;
            assert!(
                (derivative - numeric).abs() < 1e-8,
                "{x}: {derivative} != {numeric}"
            );
        }
        assert_eq!(
            invoke("сигмоида", &[Value::Float(-1000.)])
                .unwrap()
                .as_f64(),
            Some(0.)
        );
        assert_eq!(
            invoke("сигмоида", &[Value::Float(1000.)]).unwrap().as_f64(),
            Some(1.)
        );
        assert_eq!(
            invoke("relu", &[matrix(&[&[-2., 0., 3.]])])
                .unwrap()
                .to_string(),
            "[[0, 0, 3]]"
        );
        assert_eq!(
            invoke("производная_relu", &[matrix(&[&[-2., 0., 3.]])])
                .unwrap()
                .to_string(),
            "[[0, 0, 1]]"
        );
    }

    #[test]
    fn seeded_random_is_reproducible_bounded_and_breaks_weight_symmetry() {
        let args = [Value::Int(10), Value::Int(10), Value::Int(123)];
        let first = random(&args).unwrap();
        let second = random(&args).unwrap();
        assert_eq!(first.to_string(), second.to_string());
        let parsed = Matrix::read(&first, "test").unwrap();
        assert!(parsed.data.iter().all(|n| (-1.0..1.0).contains(n)));
        assert!(parsed.data.iter().any(|n| *n < 0.0) && parsed.data.iter().any(|n| *n > 0.0));
        assert!(parsed.data.windows(2).any(|p| p[0] != p[1]));
        let unseeded = random(&[Value::Int(2), Value::Int(3)]).unwrap();
        assert_eq!(Matrix::read(&unseeded, "test").unwrap().shape(), "2x3");
    }

    #[test]
    fn malformed_shapes_non_finite_values_cycles_and_overflow_are_errors() {
        for value in [
            matrix(&[]),
            matrix(&[&[]]),
            matrix(&[&[1.], &[2., 3.]]),
            matrix(&[&[f64::NAN]]),
            matrix(&[&[f64::INFINITY]]),
            Value::Int(1),
        ] {
            assert!(transpose(&[value]).is_err());
        }
        let cyclic = Value::Array(Arc::new(Mutex::new(Vec::new())));
        let Value::Array(array) = &cyclic else {
            panic!("array")
        };
        array.lock().unwrap().push(cyclic.clone());
        assert!(transpose(std::slice::from_ref(&cyclic)).is_err());
        array.lock().unwrap().clear();
        for args in [
            vec![Value::Int(0), Value::Int(2)],
            vec![Value::Int(-1), Value::Int(2)],
            vec![Value::Float(2.), Value::Int(2)],
            vec![Value::Int(i64::MAX), Value::Int(2)],
            vec![Value::Int(1001), Value::Int(1000)],
        ] {
            assert!(zeros(&args).is_err());
        }
        let a = matrix(&[&[1., 2.]]);
        assert!(multiply(&[a.clone(), a.clone()]).is_err());
        assert!(elementwise(&[a.clone(), matrix(&[&[1.]])], "+", |a, b| a + b, true).is_err());
        assert!(invoke(
            "поэлементно_умножить",
            &[a.clone(), matrix(&[&[1., 2.], &[3., 4.]])]
        )
        .is_err());
        assert!(mse(&[a, matrix(&[&[1., 2.], &[3., 4.]])]).is_err());
        assert!(multiply(&[matrix(&[&[f64::MAX]]), Value::Int(2)]).is_err());
    }

    #[test]
    fn public_functions_reject_wrong_arity_and_invalid_seed_types() {
        for name in [
            "нули",
            "случайная",
            "поэлементно_умножить",
            "транспонировать",
            "сумма_строк",
            "сыыһа",
            "сигмоида",
            "производная_сигмоиды",
            "relu",
            "производная_relu",
        ] {
            assert!(invoke(name, &[]).is_err(), "{name}");
            assert!(
                invoke(name, &[Value::Nil, Value::Nil, Value::Nil, Value::Nil]).is_err(),
                "{name}"
            );
        }
        assert!(random(&[Value::Int(1), Value::Int(1), Value::Float(1.)]).is_err());
    }
}
