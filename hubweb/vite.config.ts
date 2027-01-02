import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 3200,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 3200,
    strictPort: true,
  },
  build: {
    target: "es2022",
    sourcemap: true,
  },
});
