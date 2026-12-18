/**
 * Jméno osoby s akademickými tituly pro tisk a pozdravy: „MUDr. Jana Nová, Ph.D.“
 *
 * Tituly se v adresáři drží zvlášť (`titleBefore`, `titleAfter`), aby je hledání, porovnávání
 * jmen plátců a import nemusely ze jména vylupovat. Samostatný soubor bez dalších importů:
 * sáhne si sem i tisková sestava, aniž by vznikl kruh přes `modules/gab/index.ts`.
 */
export function personName(r: { name?: unknown; titleBefore?: unknown; titleAfter?: unknown } | null | undefined): string {
  const name = String(r?.name ?? "").trim();
  const before = String(r?.titleBefore ?? "").trim();
  const after = String(r?.titleAfter ?? "").trim();
  return `${before ? `${before} ` : ""}${name}${after ? `, ${after}` : ""}`.trim();
}
