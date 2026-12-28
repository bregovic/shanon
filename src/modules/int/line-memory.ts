/**
 * Paměť řádků dodavatele: nový doklad převezme účet a nárok na odpočet z posledních zaúčtovaných faktur téhož
 * dodavatele. Řádek se pozná podle popisu bez čísel a diakritiky („Natural 95 Ref: 3051182“ = „NATURAL 95“).
 * Neznámý popis dostane jen účet, a to když dodavatel účtuje všechny řádky na jediný (pumpa → 501).
 */
import type { DataApi, RecordData } from "@/core/module";

export interface LineDefaults {
  expenseAccountId?: string;
  deductPct?: unknown;
}

/** Popis řádku k porovnání: jen písmena, bez diakritiky; slova do 2 písmen (ks, l, kg) se vynechají. */
export const lineKey = (v: unknown): string =>
  String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]+/g, " ").split(" ").filter((w) => w.length > 2 && w !== "ref").join(" ");

/** Výchozí hodnoty řádků podle historie dodavatele; `sameAccount` = i pro neznámý popis (ne u zaměstnance: účtenky z různých obchodů). */
export async function vendorLineMemory(data: DataApi, vendorId: string, sameAccount: boolean): Promise<(description: unknown) => LineDefaults> {
  const invoices = await data.find("ap.invoice", { vendorId, status: "posted" }, { take: 20, orderBy: { invoiceDate: "desc" } });
  if (!invoices.length) return () => ({});
  const order = new Map(invoices.map((i, n) => [String(i.id), n]));
  // řádky pořízení majetku mají účet z karty majetku
  const lines = (await data.find("ap.invoiceLine", { invoiceId: { in: [...order.keys()] } }, { take: 1000 }))
    .filter((l) => l.expenseAccountId && !l.faAssetId)
    .sort((a, b) => order.get(String(a.invoiceId))! - order.get(String(b.invoiceId))!);
  if (!lines.length) return () => ({});
  const accounts = await data.find("gl.account", { id: { in: [...new Set(lines.map((l) => String(l.expenseAccountId)))] } }, { take: 1000 });
  const usable = new Set(accounts.filter((a) => !a.blocked).map((a) => String(a.id)));
  const byKey = new Map<string, RecordData>();
  for (const l of lines) {
    const k = lineKey(l.description);
    if (k && !byKey.has(k)) byKey.set(k, l); // nejnovější faktura má přednost
  }
  const used = new Set(lines.map((l) => String(l.expenseAccountId)));
  const only = sameAccount && used.size === 1 ? [...used][0] : null;
  return (description) => {
    const hit = byKey.get(lineKey(description));
    if (hit && usable.has(String(hit.expenseAccountId)))
      return { expenseAccountId: String(hit.expenseAccountId), ...(hit.deductPct === null || hit.deductPct === undefined ? {} : { deductPct: hit.deductPct }) };
    return only && usable.has(only) ? { expenseAccountId: only } : {};
  };
}
