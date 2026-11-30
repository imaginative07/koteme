import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // argon2 ships native prebuilt binaries; keep it out of the server bundle.
  serverExternalPackages: ["@node-rs/argon2", "pdfkit"], // pdfkit reads its font files from node_modules at runtime
  poweredByHeader: false,
};

export default nextConfig;
