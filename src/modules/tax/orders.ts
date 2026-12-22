/**
 * Objednávky a zálohové faktury partnerů (prodejní / nákupní) — společné
 * pro odběratele i dodavatele, staví je továrna `partner-ledger.ts`.
 *
 * Objednávka:  Otevřená → Potvrdit → Vytvořit fakturu (řádky se zkopírují,
 *              uhrazená záloha objednávky se na faktuře předvyplní) → Vyfakturovaná.
 * Záloha:      výzva k platbě mimo účetnictví; úhradu účtuje banka na účet záloh
 *              (324 / 314), konečná faktura ji při zaúčtování odečte.
 */
import { partnerTaxGroup } from "./tax-groups";
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { postingAccount } from "@/modules/gl/setup";
import { accountingCurrencyId, postVoucher } from "@/modules/gl/posting";
import type { InvoiceConfig } from "./document";
import { paymentDaysOf } from "./payment-terms";

export interface OrderDocs {
  cfg: InvoiceConfig;
  order: string;
  orderLine: string;
  invoiceLine: string;
  advance: string;
  /** daňový doklad k přijaté / poskytnuté platbě */
  taxDoc: string;
  /** z čeho se dopočítá VS zálohy */
  vsSource: string;
}

const LINE_FIELDS = ["itemId", "description", "qty", "unitId", "unitPrice", "taxGroupId", "itemTaxGroupId", "taxCodeId", "dim1", "dim2", "dim3", "dim4", "dim5", "dim6"];

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function partnerOf(data: DataApi, docs: OrderDocs, id: unknown) {
  const p = id ? await data.get(docs.cfg.partnerObject, String(id)) : null;
  if (!p) throw new UserError("@SYS:InvalidValue", {}, { [docs.cfg.partnerField]: "@SYS:Required" });
  return p;
}

/** Faktura (koncept) z objednávky: řádky se zkopírují, uhrazená záloha objednávky se předvyplní k odečtu. */
export async function invoiceFromOrder(data: DataApi, docs: OrderDocs, o: RecordData): Promise<RecordData> {
  const { cfg } = docs;
  const pf = cfg.partnerField;
  if (o.status === "invoiced" || o.status === "cancelled") throw new UserError("@GL:Locked");
  const lines = await data.find(docs.orderLine, { orderId: o.id });
  if (!lines.length) throw new UserError("@GL:NoLines");
  // uhrazená, dosud nevyúčtovaná záloha objednávky
  const [adv] = (await data.find(docs.advance, { orderId: o.id, status: "paid" }, { take: 1 })) as RecordData[];
  const inv = await data.create(cfg.header, {
    [pf]: o[pf],
    currencyId: o.currencyId ?? null,
    docLanguage: o.docLanguage ?? null,
    taxGroupId: o.taxGroupId ?? null,
    ...("pricesInclTax" in o ? { pricesInclTax: !!o.pricesInclTax } : {}),
    description: o.description ?? null,
    orderId: o.id,
    advanceId: adv?.id ?? null,
    ...(o.agreementId ? { agreementId: o.agreementId } : {}),
  });
  for (const l of lines) {
    const row: RecordData = { [cfg.lineHeaderField]: inv.id, [cfg.lineAccountField]: l[cfg.lineAccountField] ?? null };
    for (const f of LINE_FIELDS) row[f] = l[f] ?? null;
    await data.create(docs.invoiceLine, row);
  }
  await data.update(docs.order, String(o.id), { status: "invoiced", invoiceId: inv.id });
  return inv;
}

/** Smazání konceptu faktury z objednávky vrátí objednávku k fakturaci. */
export async function releaseOrder(data: DataApi, docs: OrderDocs, invoice: RecordData) {
  if (!invoice.orderId) return;
  const o = await data.get(docs.order, String(invoice.orderId));
  if (o && o.invoiceId === invoice.id) await data.update(docs.order, String(o.id), { status: "confirmed", invoiceId: null });
}

