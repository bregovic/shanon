/** Testovací server: `SHANON_SERVER_MODE=test|production`, jinak prostředí Railway jiné než production. */
export function isTestServer(): boolean {
  const mode = process.env.SHANON_SERVER_MODE;
  if (mode) return mode === "test";
  const env = process.env.RAILWAY_ENVIRONMENT_NAME;
  return !!env && env !== "production";
}
