/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: { port: 4174 },
  build: { sourcemap: false },
  // The embedded dashboard imports its stylesheet as text (`?inline`); vitest
  // only processes CSS files it is told to, and would otherwise hand tests an
  // empty string.
  test: { css: { include: [/styles\.css/] } },
});