/**
 * Daňový doklad k platbě: údaje se berou ze zálohy, základ a daň se počítají z přijaté částky podle daňového
 * kódu. Doklad s daní se zaúčtuje (Zaúčtovat) a zapíše daňovou transakci; v nulové sazbě zůstane evidovaný.
 */
export function taxDocHandlers(docs: OrderDocs, kind: "customer" | "vendor"): ObjectHandlers {
  const pf = docs.cfg.partnerField;
  return {
    async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
      if (d.advanceId) {
        const a = await ctx.data.get(docs.advance, String(d.advanceId));
        if (!a) return { advanceId: "@SYS:NotFound" };
        if (!d[pf]) d[pf] = a[pf];
        if (a[pf] !== d[pf]) return { advanceId: "@TAX:AdvanceOtherPartner" };
        if (isNew) {
          d.vs ??= a.vs ?? null;
          d.currencyId ??= a.currencyId ?? null;
          d.taxCodeId ??= a.taxCodeId ?? null;
          d.description ??= a.description ?? null;
          // bez zadané částky se vystavuje doklad na uhrazenou část zálohy
          if (toCents(d.amount) === BigInt(0)) d.amount = a.paidAmount ?? a.amount;
        }
      }
      if (!d[pf]) return { [pf]: "@SYS:Required" };
      if (toCents(d.amount) <= BigInt(0)) return { amount: "@SYS:InvalidValue" };
      const code = d.taxCodeId ? await ctx.data.get("tax.taxCode", String(d.taxCodeId)) : null;
      const tax = code && Number(code.rate) ? taxFromGross(toCents(d.amount), code.rate) : BigInt(0);
      d.taxAmount = fromCents(tax);
      d.taxBase = fromCents(toCents(d.amount) - tax);
      if (isNew) d.status ??= "draft";
    },
    actions: {
      async post(ctx, doc) {
        if (doc.status !== "draft") throw new UserError("@GL:Locked");
        await postTaxDoc(ctx.data, docs, kind, doc);
      },
      async cancel(ctx, doc) {
        if (doc.status === "posted") throw new UserError("@GL:Locked");
        await ctx.data.update(docs.taxDoc, String(doc.id), { status: "cancelled" });
      },
    },
  };
}

/** Zaúčtování daňového dokladu k platbě: daň na účet DPH proti účtu záloh a daňová transakce do přiznání. */
async function postTaxDoc(data: DataApi, docs: OrderDocs, kind: "customer" | "vendor", doc: RecordData) {
  const tax = toCents(doc.taxAmount);
  // nulová sazba (přenesená daňová povinnost, osvobození): daň se z platby nepřiznává, doklad jen eviduje platbu
  if (tax === BigInt(0)) {
    await data.update(docs.taxDoc, String(doc.id), { status: "recorded" });
    return;
  }
  const code = await data.get("tax.taxCode", String(doc.taxCodeId));
  if (!code) throw new UserError("@TAX:TaxCode");
  const s = kind === "customer" ? BigInt(1) : BigInt(-1);
  const advAcc = await advanceAccount(data, kind, String(doc.advanceId));
  const partner = await data.get(docs.cfg.partnerObject, String(doc[docs.cfg.partnerField]));
  const subject = partner ? await data.get("gab.subject", String(partner.subjectId)) : null;
  const docNum = String(doc.taxDocNum);
  const date = String(doc.taxDate);
  const v = await postVoucher(data, {
    date,
    description: `${docNum}${subject ? ` · ${subject.name}` : ""}`,
    sourceObject: docs.taxDoc,
    sourceId: String(doc.id),
    partner: (partner?.accountNum as string) ?? null,
    lines: [
      { accountId: advAcc, amount: fromCents(s * tax), text: docNum },
      { accountId: String(code.accountId), amount: fromCents(-s * tax), text: docNum },
    ],
  });
  await data.create("tax.trans", {
    taxDate: date,
    taxCodeId: code.id,
    direction: code.direction,
    base: doc.taxBase,
    tax: doc.taxAmount,
    baseCur: doc.taxBase,
    taxCur: doc.taxAmount,
    subjectId: partner?.subjectId ?? null,
    vatId: subject?.vatId ?? null,
    documentNum: docNum,
    voucherId: v.id,
    sourceObject: docs.taxDoc,
    sourceId: String(doc.id),
  });
  await data.update(docs.taxDoc, String(doc.id), { status: "posted", voucherId: v.id });
}

