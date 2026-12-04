/**
 * Výpočet odpisů a stavu karet majetku.
 *
 * Stav knihy karty (`fa.book`) = počáteční stav + součet pohybů (`fa.trans`) — přepočet je idempotentní, pohyby jsou
 * jediný zdroj pravdy. Seskupovací karty (areál) sčítají hodnoty přímých podřízených (ty už mají součet svých).
 *
 * Účetní kniha — lineárně měsíčně: cíl oprávek k měsíci = (cena − zbytková hodnota) × uplynulé měsíce / doba,
 * odpis = cíl − dosavadní oprávky (technické zhodnocení se tak dorovná v prvním dalším běhu).
 * Daňová kniha — ročně (§ 31 a 32 ZDP), zaokrouhleno na celé koruny nahoru:
 *  - rovnoměrně: 1. rok cena × sazba 1. roku, další roky × sazba dalších let, po technickém zhodnocení × zvýšená sazba;
 *  - zrychleně: 1. rok cena / koef. 1. roku, další roky 2 × ZC / (koef. − počet let odepsaných),
 *    po technickém zhodnocení 2 × ZC / (koef. zvýšené ZC − počet let).
 * Odpis nikdy nepřesáhne zůstatkovou cenu.
 */
import { fromCents, percentOf, roundCents, toCents } from "@/core/money";
import type { DataApi, RecordData } from "@/core/module";

const zero = BigInt(0);
const ADD = new Set(["acquisition", "improvement"]);

/** Počet měsíců od měsíce `from` do měsíce `to` včetně (2026-01 → 2026-03 = 3). */
export function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

