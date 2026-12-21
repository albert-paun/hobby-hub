import { defineConfig } from "vitest/config";

// Tauri expects a fixed port; bind to loopback only so nothing else on the
// network can reach the dev server.
export default defineConfig({
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "safari16",
    outDir: "dist",
  },
  test: {
    environment: "jsdom",
    maxWorkers: 2,
    include: ["src/__tests__/**/*.test.ts"],
  },
});
