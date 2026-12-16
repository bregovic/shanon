/**
 * Export zápisů hlavní knihy do Microsoft Dynamics AX 2012.
 *
 * Nadace účtuje v Shanonu, do AX se posílají jen soubory. Sestava dává dvě CSV pro tamní importní
 * třídy (zdroj pravdy je jejich kód, složka „Třídy“ u zákazníka):
 *  • `ImportCsv_DimFinancialTag` — hodnoty vlastní finanční dimenze: hodnota; popis
 *    (název dimenze se vybírá v dialogu AX, v souboru není),
 *  • `ImportCsv_JournalLines` — řádky deníku hlavní knihy: 26 pevných sloupců a za nimi sloupce
 *    dimenzí účtu (deník a jeho název se vybírají v dialogu AX).
 *
 * Texty „Hlavní kniha“, pořadí sloupců, oddělovač `;` i kódování Windows-1250 jsou součástí formátu
 * AX, ne popisky aplikace — nepřekládají se. Počet sloupců dimenzí a pozici dimenze partnera v AX
 * nelze z Shanonu zjistit, proto jsou to parametry sestavy.
 */
import { fromCents, toCents } from "@/core/money";
import type { DataApi, RecordData } from "@/core/module";
import { defineReport } from "@/core/report";
import { activeDimensions, dimField } from "@/modules/gl/dimensions";

/** druh účtu v AX (`#define.TypUctuHK`) */
const AX_LEDGER = "Hlavní kniha";

/** názvy pevných sloupců řádku deníku, jak je má importní třída AX (volitelný řádek hlavičky) */
const AX_JOURNAL_HEADER = [
  "Datum transakce",
  "Typ účtu",
  "Účet",
  "Popis transakce",
  "Párovací znak",
  "Platební reference",
  "Datum splatnosti",
  "Měna transakce",
  "Částka MD v měně transakce",
  "Částka D v měně transakce",
  "Částka MD v měně společnosti",
  "Částka D v měně společnosti",
  "Účetní profil účtu",
  "Typ protiúčtu",
  "Protiúčet",
  "Účetní profil protiúčtu",
  "Číslo dokladu",
  "Číslo faktury",
  "Zálohový doklad",
  "Skupina DPH",
  "Skupina DPH položky",
  "Kód DPH",
  "Směr DPH",
  "Základ DPH v měně transakce",
  "Skutečná částka DPH",
  "DUZP",
];

