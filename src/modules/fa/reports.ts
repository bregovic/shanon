/** Sestavy majetku: stav karet ke dni podle stromu a porovnání účetních a daňových odpisů v roce. */
import { fromCents, toCents } from "@/core/money";
import type { DataApi, RecordData } from "@/core/module";
import { defineReport } from "@/core/report";
import { bookValues } from "./depreciation";

const zero = BigInt(0);

/** Karty ve stromovém pořadí (nadřízená, pak podřízené) s úrovní zanoření. */
function treeOrder(assets: RecordData[]): { a: RecordData; depth: number }[] {
  const ids = new Set(assets.map((a) => String(a.id)));
  const kids = new Map<string, RecordData[]>();
  for (const a of assets) {
    const p = a.parentId && ids.has(String(a.parentId)) ? String(a.parentId) : "";
    kids.set(p, [...(kids.get(p) ?? []), a]);
  }
  const out: { a: RecordData; depth: number }[] = [];
  const walk = (p: string, depth: number) => {
    for (const a of (kids.get(p) ?? []).sort((x, y) => String(x.assetNum).localeCompare(String(y.assetNum)))) {
      out.push({ a, depth });
      if (depth < 20) walk(String(a.id), depth + 1);
    }
  };
  walk("", 0);
  return out;
}

/** Hodnoty knih všech karet ke dni (pohyby do data včetně). */
async function valuesAt(data: DataApi, bookDefIds: string[], date: string) {
  const [books, trans] = await Promise.all([
    data.find("fa.book", { bookDefId: { in: bookDefIds } }, { take: 100000 }),
    data.find("fa.trans", { bookDefId: { in: bookDefIds }, date: { lte: date } }, { take: 1000000 }),
  ]);
  const byKey = new Map<string, RecordData[]>();
  for (const t of trans) {
    const k = `${t.assetId}|${t.bookDefId}`;
    byKey.set(k, [...(byKey.get(k) ?? []), t]);
  }
  return { books, trans, byKey };
}

export const assetRegister = defineReport({
  id: "assetRegister",
  label: "@FA:AssetRegister",
  description: "@FA:AssetRegisterDesc",
  requires: ["fa.asset", "fa.book", "fa.trans"],
  params: [
    { name: "bookDefId", label: "@FA:ReportBook", kind: "ref", refObject: "fa.bookDef" },
    { name: "dateTo", label: "@FA:ReportDate", kind: "date", default: "$today" },
  ],
  async run(data, p, { t }) {
    const columns = [
      { name: "assetNum", label: "@FA:AssetNum", kind: "string" as const },
      { name: "name", label: "@SYS:Name", kind: "string" as const },
      { name: "regime", label: "@FA:Regime", kind: "string" as const },
      { name: "status", label: "@SYS:Status", kind: "string" as const },
      { name: "inService", label: "@FA:InServiceDate", kind: "string" as const },
      { name: "cost", label: "@FA:Cost", kind: "amount" as const, total: true },
      { name: "accumulated", label: "@FA:Accumulated", kind: "amount" as const, total: true },
      { name: "net", label: "@FA:NetValue", kind: "amount" as const, total: true },
    ];
    const defs = await data.find("fa.bookDef", {}, { take: 50, orderBy: { code: "asc" } });
    const def = defs.find((d) => d.id === p.bookDefId) ?? defs.find((d) => d.postsToGl) ?? defs[0];
    const date = String(p.dateTo);
    const assets = (await data.find("fa.asset", {}, { take: 100000 })).filter((a) => !a.acquisitionDate || String(a.acquisitionDate) <= date);
    const { books, byKey } = def ? await valuesAt(data, [String(def.id)], date) : { books: [], byKey: new Map() };
    const bookOf = new Map(books.map((b) => [String(b.assetId), b]));
    const regime: Record<string, string> = { company: t("@FA:RegCompany"), personalTax: t("@FA:RegPersonalTax"), personal: t("@FA:RegPersonal") };
    const status: Record<string, string> = { acquiring: t("@FA:StAcquiring"), inUse: t("@FA:StInUse"), disposed: t("@FA:StDisposed") };
    const rows: RecordData[] = [];
    for (const { a, depth } of treeOrder(assets)) {
      const b = bookOf.get(String(a.id));
      const v = b ? bookValues(b, byKey.get(`${a.id}|${def!.id}`) ?? [], a.inServiceDate) : null;
      // vyřazené k datu sestavy: bez hodnoty
      const gone = a.disposalDate && String(a.disposalDate) <= date;
      rows.push({
        assetNum: `${"  ".repeat(depth)}${a.assetNum}`,
        name: a.name,
        regime: regime[String(a.regime)] ?? "",
        status: gone ? status.disposed : a.inServiceDate && String(a.inServiceDate) <= date ? status.inUse : status.acquiring,
        inService: a.inServiceDate ?? "",
        cost: v && !gone ? fromCents(v.cost) : null,
        accumulated: v && !gone ? fromCents(v.accumulated) : null,
        net: v && !gone ? fromCents(v.net) : null,
        _level: a.kind === "group" ? 1 : undefined,
      });
    }
    return { columns, rows };
  },
});

