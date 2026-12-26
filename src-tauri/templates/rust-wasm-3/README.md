# Game of Life in Rust and WebAssembly
The Rust and WebAssembly book's tutorial project, built with `wasm-pack
build --target web` and served by Vite instead of webpack. Setup added the
`wasm32-unknown-unknown` target, ran `npm install` (public npm registry, see
`.npmrc`) and built the module once.
1. `npm run dev` builds the Rust crate into `pkg/` with wasm-pack and serves
   `www/` on http://127.0.0.1:5173. Run it again after changing Rust code;
   Vite reloads the page when `www/` changes.
2. `npm run check` builds the module and runs `scripts/greet.mjs`, which
   calls `greet()` in Node.
3. `cargo test` runs the Rust tests on this Mac; `wasm-pack test --node`
   runs `tests/` compiled to WebAssembly, in Node.
4. `npm run build` makes a release build of the module and the page in
   `dist/`.
