# XOR native demo

```powershell
cargo run --release --locked -p taas-cli -- examples/nn-blocks/xor-nn.taas
cargo run --release --locked --manifest-path examples/nn-blocks/bench-native/Cargo.toml
```

A two-hidden-neuron network trained on the four XOR input pairs. The Taas source is retained; the browser project is not part of this native branch.