export function orderHandlers(docs: OrderDocs): Record<string, ObjectHandlers> {
  const { cfg } = docs;
  const pf = cfg.partnerField;
  return {
    [docs.order]: {
      async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
        if (!d[pf]) return;
        const p = await partnerOf(ctx.data, docs, d[pf]);
        if (p.blocked) return { [pf]: "@SYS:PartnerBlocked" };
        if (isNew && !d.currencyId) d.currencyId = p.currencyId ?? (await accountingCurrencyId(ctx.data, ctx.companyId));
        if (!d.taxGroupId) d.taxGroupId = await partnerTaxGroup(ctx.data, cfg.partnerObject, cfg.groupObject, d[pf]);
      },
      actions: {
        async confirm(ctx, o) {
          if (!(await ctx.data.find(docs.orderLine, { orderId: o.id }, { take: 1 })).length) throw new UserError("@GL:NoLines");
          await ctx.data.update(docs.order, String(o.id), { status: "confirmed" });
        },
        async cancel(ctx, o) {
          if (o.status === "invoiced") throw new UserError("@GL:Locked");
          await ctx.data.update(docs.order, String(o.id), { status: "cancelled" });
        },
        /** záloha na celou částku objednávky (částku lze v záloze změnit) */
        async createAdvance(ctx, o) {
          if (o.status === "invoiced" || o.status === "cancelled") throw new UserError("@GL:Locked");
          if (toCents(o.amountGross) <= BigInt(0)) throw new UserError("@GL:NoLines");
          await ctx.data.create(docs.advance, {
            [pf]: o[pf],
            orderId: o.id,
            currencyId: o.currencyId ?? null,
            docLanguage: o.docLanguage ?? null,
            description: o.description ?? null,
            amount: o.amountGross,
          });
        },
        async createInvoice(ctx, o) {
          await invoiceFromOrder(ctx.data, docs, o);
        },
      },
    },
    [docs.advance]: {
      async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
        if (!d[pf]) return;
        const p = await partnerOf(ctx.data, docs, d[pf]);
        if (p.blocked) return { [pf]: "@SYS:PartnerBlocked" };
        if (toCents(d.amount) <= BigInt(0)) return { amount: "@SYS:InvalidValue" };
        if (d.orderId) {
          const o = await ctx.data.get(docs.order, String(d.orderId));
          if (!o || o[pf] !== d[pf]) return { orderId: "@TAX:AdvanceOtherPartner" };
        }
        if (isNew && !d.currencyId) d.currencyId = p.currencyId ?? (await accountingCurrencyId(ctx.data, ctx.companyId));
        if (isNew && !d.taxCodeId && (await vatPayer(ctx.data))) {
          const g = await ctx.data.get(cfg.groupObject, String(p.groupId));
          d.taxCodeId = g?.taxCodeId ?? null;
        }
        if (!d.vs && d[docs.vsSource]) {
          const digits = String(d[docs.vsSource]).replace(/\D/g, "").slice(-10);
          if (digits) d.vs = digits;
        }
        if (!d.dueDate && d.issueDate) {
          const g = await ctx.data.get(cfg.groupObject, String(p.groupId));
          d.dueDate = addDays(String(d.issueDate), await paymentDaysOf(ctx.data, p, g, cfg.parameters));
        }
        if (!isNew && toCents(d.amount) < toCents(d.paidAmount)) return { amount: "@TAX:AdvanceBelowPaid" };
      },
      actions: {
        async cancel(ctx, a) {
          if (toCents(a.paidAmount) > BigInt(0)) throw new UserError("@GL:Locked");
          await ctx.data.update(docs.advance, String(a.id), { status: "cancelled" });
        },
      },
    },
  };
}

