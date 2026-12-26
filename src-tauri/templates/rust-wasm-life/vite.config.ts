import { defineConfig } from "vite";
// The page is in www/; wasm-pack writes the module to pkg/, next to it, so
// the dev server may read the whole project folder. Loopback only: nothing
// else on the network can reach the dev server.
export default defineConfig({
  root: "www",
  server: { host: "127.0.0.1", fs: { allow: [".."] } },
  build: { outDir: "../dist", emptyOutDir: true },
});
