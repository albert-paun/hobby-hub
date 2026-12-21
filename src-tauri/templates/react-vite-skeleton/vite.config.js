import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Loopback only: nothing else on the network can reach the dev server.
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1" },
});