/**
 * Úhrada zálohy (banka): navýší Uhrazeno a zapíše platbu do salda jako
 * položku „Záloha“ (otevřená, dokud ji konečná faktura nevyúčtuje).
 * `paidCur` = kladná částka v měně zálohy, `paidAcc` v účetní měně.
 */
/** Je firma plátce DPH (Organizace; bez ní ano). */
export async function vatPayer(data: DataApi): Promise<boolean> {
  const [org] = await data.find("org.entity", {}, { take: 1 }).catch(() => [] as RecordData[]);
  if (org) return org.vatPayer !== false;
  // bez organizace (výchozí nastavení nové firmy): příznak firmy
  const company = data.companyId ? await data.get("sys.company", data.companyId).catch(() => null) : null;
  return company?.vatPayer !== false;
}

/** DPH obsažená v částce s daní (zaokrouhleno na haléře). */
export function taxFromGross(gross: bigint, rate: unknown): bigint {
  const r = BigInt(Math.round(Number(rate ?? 0) * 100)); // sazba ×100
  if (r === BigInt(0)) return BigInt(0);
  const num = gross * r;
  const den = BigInt(10000) + r;
  const q = num / den;
  return (num % den) * BigInt(2) >= den ? q + BigInt(1) : q;
}

/**
 * Daňový doklad k platbě zálohy: DPH z přijaté (poskytnuté) platby k datu platby.
 * Odběratel: 324 MD / 343 D, daň na výstupu; dodavatel: 343 MD / 314 D, odpočet.
 */
async function advanceVat(data: DataApi, kind: "customer" | "vendor", a: RecordData, paidAcc: bigint, date: string) {
  if (!a.taxCodeId || !(await vatPayer(data))) return;
  const code = await data.get("tax.taxCode", String(a.taxCodeId));
  if (!code) return;
  const tax = Number(code.rate) ? taxFromGross(paidAcc, code.rate) : BigInt(0);
  const s = kind === "customer" ? BigInt(1) : BigInt(-1);
  const obj = kind === "customer" ? "ar.advance" : "ap.advance";
  const docObj = kind === "customer" ? "ar.taxDoc" : "ap.taxDoc";
  const seq = kind === "customer" ? "ARADVT" : "APADVT";
  let docNum = (a.taxDocNum as string) || null;
  if (!docNum) docNum = await data.nextNumber(seq).catch(() => null);
  docNum ??= String(a.externalNum ?? a.advanceNum);
  const partner = await data.get(kind === "customer" ? "ar.customer" : "ap.vendor", String(a[`${kind}Id`]));
  const subject = partner ? await data.get("gab.subject", String(partner.subjectId)) : null;
  // doklad k platbě vznikne vždy: s daní se zaúčtuje a jde do přiznání, v nulové sazbě (přenesená daňová
  // povinnost, osvobození) zůstane evidovaný jako potvrzení platby — daň se z přijaté platby nepřiznává
  const taxDoc = await data.create(docObj, {
    [`${kind}Id`]: a[`${kind}Id`],
    advanceId: a.id,
    taxDocNum: docNum,
    ...(kind === "vendor" ? { externalNum: a.externalNum ?? null } : {}),
    issueDate: date,
    taxDate: date,
    vs: a.vs ?? null,
    currencyId: a.currencyId ?? null,
    docLanguage: a.docLanguage ?? null,
    description: a.description ?? null,
    amount: fromCents(paidAcc),
    taxCodeId: code.id,
    taxBase: fromCents(paidAcc - tax),
    taxAmount: fromCents(tax),
    status: tax === BigInt(0) ? "recorded" : "posted",
  });
  if (tax === BigInt(0)) {
    await data.update(obj, String(a.id), { taxDocNum: docNum, taxDate: a.taxDate ?? date });
    return;
  }
  const advAcc = await advanceAccount(data, kind, String(a.id));
  const v = await postVoucher(data, {
    date,
    description: `${docNum}${subject ? ` · ${subject.name}` : ""}`,
    sourceObject: obj,
    sourceId: String(a.id),
    partner: (partner?.accountNum as string) ?? null,
    lines: [
      { accountId: advAcc, amount: fromCents(s * tax), text: docNum },
      { accountId: String(code.accountId), amount: fromCents(-s * tax), text: docNum },
    ],
  });
  await data.update(docObj, String(taxDoc.id), { voucherId: v.id });
  await data.create("tax.trans", {
    taxDate: date,
    taxCodeId: code.id,
    direction: code.direction,
    base: fromCents(paidAcc - tax),
    tax: fromCents(tax),
    baseCur: fromCents(paidAcc - tax),
    taxCur: fromCents(tax),
    subjectId: partner?.subjectId ?? null,
    vatId: subject?.vatId ?? null,
    documentNum: docNum,
    voucherId: v.id,
    sourceObject: docObj,
    sourceId: String(taxDoc.id),
  });
  await data.update(obj, String(a.id), {
    taxDocNum: docNum,
    taxDate: a.taxDate ?? date,
    taxBase: fromCents(toCents(a.taxBase) + paidAcc - tax),
    taxAmount: fromCents(toCents(a.taxAmount) + tax),
  });
}

