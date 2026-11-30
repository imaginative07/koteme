// Plain JavaScript on purpose: Hostinger's servers have an older GLIBC, so Next's native compiler
// cannot run there and the WebAssembly fallback cannot load a TypeScript config file.
/** @type {import("next").NextConfig} */
const nextConfig = {
  // argon2 ships native prebuilt binaries; keep it out of the server bundle.
  serverExternalPackages: ["@node-rs/argon2", "pdfkit"], // pdfkit reads its font files from node_modules at runtime
  poweredByHeader: false,
  // Inventory CSV import uploads up to 1 MB through a server action (default body limit is 1 MB incl. overhead).
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
};

export default nextConfig;
