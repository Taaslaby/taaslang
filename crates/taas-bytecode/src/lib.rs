pub mod chunk;
pub mod compiler;
pub mod package;
pub mod value;

use compiler::Compiler;
use taas_frontend::parse_source;
use value::FunctionObj;

pub fn compile_source(src: &str) -> Result<FunctionObj, String> {
    let stmts = parse_source(src)?;
    Compiler::compile_program(&stmts)
}

/// Compile a named source, preserving its origin in nested functions for diagnostics.
pub fn compile_source_named(src: &str, name: &str) -> Result<FunctionObj, String> {
    use std::sync::Arc;
    use taas_frontend::diagnostic::SourceFile;
    use value::Value;
    fn attach(function: &mut FunctionObj, source: &Arc<SourceFile>) {
        function.source = Some(source.clone());
        for value in &mut function.chunk.constants {
            if let Value::Function(nested) = value {
                attach(Arc::make_mut(nested), source);
            }
        }
    }
    let mut function = compile_source(src)?;
    attach(
        &mut function,
        &Arc::new(SourceFile {
            name: name.into(),
            text: src.into(),
        }),
    );
    Ok(function)
}
