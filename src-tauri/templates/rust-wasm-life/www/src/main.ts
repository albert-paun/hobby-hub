import init, { greet } from "../../pkg/wasm_game_of_life.js";

// init() fetches and compiles pkg/wasm_game_of_life_bg.wasm. Call it once,
// before anything else from pkg/. It answers with the module's exports,
// memory among them.
await init();

document.querySelector("#greeting")!.textContent = greet();