/** První den následujícího měsíce. */
function nextMonth(date: string): string {
  const [y, m] = date.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** Začátek odpisů v knize: zadané datum, jinak zařazení (účetní kniha podle parametru od dalšího měsíce). */
export function depreciationStart(book: RecordData, asset: RecordData, nextMonthStart: boolean, accounting: boolean): string | null {
  if (book.startDate) return String(book.startDate);
  if (!asset.inServiceDate) return null;
  return accounting && nextMonthStart ? nextMonth(String(asset.inServiceDate)) : String(asset.inServiceDate);
}

/** Účetní lineární odpis za období končící `dateTo` (haléře). */
export function linearAmount(book: RecordData, start: string, dateTo: string): { amount: bigint; months: number } {
  const life = Number(book.lifeMonths ?? 0);
  const net = toCents(book.cost) - toCents(book.accumulated);
  if (!(life > 0) || net <= zero || start > dateTo) return { amount: zero, months: 0 };
  const base = toCents(book.cost) - toCents(book.salvage ?? 0);
  const elapsed = Math.min(life, monthsBetween(start, dateTo));
  const target = (base * BigInt(elapsed)) / BigInt(life);
  let amount = target - toCents(book.accumulated);
  if (amount > net - toCents(book.salvage ?? 0)) amount = net - toCents(book.salvage ?? 0);
  const done = book.depreciatedTo && String(book.depreciatedTo) >= start ? monthsBetween(start, String(book.depreciatedTo)) : 0;
  return { amount: amount > zero ? amount : zero, months: Math.max(0, elapsed - done) };
}

/** Daňový roční odpis (haléře, zaokrouhleno na koruny nahoru). `yearsDone` = už uplatněné roky. */
export function taxAmount(book: RecordData, group: RecordData | null, method: string): bigint {
  if (!group) return zero;
  const cost = toCents(book.cost);
  const net = cost - toCents(book.accumulated);
  if (net <= zero) return zero;
  const n = Number(book.yearsDone ?? 0);
  const increased = !!book.increased;
  let amount: bigint;
  if (method === "accelerated") {
    if (n === 0 && !increased) amount = cost / BigInt(Math.max(1, Number(group.accFirst ?? 1)));
    else {
      const k = Number((increased ? group.accIncreased : group.accNext) ?? 1) - n;
      amount = k <= 1 ? net : (BigInt(2) * net) / BigInt(k);
    }
  } else {
    const rate = increased ? group.straightIncreased : n === 0 ? group.straightFirst : group.straightNext;
    amount = percentOf(cost, rate ?? 0);
  }
  amount = roundCents(amount, 1, "up");
  return amount > net ? net : amount;
}

/** Hodnoty knihy z počátečního stavu a pohybů. */
export function bookValues(book: RecordData, trans: RecordData[], inServiceDate: unknown) {
  let cost = toCents(book.openingCost ?? 0);
  let accumulated = toCents(book.openingAccum ?? 0);
  let depreciatedTo: string | null = null;
  const years = new Set<string>();
  let increased = false;
  let disposed = false;
  for (const t of trans) {
    const a = toCents(t.amount ?? 0);
    if (ADD.has(String(t.type))) {
      cost += a;
      if (t.type === "improvement" && inServiceDate && String(t.date) >= String(inServiceDate)) increased = true;
    } else if (t.type === "depreciation") {
      accumulated += a;
      if (a !== zero) years.add(String(t.date).slice(0, 4));
      if (!depreciatedTo || String(t.date) > depreciatedTo) depreciatedTo = String(t.date);
    } else if (t.type === "disposal") disposed = true;
  }
  return { cost, accumulated, net: disposed ? zero : cost - accumulated, depreciatedTo, years: years.size + Number(book.openingYears ?? 0), increased };
}

/**
 * Přepočet karet: knihy z pohybů, souhrnné hodnoty karty a součty nadřízených seskupení.
 * Načte pohyby všech karet najednou (žádný dotaz v cyklu přes karty).
 */
export async function recalcAssets(data: DataApi, assetIds: string[]): Promise<void> {
  // uložení knihy z přepočtu vyvolá přepočet karty znovu — karta, která se právě přepočítává, se přeskočí
  const ids = [...new Set(assetIds.filter(Boolean))].filter((id) => !busy.has(id));
  if (!ids.length) return;
  ids.forEach((id) => busy.add(id));
  try {
    await recalc(data, ids);
  } finally {
    ids.forEach((id) => busy.delete(id));
  }
}

const busy = new Set<string>();

async function recalc(data: DataApi, ids: string[]): Promise<void> {
  const [assets, books, defs, trans] = await Promise.all([
    data.find("fa.asset", { id: { in: ids } }, { take: ids.length }),
    data.find("fa.book", { assetId: { in: ids } }, { take: ids.length * 10 }),
    data.find("fa.bookDef", {}, { take: 50 }),
    data.find("fa.trans", { assetId: { in: ids } }, { take: 500000, orderBy: { date: "asc" } }),
  ]);
  const kindOf = new Map(defs.map((d) => [String(d.id), d]));
  const parents = new Set<string>();
  for (const a of assets) {
    const own = trans.filter((t) => t.assetId === a.id);
    const ownBooks = books.filter((b) => b.assetId === a.id);
    let acc: ReturnType<typeof bookValues> | null = null;
    let tax: ReturnType<typeof bookValues> | null = null;
    for (const b of ownBooks) {
      const v = bookValues(b, own.filter((t) => t.bookDefId === b.bookDefId), a.inServiceDate);
      await data.update("fa.book", String(b.id), {
        cost: fromCents(v.cost),
        accumulated: fromCents(v.accumulated),
        netValue: fromCents(v.net),
        depreciatedTo: v.depreciatedTo,
        yearsDone: v.years,
        increased: v.increased,
      });
      const kind = kindOf.get(String(b.bookDefId))?.kind;
      if (kind === "accounting" && !acc) acc = v;
      if (kind === "tax" && !tax) tax = v;
    }
    // karta bez knih (osobní majetek): cena z pohybů mimo knihy
    const bookless = bookValues({}, own.filter((t) => !t.bookDefId), a.inServiceDate);
    const main = acc ?? tax ?? bookless;
    const costs = own.filter((t) => t.type === "cost").reduce((s, t) => s + toCents(t.amount ?? 0), zero);
    await data.update("fa.asset", String(a.id), {
      cost: fromCents(main.cost),
      accumulated: fromCents(main.accumulated),
      netValue: fromCents(main.net),
      taxNetValue: tax ? fromCents(tax.net) : null,
      costsTotal: fromCents(costs),
    });
    if (a.parentId) parents.add(String(a.parentId));
  }
  if (parents.size) await sumGroups(data, [...parents]);
}

/** Seskupení: hodnoty = součet přímých podřízených (a výš po stromu). */
async function sumGroups(data: DataApi, groupIds: string[], depth = 0): Promise<void> {
  if (!groupIds.length || depth > 20) return;
  const [groups, children] = await Promise.all([
    data.find("fa.asset", { id: { in: groupIds } }, { take: groupIds.length }),
    data.find("fa.asset", { parentId: { in: groupIds } }, { take: 100000 }),
  ]);
  const up = new Set<string>();
  for (const g of groups) {
    if (g.kind !== "group") continue;
    const kids = children.filter((c) => c.parentId === g.id);
    const sum = (f: string) => fromCents(kids.reduce((s, c) => s + toCents(c[f] ?? 0), zero));
    await data.update("fa.asset", String(g.id), { cost: sum("cost"), accumulated: sum("accumulated"), netValue: sum("netValue"), taxNetValue: sum("taxNetValue"), costsTotal: sum("costsTotal") });
    if (g.parentId) up.add(String(g.parentId));
  }
  await sumGroups(data, [...up], depth + 1);
}
