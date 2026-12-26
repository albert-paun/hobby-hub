import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
// Loopback only: nothing else on the network can reach the dev server or the
// preview. /api/... goes to the API on 127.0.0.1:3000 with /api removed, so
// the browser talks to one origin and the API needs no CORS.
const api = {
  "/api": {
    target: "http://127.0.0.1:3000",
    rewrite: (path: string) => path.replace(/^\/api/, ""),
  },
};
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", proxy: api },
  preview: { host: "127.0.0.1", proxy: api },
  worker: { format: "es" },
  test: { environment: "jsdom", setupFiles: ["./src/test-setup.ts"], unstubGlobals: true },
});
