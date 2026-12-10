pub mod chunk;
pub mod compiler;
pub mod value;

use compiler::Compiler;
use taas_frontend::parse_source;
use value::FunctionObj;

pub fn compile_source(src: &str) -> Result<FunctionObj, String> {
    let stmts = parse_source(src)?;
    Compiler::compile_program(&stmts)
}
