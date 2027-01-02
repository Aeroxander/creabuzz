export default {
  entryPoints: ["template/client/main.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  sourcemap: false,
  outfile: "build/template-main.js",
};
