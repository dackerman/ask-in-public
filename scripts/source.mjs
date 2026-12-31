import { zipSync } from "fflate";
import { readFileSync, writeFileSync } from "node:fs";
// Explicit list. Never publish credentials, dot directories or local data.
const output = "public/source.zip";
const files = [
  "worker/index.ts",
  "worker/auth.ts",
  "worker/lib.ts",
  "worker/model.ts",
  "worker/threads.ts",
  "worker/payment.ts",
  "shared/thread.ts",
  "shared/models.ts",
  "src/main.tsx",
  "src/style.css",
  "src/Thread.tsx",
  "src/components.tsx",
  "public/plane.svg",
  "public/icon.svg",
  "public/_headers",
  "public/Inter-LICENSE.txt",
  "public/Manrope-LICENSE.txt",
  "migrations/0001.sql",
  "migrations/0002.sql",
  "scripts/source.mjs",
  "tests/core.test.ts",
  "tests/providers.test.mjs",
  "tests/browser.mjs",
  "index.html",
  "cloudflare.config.ts",
  "vite.config.ts",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "LICENSE",
  "README.md",
  ".gitignore",
  ".dev.vars.example",
];
writeFileSync(
  output,
  zipSync(Object.fromEntries(files.map((file) => [file, readFileSync(file)]))),
);
