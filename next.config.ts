import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  outputFileTracingIncludes: {
    // Turbopack loads this API runtime dynamically; keep it in desktop bundles.
    "/api/**": ["./node_modules/next/dist/compiled/next-server/app-route-turbo.runtime.prod.js"],
  },
  outputFileTracingExcludes: {
    "/**": ["./dist/**/*", "./.desktop/**/*", "./test-results/**/*", "./playwright-report/**/*", "./tests/**/*"],
  },
  serverExternalPackages: ["@napi-rs/canvas"],
  devIndicators: false,
};

export default config;
