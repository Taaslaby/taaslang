pub mod ast;
pub mod diagnostic;
pub mod error;
pub mod lexer;
pub mod parser;
pub mod types;

pub use lexer::highlight::{highlight, HlKind, HlSpan};

use ast::Stmt;
use lexer::Lexer;
use parser::Parser;

pub fn parse_source(src: &str) -> Result<Vec<Stmt>, String> {
    let mut lexer = Lexer::new(src);
    let tokens = lexer.tokenize()?;
    let mut parser = Parser::new(tokens);
    parser.parse()
}
