import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["desktop/**/*.cjs", "electron-builder.config.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    // These imperative DOM hooks intentionally depend on stable ref objects;
    // React Compiler is not enabled and ref.current is read only in callbacks.
    files: ["src/components/use-pdf-navigation.ts", "src/components/use-translation-width.ts"],
    rules: { "react-hooks/preserve-manual-memoization": "off" },
  },
  globalIgnores([
    ".next/**",
    ".desktop/**",
    "dist/**",
    "next-env.d.ts",
    "public/pdfjs/**",
    "playwright-report/**",
    "test-results/**",
  ]),
]);