/** DD.MM.RRRR — AX čte datum jako den.měsíc.rok (`str2Date(…, 123)`) */
const axDate = (iso: unknown) => {
  const s = String(iso ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : "";
};

/** částka s desetinnou čárkou a bez oddělovače tisíců (AX si čárku převede, Excel ji přečte) */
const axAmount = (cents: bigint) => (cents === BigInt(0) ? "" : fromCents(cents).replace(".", ","));

const num = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(String(v ?? "").trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

interface Ctx {
  /** pozice dimenze partnera v `dim1…dim6` Shanonu */
  partnerSlot: number | null;
  partnerNames: Map<string, string>;
  trans: RecordData[];
  accountNum: Map<string, string>;
  voucherNum: Map<string, string>;
  currencyCode: Map<string, string>;
}

/** Zápisy období a číselníky k nim — hromadně, žádné čtení v cyklu. */
async function load(data: DataApi, p: RecordData): Promise<Ctx> {
  const dims = await activeDimensions(data);
  const partner = dims.find((d) => d.id === String(p.dimensionId ?? "")) ?? dims.find((d) => d.source === "subject") ?? null;
  const trans = await data.find(
    "gl.trans",
    { date: { gte: String(p.dateFrom), lte: String(p.dateTo) } },
    { take: 200000, orderBy: { date: "asc" } },
  );
  const ids = (field: string) => [...new Set(trans.map((t) => String(t[field] ?? "")).filter(Boolean))];
  const accounts = await data.find("gl.account", {}, { take: 10000 });
  const voucherIds = ids("voucherId");
  const vouchers = voucherIds.length ? await data.find("gl.voucher", { id: { in: voucherIds } }, { take: 200000 }) : [];
  const currencyIds = ids("currencyId");
  const currencies = currencyIds.length ? await data.find("sys.currency", { id: { in: currencyIds } }, { take: 200 }) : [];
  const values = partner ? await data.find("gl.dimensionValue", { dimensionId: partner.id }, { take: 20000 }) : [];
  return {
    partnerSlot: partner?.slot ?? null,
    partnerNames: new Map(values.map((v) => [String(v.code), String(v.name ?? "")])),
    trans,
    accountNum: new Map(accounts.map((a) => [String(a.id), String(a.accountNum)])),
    voucherNum: new Map(vouchers.map((v) => [String(v.id), String(v.voucherNum ?? "")])),
    currencyCode: new Map(currencies.map((c) => [String(c.id), String(c.code ?? "")])),
  };
}

/** Hodnota dimenze partnera na zápisu. */
const partnerOf = (c: Ctx, t: RecordData) => (c.partnerSlot ? String(t[dimField(c.partnerSlot)] ?? "") : "");

export const axExport = defineReport({
  id: "axExport",
  label: "@XDAR:AxExport",
  description: "@XDAR:AxExportDesc",
  requires: ["gl.trans", "gl.account", "gl.dimensionValue"],
  params: [
    { name: "dateFrom", label: "@GL:DateFrom", kind: "date", default: "$yearStart" },
    { name: "dateTo", label: "@GL:DateTo", kind: "date", default: "$today" },
    { name: "dimensionId", label: "@XDAR:AxPartnerDim", kind: "ref", refObject: "gl.dimension" },
    { name: "axDimCount", label: "@XDAR:AxDimCount", kind: "text", default: "4" },
    { name: "axPartnerCol", label: "@XDAR:AxPartnerCol", kind: "text", default: "1" },
    { name: "axHeader", label: "@XDAR:AxHeader", kind: "bool", default: false },
  ],
  async run(data, p) {
    const c = await load(data, p);
    const rows = c.trans.map((t) => {
      const cents = toCents(t.amount);
      return {
        date: String(t.date),
        voucher: c.voucherNum.get(String(t.voucherId)) ?? "",
        account: c.accountNum.get(String(t.accountId)) ?? "",
        partner: partnerOf(c, t),
        debit: cents > BigInt(0) ? fromCents(cents) : "",
        credit: cents < BigInt(0) ? fromCents(-cents) : "",
        text: String(t.text ?? ""),
      };
    });
    return {
      columns: [
        { name: "date", label: "@SYS:Date", kind: "string" },
        { name: "voucher", label: "@GL:Voucher", kind: "string" },
        { name: "account", label: "@GL:Account", kind: "string" },
        { name: "partner", label: "@XDAR:AxPartnerDim", kind: "string" },
        { name: "debit", label: "@GL:Debit", kind: "amount", total: true },
        { name: "credit", label: "@GL:Credit", kind: "amount", total: true },
        { name: "text", label: "@SYS:Description", kind: "string" },
      ],
      rows,
    };
  },
  files: [
    {
      id: "partners",
      label: "@XDAR:AxFilePartners",
      fileName: "AX-dimenze-partner-{od}-{do}",
      charset: "cp1250",
      async build(data, p) {
        const c = await load(data, p);
        // jen hodnoty, které jsou v zápisech období — AX si je má založit dřív, než přijdou řádky deníku
        const used = [...new Set(c.trans.map((t) => partnerOf(c, t)).filter(Boolean))].sort();
        const rows = used.map((v) => [v, c.partnerNames.get(v) ?? ""]);
        return p.axHeader ? [["Hodnota", "Popis"], ...rows] : rows;
      },
    },
    {
      id: "journal",
      label: "@XDAR:AxFileJournal",
      fileName: "AX-denik-{od}-{do}",
      charset: "cp1250",
      async build(data, p) {
        const c = await load(data, p);
        const dimCount = num(p.axDimCount, 0, 20, 4);
        const partnerCol = num(p.axPartnerCol, 1, Math.max(dimCount, 1), 1);
        const rows = c.trans.map((t) => {
          const cents = toCents(t.amount);
          const cur = c.currencyCode.get(String(t.currencyId ?? "")) ?? "";
          const curCents = t.amountCur ? toCents(t.amountCur) : cents;
          const dimCols = Array.from({ length: dimCount }, (_, i) => (i + 1 === partnerCol ? partnerOf(c, t) : ""));
          return [
            axDate(t.date), // Datum transakce
            AX_LEDGER, // Typ účtu
            c.accountNum.get(String(t.accountId)) ?? "", // Účet
            String(t.text ?? ""), // Popis transakce
            "", // Párovací znak
            "", // Platební reference
            "", // Datum splatnosti
            cur, // Měna transakce
            curCents > BigInt(0) ? axAmount(curCents) : "", // Částka MD v měně transakce
            curCents < BigInt(0) ? axAmount(-curCents) : "", // Částka D v měně transakce
            cents > BigInt(0) ? axAmount(cents) : "", // Částka MD v měně společnosti
            cents < BigInt(0) ? axAmount(-cents) : "", // Částka D v měně společnosti
            "", // Účetní profil účtu
            "", // Typ protiúčtu
            "", // Protiúčet
            "", // Účetní profil protiúčtu
            c.voucherNum.get(String(t.voucherId)) ?? "", // Číslo dokladu
            "", // Číslo faktury
            "", // Zálohový doklad
            "", // Skupina DPH
            "", // Skupina DPH položky
            "", // Kód DPH
            "", // Směr DPH
            "", // Základ DPH v měně transakce
            "", // Skutečná částka DPH
            "", // DUZP
            ...dimCols,
          ];
        });
        if (!p.axHeader) return rows;
        const head = [...AX_JOURNAL_HEADER, ...Array.from({ length: dimCount }, (_, i) => `Dimenze ${i + 1}`)];
        return [head, ...rows];
      },
    },
  ],
});

/** počet pevných sloupců řádku deníku (před sloupci dimenzí) — hlídá test */
export const AX_FIXED_COLUMNS = AX_JOURNAL_HEADER.length;
