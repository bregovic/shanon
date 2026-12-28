/**
 * Duplicita dokladu ke zpracování. Stejné číslo u téhož dodavatele nestačí: z druhé fotky se číslo přečte jinak
 * („2026110900663“ × „2026-1109-00663“), nebo vůbec, a doklad převzatý z jiného systému má číslo vlastní.
 *
 *  1. stejný soubor (otisk obsahu) už v Dokladech ke zpracování je,
 *  2. přijatá faktura téhož dodavatele se stejným číslem (bez pomlček, mezer a úvodních nul), nebo se stejnou částkou
 *     i datem; u jiného dodavatele jen se stejným číslem, nebo když dodavatel nemá IČO ani DIČ (neurčený),
 *  3. dřívější doklad ke zpracování od stejné firmy (i ten, co se zalistoval na zaměstnance).
 *
 * Nález = výhrada (Ke kontrole), nic se nezakazuje: dva stejné nákupy v jeden den jde zalistovat ručně.
 */
import { fromCents, toCents } from "@/core/money";
import type { DataApi, RecordData } from "@/core/module";

type T = (label: string, params?: Record<string, string>) => string;

/** Číslo dokladu k porovnání: jen písmena a číslice, bez úvodních nul. */
export const numKey = (v: unknown): string => String(v ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^0+/, "");

const day = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v ?? "")).slice(0, 10);
const TOLERANCE = BigInt(100); // 1 Kč: na účtence zaokrouhleno, v agendě přesně

/** Stejný doklad? Obě čísla známá a stejná; jinak stejný den (částka už sedí). */
function sameDoc(doc: RecordData, num: unknown, dates: unknown[]): boolean {
  const a = numKey(doc.docNumber);
  const b = numKey(num);
  if (a && a === b) return true;
  // ISDOC má číslo přesné: dva různé doklady za stejnou částku v jeden den nejsou duplicita
  if (a && b && !doc.connectionId) return false;
  const mine = [day(doc.issueDate), day(doc.taxDate)].filter(Boolean);
  return dates.map(day).some((d) => d && mine.includes(d));
}

/** Výhrada s odkazem na nalezený doklad, nebo null. `partnerId` = dodavatel, na kterého se doklad zalistuje. */
export async function findDuplicate(data: DataApi, doc: RecordData, partnerId: string | null, t: T): Promise<string | null> {
  const alive = { in: ["new", "processing", "attention", "ready", "listed"] };
  // id je časové (UUID v7): výhradu dostane jen pozdější z dvojice
  const earlier = (rows: RecordData[]) => rows.filter((r) => String(r.id) < String(doc.id));
  const name = (r: RecordData) => [r.docNum, r.resultTitle].filter(Boolean).join(" → ");

  if (doc.fileHash) {
    const [same] = earlier(await data.find("int.document", { fileHash: doc.fileHash, status: alive }, { take: 20 }));
    if (same) return t("@INT:DocDupFile", { doc: name(same) });
  }
  const gross = doc.amountGross === null || doc.amountGross === undefined ? null : toCents(doc.amountGross);
  if (doc.target !== "apInvoice") return null;

  // přesně stejné číslo u téhož dodavatele (bez ohledu na částku)
  if (partnerId && doc.docNumber) {
    const [same] = await data.find("ap.invoice", { vendorId: partnerId, externalNum: String(doc.docNumber) }, { take: 1 });
    if (same) return t("@INT:DocDuplicate", { num: String(doc.docNumber) });
  }
  if (gross === null || gross === BigInt(0)) return null;
  const amountGross = { gte: fromCents(gross - TOLERANCE), lte: fromCents(gross + TOLERANCE) };

  const invoices = await data.find("ap.invoice", { amountGross }, { take: 500, orderBy: { invoiceDate: "desc" } });
  const own = invoices.find((i) => partnerId && i.vendorId === partnerId && sameDoc(doc, i.externalNum, [i.invoiceDate, i.taxDate]));
  if (own) return t("@INT:DocDupSimilar", { doc: String(own.invoiceNum) });
  const others = invoices.filter((i) => i.vendorId !== partnerId && sameDoc(doc, i.externalNum, [i.invoiceDate, i.taxDate]));
  if (others.length) {
    const key = numKey(doc.docNumber);
    const byNum = others.find((i) => key && numKey(i.externalNum) === key);
    if (byNum) return t("@INT:DocDupSimilar", { doc: String(byNum.invoiceNum) });
    // neurčený dodavatel (bez IČO i DIČ): může to být tatáž účtenka
    const vendors = await data.find("ap.vendor", { id: { in: [...new Set(others.map((i) => String(i.vendorId)))] } }, { take: 500 });
    const subjects = new Map((await data.find("gab.subject", { id: { in: vendors.map((v) => String(v.subjectId)) } }, { take: 500 })).map((x) => [String(x.id), x]));
    const unknown = new Set(vendors.filter((v) => !subjects.get(String(v.subjectId))?.regNo && !subjects.get(String(v.subjectId))?.vatId).map((v) => String(v.id)));
    const hit = !partnerId ? others[0] : others.find((i) => unknown.has(String(i.vendorId)));
    if (hit) return t("@INT:DocDupSimilar", { doc: String(hit.invoiceNum) });
  }

  // doklady ke zpracování: ještě nezalistované, nebo zalistované na zaměstnance / účastníka akce
  const firm = (r: RecordData) => [r.regNo, r.vatId && String(r.vatId).replace(/^[A-Z]{2}/, ""), String(r.partnerName ?? "").trim().toLowerCase()].filter(Boolean).map(String);
  const mine = new Set(firm(doc));
  const docs = earlier(await data.find("int.document", { amountGross, status: alive }, { take: 500, orderBy: { docNum: "desc" } }));
  const pending = docs.find((d) => firm(d).some((x) => mine.has(x)) && sameDoc(doc, d.docNumber, [d.issueDate, d.taxDate]));
  return pending ? t("@INT:DocDupSimilar", { doc: name(pending) }) : null;
}
