import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@napi-rs/canvas"],
  devIndicators: false,
};

export default config;
