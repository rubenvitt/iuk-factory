import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  experimental: { authInterrupts: true },
  serverExternalPackages: ["better-sqlite3"],
};

export default config;
