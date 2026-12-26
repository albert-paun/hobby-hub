// Runs greet() from the wasm module in Node, outside the browser: reads the
// .wasm file wasm-pack built and hands its bytes to init().
// usage: node scripts/greet.mjs [name]
import { readFile } from "node:fs/promises";
import init, { greet } from "../pkg/wasm_game_of_life.js";

const bytes = await readFile(new URL("../pkg/wasm_game_of_life_bg.wasm", import.meta.url));
await init({ module_or_path: bytes });
console.log(greet(process.argv[2] ?? "Hobby Hub"));
