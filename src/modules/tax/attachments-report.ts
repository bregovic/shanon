/**
 * Přílohy dokladů za období: přijaté a vydané faktury a ostatní doklady s DPH (deník, daňový doklad k platbě) podle DUZP
 * s počtem příloh — hned je vidět, kde chybí. Soubor = všechny přílohy v jednom PDF (podklady pro účetní nebo kontrolu).
 */
import { fromCents, toCents } from "@/core/money";
import type { DataApi, FileInfo, RecordData } from "@/core/module";
import { defineReport, type ReportDocument, type ReportRunContext } from "@/core/report";
import { accountingCurrencyId } from "@/modules/gl/posting";

interface Item {
  object: string;
  id: string;
  date: string;
  num: string;
  externalNum: string;
  partner: string;
  gross: bigint;
  /** měna částky; prázdné = účetní měna firmy */
  currencyId: unknown;
  files: number;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? "")).slice(0, 10);
const LIMIT = 5000;

async function documents(data: DataApi, p: RecordData, ctx: ReportRunContext): Promise<Item[]> {
  const range = { gte: p.dateFrom, lte: p.dateTo };
  const out: Item[] = [];
  const names = async (ids: unknown[]) => new Map((await data.find("gab.subject", { id: { in: [...new Set(ids.filter(Boolean).map(String))] } }, { take: LIMIT })).map((s) => [String(s.id), String(s.name)]));

  const invoices = async (object: string, partnerObject: string, partnerField: string) => {
    if (ctx.modules && !ctx.modules.has(object.split(".")[0])) return;
    // DUZP; bez něj rozhoduje datum vystavení
    const rows = [...(await data.find(object, { taxDate: range }, { take: LIMIT })), ...(await data.find(object, { taxDate: null, invoiceDate: range }, { take: LIMIT }))];
    const partners = new Map((await data.find(partnerObject, { id: { in: [...new Set(rows.map((r) => String(r[partnerField])))] } }, { take: LIMIT })).map((x) => [String(x.id), x]));
    const subjects = await names([...partners.values()].map((x) => x.subjectId));
    for (const r of rows)
      out.push({
        object,
        id: String(r.id),
        date: iso(r.taxDate ?? r.invoiceDate),
        num: String(r.invoiceNum ?? ""),
        externalNum: String(r.externalNum ?? ""),
        partner: subjects.get(String(partners.get(String(r[partnerField]))?.subjectId)) ?? "",
        gross: toCents(r.amountGross ?? 0),
        currencyId: r.currencyId ?? null,
        files: 0,
      });
  };
  if (p.received) await invoices("ap.invoice", "ap.vendor", "vendorId");
  if (p.issued) await invoices("ar.invoice", "ar.customer", "customerId");

  // doklady s DPH mimo faktury (účtenky v deníku, daňový doklad k přijaté platbě) — podle zdroje daňové transakce
  const directions = [...(p.received ? ["input"] : []), ...(p.issued ? ["output"] : [])];
  const all = directions.length ? (await data.find("tax.trans", { taxDate: range, direction: { in: directions } }, { take: 50000 })).filter((t) => t.sourceObject && t.sourceId) : [];
  const trans = all.filter((t) => !["ap.invoice", "ar.invoice"].includes(String(t.sourceObject)));
  const subjects = await names(trans.map((t) => t.subjectId));
  const bySource = new Map<string, Item>();
  for (const t of trans) {
    const key = `${t.sourceObject}:${t.sourceId}`;
    const it = bySource.get(key);
    const amount = toCents(t.base) + toCents(t.taxFull ?? t.tax);
    if (it) {
      it.gross += amount;
      if (t.documentNum && !it.externalNum.split(", ").includes(String(t.documentNum))) it.externalNum = [it.externalNum, t.documentNum].filter(Boolean).join(", ");
      if (iso(t.taxDate) < it.date) it.date = iso(t.taxDate);
      const name = subjects.get(String(t.subjectId));
      if (name && !it.partner.split(", ").includes(name)) it.partner = [it.partner, name].filter(Boolean).join(", ");
    } else
      bySource.set(key, { object: String(t.sourceObject), id: String(t.sourceId), date: iso(t.taxDate), num: "", externalNum: String(t.documentNum ?? ""), partner: subjects.get(String(t.subjectId)) ?? "", gross: amount, currencyId: null, files: 0 });
  }
  const byObject = new Map<string, Item[]>();
  for (const it of bySource.values()) byObject.set(it.object, [...(byObject.get(it.object) ?? []), it]);
  for (const [object, items] of byObject) {
    const rows = new Map((await data.find(object, { id: { in: items.map((i) => i.id) } }, { take: LIMIT }).catch(() => [] as RecordData[])).map((r) => [String(r.id), r]));
    const field = ctx.titleField?.(object);
    for (const it of items) it.num = String((field && rows.get(it.id)?.[field]) ?? "");
    out.push(...items);
  }
  // jen s DPH: doklad má aspoň jednu daňovou transakci s nenulovou daní (i bez nároku na odpočet)
  const taxed = new Set(all.filter((t) => toCents(t.taxFull ?? t.tax) !== BigInt(0)).map((t) => `${t.sourceObject}:${t.sourceId}`));
  return out.filter((i) => !p.vatOnly || taxed.has(`${i.object}:${i.id}`)).sort((a, b) => a.date.localeCompare(b.date) || a.num.localeCompare(b.num));
}

