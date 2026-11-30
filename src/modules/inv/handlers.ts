/**
 * Položky: výchozí DPH ze skupiny a dopočet ceny bez DPH / s DPH.
 * Prodejní cena se zadává buď bez DPH, nebo včetně (maloobchod, pokladna);
 * druhá cena se dopočítá ze sazby daňového kódu.
 */
import { fromCents, percentOf, toCents, toScaled } from "@/core/money";
import { slugify } from "@/lib/slug";

import { UserError, type DataApi, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { taxCodeFor } from "@/modules/tax/tax-groups";
import { vatPayer } from "@/modules/tax/orders";

/** „Klobása (Antoni)“ → „Klobása“ — dodavatel v závorce na konci názvu. */
const baseName = (n: unknown) => String(n ?? "").replace(/\s*\([^()]*\)\s*$/, "").trim();

/**
 * Sloučit položky (stejný výrobek od více dodavatelů): stejná jednotka a zadání ceny, prodejní cena vyšší z cen,
 * dodavatel jen když je u všech stejný, název bez „(dodavatel)“, když se jinak shoduje; obrázek / kategorie / popis
 * z první položky, která je má; v e-shopu, když je v něm kterákoli.
 */
const itemMergeHandler: ObjectHandlers = {
  merge(_ctx, t, others) {
    const all = [t, ...others];
    const one = (f: string) => new Set(all.map((r) => String(r[f] ?? ""))).size === 1;
    if (!one("unitId")) throw new UserError("@INV:MergeUnit");
    if (!one("priceInclTax") || !one("currencyId")) throw new UserError("@INV:MergePriceMode");
    const p: RecordData = {};
    const price = all.map((r) => r.salesPrice).filter((v) => v !== null && v !== undefined && v !== "").sort((a, b) => Number(b) - Number(a))[0];
    if (price !== undefined && String(price) !== String(t.salesPrice)) p.salesPrice = price;
    if (!one("vendorId")) {
      p.vendorId = null;
      p.vendorItemName = null;
    }
    const base = baseName(t.name);
    if (base && base !== t.name && all.every((r) => baseName(r.name).toLowerCase() === base.toLowerCase())) p.name = base;
    for (const f of ["image", "categoryId", "description", "brand", "ean"]) if (!t[f]) {
      const v = others.find((r) => r[f])?.[f];
      if (v) p[f] = v;
    }
    if (!t.eshop && others.some((r) => r.eshop)) p.eshop = true;
    return p;
  },
};

/** cena s DPH → bez DPH (zaokrouhleno na haléře) */
export function netFromGross(gross: bigint, rate: unknown): bigint {
  const r = toScaled(rate ?? 0, 4); // 21 % = 210000
  const base = BigInt(1_000_000);
  const num = gross * base;
  const den = base + r;
  const neg = num < BigInt(0);
  const a = neg ? -num : num;
  const q = (a + den / BigInt(2)) / den;
  return neg ? -q : q;
}

export function grossFromNet(net: bigint, rate: unknown): bigint {
  const r = toScaled(rate ?? 0, 4);
  const base = BigInt(1_000_000);
  const num = net * (base + r);
  const neg = num < BigInt(0);
  const a = neg ? -num : num;
  const q = (a + base / BigInt(2)) / base;
  return neg ? -q : q;
}

/**
 * Prodejní daňový kód položky: skupina DPH (partner; bez partnera Tuzemsko — pokladna, e-shop, ceny na kartě) ×
 * položka DPH (výjimka na položce, jinak skupina položek). Zastaralý kód přímo na položce / skupině jen jako záloha,
 * než ho převede výchozí nastavení.
 */
export async function itemSalesTaxCode(data: DataApi, item: RecordData, opts: { taxGroupId?: string | null; group?: RecordData | null } = {}): Promise<RecordData | null> {
  const group = opts.group !== undefined ? opts.group : item.groupId ? await data.get("inv.itemGroup", String(item.groupId)) : null;
  const itemTaxGroupId = item.itemTaxGroupId ?? group?.itemTaxGroupId ?? null;
  let taxGroupId = opts.taxGroupId ?? null;
  if (!taxGroupId && itemTaxGroupId) taxGroupId = ((await data.find("tax.taxGroup", { code: "TUZ" }, { take: 1 }).catch(() => [] as RecordData[]))[0]?.id as string) ?? null;
  const id = (await taxCodeFor(data, taxGroupId, itemTaxGroupId, "sales").catch(() => null)) ?? (item.taxCodeId as string) ?? (group?.taxCodeId as string) ?? null;
  return id ? data.get("tax.taxCode", String(id)) : null;
}

export async function itemPrices(data: DataApi, item: RecordData) {
  const code = await itemSalesTaxCode(data, item);
  const rate = code?.rate ?? 0;
  const price = toCents(item.salesPrice);
  return item.priceInclTax
    ? { net: netFromGross(price, rate), gross: price }
    : { net: price, gross: grossFromNet(price, rate) };
}

/** Kombinace Tuzemska (položka DPH → kódy) a sazby kódů — jednou pro přepočet mnoha položek. */
async function domesticVat(data: DataApi) {
  const [tuz] = await data.find("tax.taxGroup", { code: "TUZ" }, { take: 1 }).catch(() => [] as RecordData[]);
  const rows = tuz ? await data.find("tax.taxGroupCode", { taxGroupId: tuz.id }, { take: 500 }).catch(() => [] as RecordData[]) : [];
  const rates = new Map((await data.find("tax.taxCode", {}, { take: 1000 }).catch(() => [] as RecordData[])).map((c) => [String(c.id), c.rate]));
  const byItg = new Map(rows.map((r) => [String(r.itemTaxGroupId), r]));
  return (itemTaxGroupId: unknown, legacyCodeId: unknown) => {
    const r = itemTaxGroupId ? byItg.get(String(itemTaxGroupId)) : undefined;
    const sales = (r?.salesCodeId as string) ?? (legacyCodeId as string) ?? null;
    const purchase = (r?.purchaseCodeId as string) ?? null;
    const rate = sales ? rates.get(String(sales)) : purchase ? rates.get(String(purchase)) : null;
    return { salesTaxCodeId: sales, purchaseTaxCodeId: purchase, taxRate: rate === null || rate === undefined ? null : String(rate) };
  };
}

/** Kódy a sazba DPH položky do přehledu (Tuzemsko × položka DPH položky, jinak skupiny). */
async function itemVatFields(data: DataApi, item: RecordData) {
  const group = item.groupId ? await data.get("inv.itemGroup", String(item.groupId)) : null;
  return (await domesticVat(data))(item.itemTaxGroupId ?? group?.itemTaxGroupId ?? null, item.taxCodeId ?? group?.taxCodeId ?? null);
}

const same = (a: unknown, b: unknown) => (a === null || a === undefined || a === "" ? null : Number.isNaN(Number(a)) ? String(a) : Number(a)) === (b === null || b === undefined || b === "" ? null : Number.isNaN(Number(b)) ? String(b) : Number(b));

/**
 * Přepočet DPH v přehledu položek (a s ním cen s / bez DPH) po změně skupiny položek, kombinací Tuzemska nebo sazby
 * kódu. Ukládá jen položky, kterým vyjde něco jiného. `groupId` = jen položky jedné skupiny.
 */
export async function refreshItemVat(data: DataApi, groupId?: string) {
  const vat = await domesticVat(data);
  const groups = new Map((await data.find("inv.itemGroup", groupId ? { id: groupId } : {}, { take: 5000 })).map((g) => [String(g.id), g]));
  for (const it of await data.find("inv.item", groupId ? { groupId } : {}, { take: 50000 })) {
    const g = groups.get(String(it.groupId));
    const f = vat(it.itemTaxGroupId ?? g?.itemTaxGroupId ?? null, it.taxCodeId ?? g?.taxCodeId ?? null);
    if (same(f.salesTaxCodeId, it.salesTaxCodeId) && same(f.purchaseTaxCodeId, it.purchaseTaxCodeId) && same(f.taxRate, it.taxRate)) continue;
    await data.update("inv.item", String(it.id), f);
  }
}

// obsluha objektů DPH: jen firmě se zapnutými položkami
const invOn = (ctx: { modules?: ReadonlySet<string> }) => !ctx.modules || ctx.modules.has("inv");
const refreshAll: ObjectHandlers = {
  async afterSave(ctx) {
    if (invOn(ctx)) await refreshItemVat(ctx.data);
  },
  async afterDelete(ctx) {
    if (invOn(ctx)) await refreshItemVat(ctx.data);
  },
};

export const invHandlers: Record<string, ObjectHandlers> = {
  "inv.item": {
    ...itemMergeHandler,
    async beforeSave(ctx, data) {
      Object.assign(data, await itemVatFields(ctx.data, data));
      // neplatnou cenu už hlásí validace pole
      if (data.salesPrice === null || data.salesPrice === undefined || !/^-?\d+(\.\d+)?$/.test(String(data.salesPrice))) {
        data.priceNet = null;
        data.priceGross = null;
        return;
      }
      const p = await itemPrices(ctx.data, data);
      data.priceNet = fromCents(p.net);
      data.priceGross = fromCents(p.gross);
      // marže z prodejní ceny bez DPH
      const buy = data.purchasePrice !== null && data.purchasePrice !== undefined && data.purchasePrice !== "" ? toCents(data.purchasePrice) : null;
      data.marginPct = buy !== null && p.net > BigInt(0) ? (Number(((p.net - buy) * BigInt(1000000)) / p.net) / 10000).toFixed(2) : null;
    },
  },
  "inv.itemGroup": {
    // bez položky DPH by řádky neměly daňový kód — výchozí Zboží 21 % (neplátce Bez DPH)
    async beforeSave(ctx, d) {
      if (d.itemTaxGroupId) return;
      const payer = await vatPayer(ctx.data).catch(() => true);
      const [it] = await ctx.data.find("tax.itemTaxGroup", { code: payer ? "Z21" : "BEZ" }, { take: 1 }).catch(() => [] as RecordData[]);
      if (it) d.itemTaxGroupId = it.id;
    },
    // DPH v přehledu položek skupiny (položka DPH skupiny se mohla změnit)
    async afterSave(ctx, d, isNew) {
      if (!isNew) await refreshItemVat(ctx.data, String(d.id));
    },
  },
  // změna kombinací Tuzemska nebo sazby kódu → DPH a ceny položek
  "tax.taxGroupCode": refreshAll,
  "tax.taxCode": { afterSave: refreshAll.afterSave },
  "inv.category": {
    async beforeSave(ctx, d): Promise<ValidationErrors | void> {
      // zákaz cyklu ve stromu (A → B → A)
      let p = d.parentId ? String(d.parentId) : null;
      for (let i = 0; p && i < 20; i++) {
        if (p === d.id) return { parentId: "@INV:CategoryLoop" };
        p = ((await ctx.data.get("inv.category", p))?.parentId as string) ?? null;
      }
      // adresa v e-shopu: prázdná = z názvu, jedinečná ve firmě
      if (!d.slug || ("name" in d && !d.slug)) {
        const base = slugify(String(d.name ?? d.code ?? ""), "kategorie");
        let slug = base;
        for (let n = 2; (await ctx.data.find("inv.category", { slug }, { take: 2 })).some((c) => c.id !== d.id); n++) slug = `${base.slice(0, 55)}-${n}`;
        d.slug = slug;
      } else if ((await ctx.data.find("inv.category", { slug: d.slug }, { take: 2 })).some((c) => c.id !== d.id)) return { slug: "@SYS:Duplicate" };
    },
  },
  "inv.discount": {
    beforeSave(_ctx, d): ValidationErrors | void {
      if (d.itemId && d.groupId) return { groupId: "@INV:DiscountTarget" };
      if (d.kind === "percent" && !(Number(d.percent) > 0 && Number(d.percent) <= 100)) return { percent: "@INV:DiscountValue" };
      if (d.kind === "price" && !(Number(d.price) >= 0 && d.price !== null && d.price !== "")) return { price: "@INV:DiscountValue" };
      if (d.validFrom && d.validTo && String(d.validTo) < String(d.validFrom)) return { validTo: "@SYS:InvalidDate" };
    },
  },
};

/**
 * Nejvýhodnější platná sleva pro položku k datu: cena s DPH po slevě
 * (v haléřích) a sleva, nebo null. Akční cena dražší než běžná se nepoužije.
 */
export async function bestDiscount(data: DataApi, item: RecordData, gross: bigint, date: string) {
  let all: RecordData[];
  try {
    all = await data.find("inv.discount", { active: true }, { take: 1000 });
  } catch {
    return null;
  }
  let best: { price: bigint; discount: RecordData } | null = null;
  for (const d of all) {
    if (d.itemId && d.itemId !== item.id) continue;
    if (d.groupId && d.groupId !== item.groupId) continue;
    if ((d.validFrom && String(d.validFrom) > date) || (d.validTo && String(d.validTo) < date)) continue;
    const price = d.kind === "price" ? toCents(d.price) : gross - percentOf(gross, d.percent);
    if (price < gross && (!best || price < best.price)) best = { price, discount: d };
  }
  return best;
}
