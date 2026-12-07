/**
 * Dělený kód DPH (obdoba kódu s více řádky v AX): cena řádku se rozdělí podle podílů na části a každá část má vlastní
 * kód DPH (např. 62,9169 % služba 21 %, zbytek mimo předmět). Na dokladu zůstane jeden řádek; zaúčtování, daňové
 * transakce, rekapitulace DPH a ISDOC ho rozloží na části. Části se počítají z celé částky řádku: všechny kromě
 * poslední = podíl zaokrouhlený na haléře, poslední = zbytek — součet tak vždy sedí na cenu.
 * Sazba děleného kódu se dopočítá (vážený průměr) jen pro přehled položek a orientační ceny.
 */
import { mulCents, percentOf } from "@/core/money";
import { UserError, type DataApi, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { netFromGross } from "@/modules/inv/handlers";

export interface TaxPart {
  code: RecordData;
  share: number;
  /** účet výnosu / nákladu části (prázdné = účet řádku) */
  accountId?: string | null;
  /** text části na tisku rozepsaném po částech */
  text?: string | null;
}

export interface TaxSplit {
  code: RecordData;
  net: bigint;
  tax: bigint;
  accountId?: string | null;
  text?: string | null;
}

/** Části děleného kódu (seřazené); `null` = kód se nedělí. */
export async function taxParts(data: DataApi, codeId: string): Promise<TaxPart[] | null> {
  const parts = await data.find("tax.taxCodePart", { taxCodeId: codeId }, { take: 20, orderBy: { lineNum: "asc" } });
  if (!parts.length) return null;
  const codes = new Map((await data.find("tax.taxCode", { id: { in: parts.map((p) => String(p.partCodeId)) } }, { take: 20 })).map((c) => [String(c.id), c]));
  const out = parts.map((p) => ({ code: codes.get(String(p.partCodeId))!, share: Number(p.share), accountId: p.accountId ? String(p.accountId) : null, text: p.text ? String(p.text) : null })).filter((p) => p.code);
  const sum = out.reduce((a, p) => a + p.share, 0);
  if (Math.abs(sum - 100) > 0.0000005) {
    const parent = await data.get("tax.taxCode", codeId);
    throw new UserError("@TAX:PartsNot100", { code: String(parent?.code ?? ""), sum: String(Math.round(sum * 10000) / 10000) });
  }
  return out;
}

/** Podíl z částky v haléřích (procenta na 6 desetinných míst, zaokrouhlení na haléř od nuly). */
export function portion(cents: bigint, pct: number): bigint {
  const ppm = BigInt(Math.round(pct * 1_000_000)); // 62,91691 % = 62916910
  const neg = cents < BigInt(0);
  const a = neg ? -cents : cents;
  const r = (a * ppm + BigInt(50_000_000)) / BigInt(100_000_000);
  return neg ? -r : r;
}

/** Základ a daň částky jedním kódem (ceny s DPH: základ z ceny s DPH; samovyměření bez daně). */
export function singleTax(code: RecordData | null, amount: bigint, inclTax: boolean): { net: bigint; tax: bigint } {
  const taxed = !!code && !code.reverseCharge;
  if (inclTax) {
    const net = taxed ? netFromGross(amount, code!.rate) : amount;
    return { net, tax: amount - net };
  }
  return { net: amount, tax: taxed ? percentOf(amount, code!.rate) : BigInt(0) };
}

/** Rozdělení částky řádku podle částí kódu (bez částí = jedna část s kódem řádku). */
export function splitTax(code: RecordData | null, parts: TaxPart[] | null, amount: bigint, inclTax: boolean): TaxSplit[] {
  if (!parts?.length || !code) return [{ code: code ?? {}, ...singleTax(code, amount, inclTax) }];
  let rest = amount;
  return parts.map((p, i) => {
    const part = i === parts.length - 1 ? rest : portion(amount, p.share);
    rest -= part;
    return { code: p.code, accountId: p.accountId ?? null, text: p.text ?? null, ...singleTax(p.code, part, inclTax) };
  });
}

/** Řádek dokladu rozložený na části kódu: částka = množství × cena (jako výpočet řádku). */
export async function lineTaxSplit(data: DataApi, line: RecordData, inclTax: boolean, amount: bigint): Promise<TaxSplit[]> {
  const code = line.taxCodeId ? await data.get("tax.taxCode", String(line.taxCodeId)) : null;
  const parts = code ? await taxParts(data, String(code.id)) : null;
  return splitTax(code, parts, amount, inclTax);
}

/** Sazba děleného kódu = vážený průměr sazeb částí (jen pro přehled a orientační ceny). */
async function refreshRate(data: DataApi, codeId: string) {
  const parts = await data.find("tax.taxCodePart", { taxCodeId: codeId }, { take: 20 });
  if (!parts.length) return;
  const codes = new Map((await data.find("tax.taxCode", { id: { in: parts.map((p) => String(p.partCodeId)) } }, { take: 20 })).map((c) => [String(c.id), c]));
  const rate = parts.reduce((a, p) => a + (Number(p.share) * Number(codes.get(String(p.partCodeId))?.rate ?? 0)) / 100, 0);
  await data.update("tax.taxCode", codeId, { rate: (Math.round(rate * 10000) / 10000).toFixed(4) });
}

export const compositeTaxHandlers: Record<string, ObjectHandlers> = {
  "tax.taxCodePart": {
    async beforeSave(ctx, d): Promise<ValidationErrors | void> {
      if (String(d.partCodeId) === String(d.taxCodeId)) return { partCodeId: "@TAX:PartNested" };
      // část nesmí být sama dělená a dělený kód nesmí být částí jiného (jedna úroveň)
      if ((await ctx.data.find("tax.taxCodePart", { taxCodeId: d.partCodeId }, { take: 1 })).length) return { partCodeId: "@TAX:PartNested" };
      if ((await ctx.data.find("tax.taxCodePart", { partCodeId: d.taxCodeId }, { take: 1 })).length) return { taxCodeId: "@TAX:PartNested" };
      const share = Number(d.share);
      if (!(share > 0 && share <= 100)) return { share: "@SYS:InvalidValue" };
      if (d.lineNum === null || d.lineNum === undefined || d.lineNum === "") {
        const all = await ctx.data.find("tax.taxCodePart", { taxCodeId: d.taxCodeId }, { take: 20 });
        d.lineNum = all.reduce((m, p) => Math.max(m, Number(p.lineNum ?? 0)), 0) + 1;
      }
    },
    async afterSave(ctx, d) {
      await refreshRate(ctx.data, String(d.taxCodeId));
    },
    async afterDelete(ctx, d) {
      await refreshRate(ctx.data, String(d.taxCodeId));
    },
  },
};

/**
 * Řádky dokladu rozložené na části dělených kódů (tisk, ISDOC) — kódy a části jedním dotazem za doklad.
 * `parts` = null: řádek s obyčejným kódem (beze změny).
 */
export async function expandTaxLines(data: DataApi, lines: RecordData[], inclTax: boolean): Promise<{ line: RecordData; parts: TaxSplit[] | null }[]> {
  const ids = [...new Set(lines.map((l) => String(l.taxCodeId ?? "")).filter(Boolean))];
  const rows = ids.length ? await data.find("tax.taxCodePart", { taxCodeId: { in: ids } }, { take: 500 }) : [];
  if (!rows.length) return lines.map((line) => ({ line, parts: null }));
  const split = [...new Set(rows.map((p) => String(p.taxCodeId)))];
  const codes = new Map((await data.find("tax.taxCode", { id: { in: split } }, { take: 100 })).map((c) => [String(c.id), c]));
  const parts = new Map<string, TaxPart[]>();
  for (const id of split) parts.set(id, (await taxParts(data, id)) ?? []);
  return lines.map((line) => {
    const id = String(line.taxCodeId ?? "");
    if (!parts.has(id)) return { line, parts: null };
    return { line, parts: splitTax(codes.get(id) ?? null, parts.get(id)!, mulCents(line.qty ?? "1", 4, line.unitPrice ?? "0", 2), inclTax) };
  });
}
