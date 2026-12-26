import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
// The app reads csv-stats/pkg/ from the folder above web/, so the dev server
// may read that folder too. Loopback only: nothing else on the network can
// reach the dev server.
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", fs: { allow: [".."] } },
  worker: { format: "es" },
});
