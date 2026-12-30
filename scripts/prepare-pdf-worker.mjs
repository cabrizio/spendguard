import { copyFile, mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { version } = require("pdfjs-dist/package.json");
const root = new URL("../", import.meta.url);
const project = JSON.parse(
  await readFile(new URL("package.json", root), "utf8"),
);
if (project.dependencies["pdfjs-dist"] !== version)
  throw new Error(
    "Install the pinned PDF.js version before preparing the worker.",
  );

const directory = new URL("public/pdfjs/", root);
await mkdir(directory, { recursive: true });
await copyFile(
  require.resolve("pdfjs-dist/build/pdf.worker.min.mjs"),
  new URL(`worker-${version}.mjs`, directory),
);
