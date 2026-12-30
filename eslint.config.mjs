import { defineConfig, globalIgnores } from "eslint/config";
import next from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

export default defineConfig([
  ...next,
  ...typescript,
  globalIgnores([
    ".next/**",
    "out/**",
    "dist/**",
    "build/**",
    "coverage/**",
    "public/pdfjs/**",
    "**/*.min.js",
    "next-env.d.ts",
    ".specify/**",
    ".agents/**",
  ]),
]);
