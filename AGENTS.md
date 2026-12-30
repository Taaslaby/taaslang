# Native TaasLang

- This branch has one canonical lexer, parser, AST, bytecode format and native VM. Do not fork Sakha syntax. Existing Sakha spelling is authoritative; never invent Sakha tokens or translations.
- Do not introduce Studio, browser/Blockly, WASM exports, npm or frontend build dependencies here. Native embedding/portable modules remain available through `taas-runtime`.
- English keyword aliases are the existing TAIGA aliases documented in `docs/native-performance.md`; preserve their meaning and the mandatory Sakha conditional marker.
- Test `cargo test --workspace --locked --release`, `cargo fmt --all -- --check` and `cargo clippy --workspace --all-targets --locked -- -D warnings`. Do not change the bytecode format or silently weaken VM limits for optimizations.