export const bookCompare = defineReport({
  id: "bookCompare",
  label: "@FA:BookCompare",
  description: "@FA:BookCompareDesc",
  requires: ["fa.asset", "fa.book", "fa.trans"],
  params: [{ name: "dateTo", label: "@FA:ReportDate", kind: "date", default: "$today" }],
  async run(data, p) {
    const columns = [
      { name: "assetNum", label: "@FA:AssetNum", kind: "string" as const },
      { name: "name", label: "@SYS:Name", kind: "string" as const },
      { name: "depAcc", label: "@FA:DepAcc", kind: "amount" as const, total: true },
      { name: "depTax", label: "@FA:DepTax", kind: "amount" as const, total: true },
      { name: "netAcc", label: "@FA:NetAcc", kind: "amount" as const, total: true },
      { name: "netTax", label: "@FA:NetTax", kind: "amount" as const, total: true },
      { name: "diff", label: "@FA:Diff", kind: "amount" as const, total: true },
    ];
    const date = String(p.dateTo);
    const yearStart = `${date.slice(0, 4)}-01-01`;
    const defs = await data.find("fa.bookDef", {}, { take: 50 });
    const acc = defs.find((d) => d.kind === "accounting" && d.postsToGl) ?? defs.find((d) => d.kind === "accounting");
    const tax = defs.find((d) => d.kind === "tax");
    if (!acc || !tax) return { columns, rows: [] };
    const { books, trans, byKey } = await valuesAt(data, [String(acc.id), String(tax.id)], date);
    const assetIds = [...new Set(books.map((b) => String(b.assetId)))];
    const assets = assetIds.length ? await data.find("fa.asset", { id: { in: assetIds } }, { take: assetIds.length, orderBy: { assetNum: "asc" } }) : [];
    const yearDep = (assetId: unknown, defId: unknown) =>
      trans.filter((x) => x.assetId === assetId && x.bookDefId === defId && x.type === "depreciation" && String(x.date) >= yearStart).reduce((s, x) => s + toCents(x.amount), zero);
    const rows: RecordData[] = [];
    for (const a of assets) {
      const net = (defId: unknown) => {
        const b = books.find((x) => x.assetId === a.id && x.bookDefId === defId);
        return b ? bookValues(b, byKey.get(`${a.id}|${defId}`) ?? [], a.inServiceDate).net : zero;
      };
      const [na, nt] = [net(acc.id), net(tax.id)];
      rows.push({ assetNum: a.assetNum, name: a.name, depAcc: fromCents(yearDep(a.id, acc.id)), depTax: fromCents(yearDep(a.id, tax.id)), netAcc: fromCents(na), netTax: fromCents(nt), diff: fromCents(na - nt) });
    }
    return { columns, rows };
  },
});
