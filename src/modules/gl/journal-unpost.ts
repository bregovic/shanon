/**
 * Zrušit zaúčtování deníku (jen superuživatel): doklady HK, zápisy salda a DPH deníku se smažou, úhrady faktur
 * z vyrovnání se vrátí (faktura zase k úhradě), deník je znovu koncept s původními vyrovnáními — jde opravit,
 * zaúčtovat znovu nebo smazat. Odmítne uzavřené období, podané přiznání DPH, úhradu zálohy / smlouvy, úhradu
 * spárovanou samočinně podle VS (nevíme jistě kterou) a položku deníku, kterou mezitím uhradil jiný doklad.
 */
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type RecordData } from "@/core/module";
import { assertOpenPeriod } from "./posting";
import { refreshSettleStatus } from "./settlement";

const zero = BigInt(0);
const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? "")).slice(0, 10);
const T = { customer: { trans: "ar.trans", field: "customerTransId", invoice: "ar.invoice" }, vendor: { trans: "ap.trans", field: "vendorTransId", invoice: "ap.invoice" } } as const;

/** odpovědi na moduly, které firma nemá */
const safeFind = (data: DataApi, o: string, w: Record<string, unknown>, take = 1000) => data.find(o, w, { take }).catch(() => [] as RecordData[]);

export async function unpostJournal(data: DataApi, journal: RecordData): Promise<{ vouchers: string[] }> {
  if (journal.status !== "posted") throw new UserError("@SYS:Locked");
  const jid = String(journal.id);
  const num = String(journal.journalNum ?? "");
  const vouchers = await data.find("gl.voucher", { sourceObject: "gl.journal", sourceId: jid }, { take: 1000 });
  const vIds = vouchers.map((v) => String(v.id));
  for (const v of vouchers) await assertOpenPeriod(data, day(v.date));
  // DPH v podaném přiznání
  const taxes = vIds.length ? await safeFind(data, "tax.trans", { voucherId: { in: vIds } }, 5000) : [];
  for (const t of taxes) {
    const d = day(t.taxDate);
    const year = Number(d.slice(0, 4));
    const month = Number(d.slice(5, 7));
    const filed = await safeFind(data, "tax.return", { year, status: "filed" }, 100);
    if (filed.some((r) => Number(r.month) === month || (!r.month && Number(r.quarter) === Math.ceil(month / 3))))
      throw new UserError("@GL:UnpostFiled", { journal: num, period: `${String(month).padStart(2, "0")}/${year}` });
  }
  const sets = await safeFind(data, "gl.journalSettlement", { journalId: jid }, 5000);
  if (sets.some((s) => s.settleKind === "advance" || s.settleKind === "agreement")) throw new UserError("@GL:UnpostAdvance", { journal: num });
  const settledKinds = new Set(sets.map((s) => String(s.partnerType)));
  const own = {
    customer: vIds.length ? await safeFind(data, "ar.trans", { voucherId: { in: vIds } }) : [],
    vendor: vIds.length ? await safeFind(data, "ap.trans", { voucherId: { in: vIds } }) : [],
  };
  for (const kind of ["customer", "vendor"] as const) {
    const t = T[kind];
    for (const tr of own[kind]) {
      // úhrada bez vyrovnání s VS: spárovaná samočinně, kterou fakturu uhradila, se neví jistě
      if (tr.kind === "payment" && tr.vs && !settledKinds.has(kind)) {
        const pid = kind === "customer" ? "customerId" : "vendorId";
        const hit = await data.find(t.trans, { [pid]: tr[pid], kind: "invoice", vs: tr.vs, paidAmount: { not: "0" } }, { take: 1 });
        if (hit.length) throw new UserError("@GL:UnpostAutoMatch", { journal: num, vs: String(tr.vs) });
      }
      // položka deníku (vrácení, zápočet), kterou mezitím vyrovnal jiný doklad
      if (tr.kind === "invoice") {
        const other = (await safeFind(data, "gl.journalSettlement", { [t.field]: String(tr.id) }, 50)).filter((s) => String(s.journalId) !== jid);
        if (other.length || (toCents(tr.paidAmount ?? 0) !== zero && !settledKinds.has(kind))) throw new UserError("@GL:UnpostPaidLater", { journal: num });
      }
    }
  }

  // úhrady faktur z vyrovnání zpět
  for (const s of sets) {
    const t = T[s.partnerType as "customer" | "vendor"];
    const tr = await data.get(t.trans, String(s[t.field] ?? ""));
    if (!tr) continue;
    let paid = toCents(tr.paidAmount ?? 0) - toCents(s.amount ?? 0);
    const total = toCents(tr.amountCur ?? tr.amount ?? 0);
    if (total >= zero ? paid < zero : paid > zero) paid = zero;
    await data.update(t.trans, String(tr.id), { paidAmount: fromCents(paid), closed: total >= zero ? paid >= total && total !== zero : paid <= total });
    if (!tr.invoiceId) continue;
    const inv = await data.get(t.invoice, String(tr.invoiceId));
    if (!inv) continue;
    const patch: RecordData = { paidAmount: fromCents(paid) };
    // přijatá faktura: stav úhrady jako při zalistování (zaplatil zaměstnanec / k úhradě)
    if (s.partnerType === "vendor" && inv.paymentState === "paid") {
      const [doc] = await safeFind(data, "int.document", { resultObject: "ap.invoice", resultId: String(inv.id) }, 1);
      patch.paymentState = doc?.paymentState === "employee" ? "employee" : "toPay";
    }
    await data.update(t.invoice, String(inv.id), patch);
  }
  for (const kind of ["customer", "vendor"] as const) for (const tr of own[kind]) await data.remove(T[kind].trans, String(tr.id));
  for (const t of taxes) await data.remove("tax.trans", String(t.id));
  if (vIds.length) for (const t of await data.find("gl.trans", { voucherId: { in: vIds } }, { take: 20000 })) await data.remove("gl.trans", String(t.id));
  await data.update("gl.journal", jid, { status: "draft", voucherId: null });
  for (const v of vIds) await data.remove("gl.voucher", v);
  // vyrovnání zůstávají: stav řádků Vyrovnáno → Vyrovnat (zaúčtuje se znovu stejně)
  for (const l of await data.find("gl.journalLine", { journalId: jid, settleStatus: "settled" }, { take: 5000 })) await refreshSettleStatus(data, l);
  return { vouchers: vouchers.map((v) => String(v.voucherNum ?? "")) };
}
