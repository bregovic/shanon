/**
 * Start serveru: plánovač dávkových úloh (src/server/batch.ts).
 * Vypnutí: BATCH_SCHEDULER=off (např. další instance nebo ladění).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Node vzdá spojení na jednu adresu po 250 ms (výběr IPv4 / IPv6) a hlásí „fetch failed“; registr plátců DPH
  // nebo ČNB občas odpoví později — dát jim 3 s
  const { setDefaultAutoSelectFamilyAttemptTimeout } = await import("node:net");
  setDefaultAutoSelectFamilyAttemptTimeout(3000);
  if (process.env.BATCH_SCHEDULER === "off" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { startScheduler } = await import("./server/batch");
  startScheduler();
  // TEST: úklid nepoužitých zkušebních organizací (žádosti o demo)
  const { startDemoCleanup } = await import("./server/demo");
  startDemoCleanup();
}
