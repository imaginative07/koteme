import next from "eslint-config-next";

const config = [
  { ignores: ["old/**", ".next/**", "node_modules/**", "scripts/migrate-legacy/analysis/**"] },
  ...next,
];

export default config;
