import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// BASE_PATH lets the same build run at the domain root (relay, Docker) or under
// a sub-path such as GitHub Pages (/pumpfun-monitor/).
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true },
  server: {
    proxy: {
      "/rpc": { target: "http://127.0.0.1:8787", ws: true },
      "/healthz": { target: "http://127.0.0.1:8787" },
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
