//! Embeds the first-party module library from `/modules`.
//! A module is a folder `modules/<name>/` with `<name>.taas` and `module.json`.
use std::{env, fs, path::Path};

fn main() {
    let root = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("../../modules");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut names: Vec<String> = fs::read_dir(&root)
        .map(|dir| {
            dir.filter_map(|entry| entry.ok())
                .filter(|entry| entry.path().is_dir())
                .filter_map(|entry| entry.file_name().into_string().ok())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    let mut out = String::from("pub const MODULES: &[(&str, &str)] = &[\n");
    for name in names {
        let source = root.join(&name).join(format!("{name}.taas"));
        if !source.is_file() || !root.join(&name).join("module.json").is_file() {
            panic!("modules/{name}: нужны {name}.taas и module.json");
        }
        let path = source.canonicalize().unwrap();
        out.push_str(&format!(
            "    ({name:?}, include_str!({:?})),\n",
            path.display().to_string()
        ));
    }
    out.push_str("];\n");
    let target = Path::new(&env::var("OUT_DIR").unwrap()).join("library_modules.rs");
    fs::write(target, out).unwrap();
}
