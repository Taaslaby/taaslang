# Native performance

This branch builds Taas with Rust/Cargo alone. It uses the same canonical lexer,
AST, bytecode format (TAASBC12), verifier and stack VM. It retains standalone
Windows executable builds, the native CLI, portable TAASMOD1/2 modules, and
headless 2D embedding. The browser editor, Blockly, JS build scripts, WASM
exports and browser tests stay on master. No third-party Rust dependency is
required by the workspace.

## English keywords

The lexer recognizes the 14 English aliases already used by the TAIGA frontend:

| English | Existing Taas token |
| --- | --- |
| fn | үлэ |
| let | баар |
| const | тыытыллыбат |
| if | өскөтүн |
| else | атыннык |
| while | тухары |
| break | тохтоо |
| continue | салҕаа |
| return | биэр |
| true | сөп |
| false | сыыһа |
| and | уонна |
| or | эбэтэр |
| not | буолбатах |

English `if condition { ... }` uses the ordinary conditional AST;
the explicit Sakha marker remains required for `өскөтүн`. Keyword matching
operates on whole tokens, not text substitution. Member names after a dot,
quoted strings and comments retain their exact spelling. Some identifiers
formerly usable in Sakha source are now reserved words (e.g. `let`).
No new Sakha terms have been invented. Builtin names and other grammar remain
as they are; this is an English keyword profile, not a fully translated
standard library or a separate language.

Run `taas examples/english.taas` to see the aliases in a complete program.

## Scalar specialization

The native VM fuses sequences of `GetLocal`, `GetLocal` or `Const`, and
scalar arithmetic into one dispatch. Specializations cover homogeneous i64,
f64 and f32 values, for +, -, *, / and integer remainder. Runtime types,
arithmetic semantics, and bounds are still checked. Mixed or nonnumeric types,
overflow, zero division and an insufficient instruction budget take the
ordinary interpreter path, so the existing diagnostic/source span is preserved.
The original instructions remain serialized and verified, and exactly three
steps are charged on a successful fusion. No unsafe code or bytecode format
change was introduced. Embedders may disable it using
`Vm::set_numeric_fast_path(false)` for a reference interpreter.

The separate TAIGA game-register backend is not imported: its compiler/VM and
component scheduler depend directly on taiga-api and game-specific handles,
and it uses a restricted numeric callback profile. A general register backend
would need independent language-level semantics and benchmarks. This branch's
speedup applies to the actual Taas interpreter.

## Measured result (Windows)

Original source commit 0626464, optimized branch; same machine, Release CLI,
2,000,000 iterations per source, seven interleaved pairs alternating order.
These are real end-to-end CLI times including startup/compile; they are not a
claim about FPS, every workload, or the game-register VM.

| Workload | Original median | Optimized median | Speedup | Identical output |
| --- | ---: | ---: | ---: | --- |
| integer.taas | 429.28 ms | 343.27 ms | 1.25x | 203999622 |
| float.taas | 334.26 ms | 224.80 ms | 1.49x | 1.2222147391538862 |

Reproduce using two separately built Release executables, by passing their
absolute paths to `benchmarks/compare.ps1 -Baseline <old.exe> -Optimized <new.exe>`.
The old executable must be built from the same base commit. No measurement
binary, cache, source of an external game engine, or user data is committed.

Tests compare bounds, result bits, existing formatted diagnostics, short-circuit,
cross-profile programs, UTF-8 property names/string literals, and standalone
native modules; they use the same bytecode with specialization disabled/enabled.