export async function recordAdvancePayment(
  data: DataApi,
  kind: "customer" | "vendor",
  advanceId: string,
  p: { paidCur: bigint; paidAcc: bigint; voucherId: string; documentNum: string; date: unknown; vs: unknown; currencyId: string | null },
) {
  const obj = kind === "customer" ? "ar.advance" : "ap.advance";
  const trans = kind === "customer" ? "ar.trans" : "ap.trans";
  const field = kind === "customer" ? "customerId" : "vendorId";
  const sign = kind === "customer" ? BigInt(-1) : BigInt(1); // odběratel: úhrada snižuje saldo
  const a = await data.get(obj, advanceId);
  if (!a) throw new UserError("@SYS:NotFound");
  const paid = toCents(a.paidAmount) + p.paidCur;
  await data.update(obj, advanceId, { paidAmount: fromCents(paid), status: "paid" });
  await data.create(trans, {
    [field]: a[field],
    advanceId,
    kind: "advance",
    voucherId: p.voucherId,
    documentNum: p.documentNum,
    vs: p.vs ?? a.vs ?? null,
    date: p.date,
    currencyId: p.currencyId ?? a.currencyId ?? null,
    amount: fromCents(sign * p.paidAcc),
    amountCur: fromCents(sign * p.paidCur),
    paidAmount: "0",
    closed: false,
  });
  await advanceVat(data, kind, (await data.get(obj, advanceId))!, p.paidAcc, String(p.date).slice(0, 10));
}

/** Účet záloh partnera zálohy (ze skupiny, jinak první účet syntetiky 324 / 314). */
export async function advanceAccount(data: DataApi, kind: "customer" | "vendor", advanceId: string): Promise<string> {
  const a = await data.get(kind === "customer" ? "ar.advance" : "ap.advance", advanceId);
  const partner = a ? await data.get(kind === "customer" ? "ar.customer" : "ap.vendor", String(a[`${kind}Id`])) : null;
  const group = partner ? await data.get(kind === "customer" ? "ar.group" : "ap.group", String(partner.groupId)) : null;
  const acc = group?.advanceAccountId ?? (await postingAccount(data, kind === "customer" ? "324" : "314"));
  if (!acc) throw new UserError("@TAX:AdvanceAccountMissing");
  return String(acc);
}