/** Kódy měn dokladů; bez měny = účetní měna firmy. */
async function currencyOf(data: DataApi, items: Item[], companyId: string | null): Promise<(i: Item) => string> {
  const own = String((await accountingCurrencyId(data, companyId)) ?? "");
  const ids = [...new Set([own, ...items.map((i) => String(i.currencyId ?? ""))].filter(Boolean))];
  const codes = new Map((await data.find("sys.currency", { id: { in: ids } }, { take: 200 })).map((c) => [String(c.id), String(c.code)]));
  return (i) => codes.get(String(i.currencyId ?? own)) ?? "";
}

async function filesOf(data: DataApi, items: Item[]): Promise<Map<string, FileInfo[]>> {
  const files = (await data.files?.({ objects: [...new Set(items.map((i) => i.object))] })) ?? [];
  const map = new Map<string, FileInfo[]>();
  for (const f of files) {
    if (f.internal) continue; // interní podklad se z firmy neposílá
    const key = `${f.objectId}:${f.recordId}`;
    map.set(key, [...(map.get(key) ?? []), f]);
  }
  return map;
}

export const attachmentsReport = defineReport({
  id: "attachments",
  label: "@TAX:AttachmentsReport",
  description: "@TAX:AttachmentsReportDesc",
  requires: ["tax.trans", "ap.invoice", "ar.invoice"],
  params: [
    { name: "dateFrom", label: "@TAX:DateFrom", kind: "date", default: "$prevMonthStart" },
    { name: "dateTo", label: "@TAX:DateTo", kind: "date", default: "$prevMonthEnd" },
    { name: "received", label: "@TAX:AttachmentsReceived", kind: "bool", default: true },
    { name: "issued", label: "@TAX:AttachmentsIssued", kind: "bool", default: false },
    { name: "vatOnly", label: "@TAX:AttachmentsVatOnly", kind: "bool", default: false },
  ],
  async run(data, p, ctx) {
    const items = await documents(data, p, ctx);
    const files = await filesOf(data, items);
    const currency = await currencyOf(data, items, ctx.companyId);
    return {
      columns: [
        { name: "date", label: "@TAX:TaxDate", kind: "string" },
        { name: "num", label: "@TAX:DocumentNum", kind: "string" },
        { name: "externalNum", label: "@TAX:AttachmentsExternal", kind: "string" },
        { name: "partner", label: "@TAX:Partner", kind: "string" },
        { name: "gross", label: "@TAX:AmountGross", kind: "amount" },
        // částka v měně dokladu (jako na příloze), proto bez součtu
        { name: "currency", label: "@SYS:Currency", kind: "string" },
        { name: "files", label: "@TAX:AttachmentsFiles", kind: "string" },
      ],
      rows: items.map((i) => {
        const n = files.get(`${i.object}:${i.id}`)?.length ?? 0;
        // vydaná faktura má vždy vlastní PDF z tisku
        return { date: i.date, num: i.num, externalNum: i.externalNum, partner: i.partner, gross: fromCents(i.gross), currency: currency(i), files: n ? String(n) : i.object === "ar.invoice" ? "PDF" : ctx.t("@TAX:AttachmentsMissing") };
      }),
    };
  },
  files: [
    {
      id: "pdf",
      label: "@TAX:AttachmentsPdf",
      fileName: "prilohy_{od}_{do}",
      async documents(data, p, ctx): Promise<ReportDocument[]> {
        const items = await documents(data, p, ctx);
        const files = await filesOf(data, items);
        const currency = await currencyOf(data, items, ctx.companyId);
        return items.map((i) => ({
          date: i.date,
          num: i.num,
          externalNum: i.externalNum,
          partner: i.partner,
          gross: fromCents(i.gross),
          currency: currency(i),
          files: files.get(`${i.object}:${i.id}`) ?? [],
          print: i.object === "ar.invoice" ? { object: i.object, id: i.id } : undefined,
        }));
      },
    },
  ],
});
