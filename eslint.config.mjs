import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "out/**",
      "build/**",
      "coverage/**",
      "next-env.d.ts",
      // Deno runtime, not Node - a separate toolchain (`deno lint`/`deno
      // check`) governs this directory, not this project's ESLint/tsconfig.
      "supabase/functions/**",
      // Vendored design/agent tooling (Impeccable, BMAD), not app code.
      ".github/skills/**",
      ".claude/**",
      "_bmad/**",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
];

export default eslintConfig;
