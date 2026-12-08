/**
 * Prodej na pokladně a uzávěrka směny.
 *
 * - Ceny se berou vždy z položek v databázi (cena s DPH), nikdy z terminálu.
 * - DPH na účtence se počítá z ceny s DPH po řádcích (maloobchod).
 * - Hotovost se zaokrouhluje na celé koruny; rozdíl je mimo základ DPH
 *   a účtuje se na účty zaokrouhlení pokladny.
 * - Uzávěrka zaúčtuje směnu jedním dokladem: MD hotovost + MD karty /
 *   D tržby (účty skupin položek) + D DPH po kódech ± zaokrouhlení,
 *   a založí daňové transakce jako zjednodušené doklady (KH oddíl A.5); účtenka s odběratelem
 *   s českým DIČ od 10 000 Kč jde do KH jednotlivě (A.4).
 * - Známý odběratel: placeno hned → účtenka s odběratelem (tiskne se jako faktura – daňový doklad),
 *   „na fakturu“ → zaúčtovaná vydaná faktura s cenami s DPH a splatností odběratele (bez účtenky).
 * - QR platba: účtenka s QR kódem (SPAYD, VS = číslice čísla účtenky) čeká na platbu; uzávěrka ji
 *   účtuje na analytiku bankovního účtu pro QR (bank/qr-account.ts), bankovní výpis ji podle VS
 *   a částky spáruje proti stejnému účtu a označí jako zaplacenou.
 */
import type { ScaleLine } from "./scale-line";
import { convertPrice } from "@/modules/gl/posting";
import { fromCents, mulCents, roundCents, sumCents, toCents } from "@/core/money";
import { UserError, type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";
import { qrBankRecord, qrGlAccount } from "@/modules/bank/qr-account";
import { accountingCurrencyId, currencyRounding, postVoucher, systemAccount, type PostingLine } from "@/modules/gl/posting";
import { bestDiscount, itemSalesTaxCode, netFromGross } from "@/modules/inv/handlers";
import { addressLine, orgOf } from "@/modules/org";
import { closeBasket } from "./basket";
import { ar } from "@/modules/ar";
import { postInvoice } from "@/modules/tax/document";
import { advanceAccount, recordAdvancePayment, vatPayer } from "@/modules/tax/orders";
import { czIban, spayd } from "@/core/print";

const zero = BigInt(0);
const today = () => new Date().toISOString().slice(0, 10);

export type { ScaleLine } from "./scale-line";

export interface SaleInput {
  registerId: string;
  /** manual = hmotnost zadaná ručně, ověřená váha pokladny nebyla připojená (zvážení na jiné váze) */
  lines: { itemId: string; qty: string; scale?: ScaleLine | null; manual?: boolean }[];
  /**
   * pokladna s ověřenou vahou (napojení s protokolem Dialog 06; doplní akce z napojení, ne terminál):
   * vážené zboží v kg jde prodat jen s údaji z váhy
   */
  verifiedScale?: { name: string; serial: string | null; protocol: string } | null;
  /** invoice = na fakturu (odběratel zaplatí později), qr = QR platba převodem (účtenka čeká na platbu) */
  payment: "cash" | "card" | "qr" | "invoice";
  /** známý odběratel (Odběratelé) — na účtence / faktuře */
  customerId?: string | null;
  /** odběratel bez evidence — jen vytisknout na účtenku (doklad zůstává zjednodušený) */
  buyer?: { name?: string; street?: string; zip?: string; city?: string } | null;
  /** přijatá hotovost (jen u platby hotově) */
  cashGiven?: string | null;
  /** platba kartou přes terminál: id transakce (ověřené volajícím) */
  paymentRef?: string | null;
  /** odložený nákup, který se tímto platí (uzavře se) */
  basketId?: string | null;
  /** id prodeje z kasy: opakované odeslání téhož prodeje (ztracená odpověď) vrátí stejnou účtenku */
  clientId?: string | null;
  /** oprava účtenky z kasy (Otevřít účtenku): tato účtenka se ve stejné transakci stornuje (posSellAction) */
  replacesId?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** účtenka prodeje z kasy podle jeho id (už zapsaný prodej) */
export async function receiptOfClient(data: DataApi, clientId: string | null | undefined): Promise<RecordData | null> {
  if (!clientId || !UUID.test(clientId)) return null;
  return (await data.find("pos.receipt", { clientId: clientId.toLowerCase() }, { take: 1 }))[0] ?? null;
}


export async function openShiftOf(data: DataApi, registerId: string): Promise<RecordData | null> {
  return (await data.find("pos.shift", { registerId, status: "open" }, { take: 1 }))[0] ?? null;
}

/** Řádek účtenky z položky — cena a DPH z databáze. */
/** tvar čísel z váhy: hmotnost na 3 desetinná místa, ceny na 2 (jak je poslala váha) */
const DEC: Record<number, RegExp> = { 2: /^\d{1,6}\.\d{2}$/, 3: /^\d{1,6}\.\d{3}$/ };

async function saleLine(data: DataApi, itemId: string, qtyRaw: string, scale?: ScaleLine | null, verified?: SaleInput["verifiedScale"], manual?: boolean) {
  const item = await data.get("inv.item", itemId);
  if (!item) throw new UserError("@SYS:NotFound");
  if (item.blocked) throw new UserError("@POS:ItemBlocked", { item: String(item.name) });
  if (item.priceGross === null || item.priceGross === undefined) throw new UserError("@POS:NoPrice", { item: String(item.name) });
  if (scale || (verified && !manual && item.weighed && (await isKgItem(data, item)))) return scaleSaleLine(data, item, scale ?? null, verified ?? null);
  const qty = String(qtyRaw).replace(",", ".").trim();
  if (!/^\d+(\.\d{1,4})?$/.test(qty) || Number(qty) <= 0 || Number(qty) > 100000) throw new UserError("@POS:InvalidQty");
  const group = await data.get("inv.itemGroup", String(item.groupId));
  const code = await itemSalesTaxCode(data, item, { group });
  // akční cena / sleva platná dnes (nejvýhodnější)
  // cena v měně položky → účetní měna (kurz dne prodeje)
  const priceGross = await convertPrice(data, data.companyId ?? null, item.priceGross, item.currencyId as string, null, today());
  const regular = toCents(priceGross);
  const disc = await bestDiscount(data, item, regular, today());
  const unitPrice = disc ? fromCents(disc.price) : String(priceGross);
  const gross = mulCents(qty, 4, unitPrice, 2);
  const net = netFromGross(gross, code?.rate ?? 0);
  return {
    itemId,
    description: String(item.name),
    qty,
    unitId: (item.unitId as string) ?? null,
    unitPrice,
    originalPrice: disc ? String(priceGross) : null,
    discountId: disc ? String(disc.discount.id) : null,
    taxCodeId: (code?.id as string) ?? null,
    revenueAccountId: (group?.revenueAccountId as string) ?? null,
    gross,
    net,
    tax: gross - net,
  };
}

async function isKgItem(data: DataApi, item: RecordData) {
  const unit = item.unitId ? await data.get("inv.unit", String(item.unitId)) : null;
  return String(unit?.code ?? "").toUpperCase() === "KG";
}

/**
 * Řádek z ověřené váhy: množství a cena přesně z váhy, žádná sleva ani přepočet (sleva = samostatný řádek).
 * Kontroly: zboží je vážené, údaje jsou čísla ve tvaru z váhy, cena za kg z váhy = ceník (v haléřích).
 */
async function scaleSaleLine(data: DataApi, item: RecordData, scale: ScaleLine | null, verified: SaleInput["verifiedScale"] | null) {
  const name = String(item.name);
  if (!scale) throw new UserError("@POS:WeighOnScale", { item: name });
  if (!item.weighed) throw new UserError("@POS:ScaleNotWeighed", { item: name });
  if (!DEC[3].test(scale.weight) || !DEC[2].test(scale.unitPrice) || !DEC[2].test(scale.total) || toCents(scale.total) <= BigInt(0) || Number(scale.weight) <= 0)
    throw new UserError("@POS:ScaleBadValue", { item: name });
  const listPrice = await convertPrice(data, data.companyId ?? null, item.priceGross, item.currencyId as string, null, today());
  if (toCents(scale.unitPrice) !== toCents(listPrice)) throw new UserError("@POS:ScalePriceMismatch", { item: name, scale: scale.unitPrice, price: String(listPrice) });
  const group = await data.get("inv.itemGroup", String(item.groupId));
  const code = await itemSalesTaxCode(data, item, { group });
  const gross = toCents(scale.total); // cena z váhy — nepřepočítává se
  const net = netFromGross(gross, code?.rate ?? 0);
  return {
    itemId: String(item.id),
    description: name,
    qty: scale.weight,
    unitId: (item.unitId as string) ?? null,
    unitPrice: scale.unitPrice,
    originalPrice: null,
    discountId: null,
    taxCodeId: (code?.id as string) ?? null,
    revenueAccountId: (group?.revenueAccountId as string) ?? null,
    gross,
    net,
    tax: gross - net,
    scale: {
      scaleWeight: scale.weight,
      scaleUnitPrice: scale.unitPrice,
      scaleTotal: scale.total,
      scaleName: verified?.name ?? null,
      scaleSerial: verified?.serial ?? null,
      scaleProtocol: verified?.protocol ?? "dialog06",
      scaleRaw: String(scale.raw ?? "").slice(0, 2000),
      weighedAt: scale.weighedAt && !Number.isNaN(Date.parse(scale.weighedAt)) ? new Date(scale.weighedAt).toISOString() : new Date().toISOString(),
    } as RecordData,
  };
}

/** Výpočet nákupu (ceny z položek) bez uložení — pro terminál a platbu kartou. */
export async function quote(data: DataApi, input: SaleInput) {
  const reg = await data.get("pos.register", input.registerId);
  if (!reg) throw new UserError("@SYS:NotFound");
  if (reg.blocked) throw new UserError("@POS:RegisterBlocked");
  const shift = await openShiftOf(data, input.registerId);
  if (!shift) throw new UserError("@POS:ShiftNotOpen");
  if (!input.lines.length) throw new UserError("@POS:EmptySale");
  if (input.lines.length > 500) throw new UserError("@POS:InvalidQty");
  const lines = [];
  for (const l of input.lines) lines.push(await saleLine(data, String(l.itemId), String(l.qty), l.scale, input.verifiedScale, l.manual === true));
  const gross = sumCents(lines.map((l) => l.gross));
  const net = sumCents(lines.map((l) => l.net));
  // hotovost: zaokrouhlení podle účetní měny (CZK na koruny), mimo základ DPH
  const r = await currencyRounding(data, await accountingCurrencyId(data, data.companyId ?? null));
  const paid = input.payment === "cash" ? roundCents(gross, r.cashUnit, r.cashMethod) : gross;
  return { reg, shift, lines, gross, net, paid };
}

/** Odběratel prodeje (jen se zapnutými Odběrateli, neblokovaný). */
async function customerOf(data: DataApi, customerId: string | null | undefined): Promise<RecordData | null> {
  if (!customerId) return null;
  const c = await data.get("ar.customer", String(customerId)).catch(() => null);
  if (!c) throw new UserError("@SYS:NotFound");
  if (c.blocked) throw new UserError("@SYS:PartnerBlocked");
  return c;
}

/**
 * Bankovní účet pro QR platbu (`qrBankRecord`: vybraný u pokladny, jinak výchozí účet firmy v účetní měně),
 * jinak účet z Organizace. Vrací IBAN a kód měny, nebo null.
 */
export async function qrBankAccount(data: DataApi, reg: RecordData): Promise<{ iban: string; currency: string } | null> {
  const base = await accountingCurrencyId(data, data.companyId ?? null);
  const cur = base ? await data.get("sys.currency", base) : null;
  const currency = String(cur?.code ?? "CZK");
  const ibanOf = (a: RecordData | null | undefined) => (a ? String(a.iban || czIban(String(a.accountNum ?? "")) || "").replace(/\s/g, "") : "");
  const pick = await qrBankRecord(data, reg, (a) => !!ibanOf(a));
  if (pick) return { iban: ibanOf(pick), currency };
  const org = await orgOf(data);
  const iban = String(org?.iban || czIban(String(org?.bankAccount ?? "")) || "").replace(/\s/g, "");
  return iban ? { iban, currency } : null;
}

/**
 * Prodej na fakturu: vydaná faktura odběrateli s cenami s DPH (stejné ceny a slevy jako na pokladně),
 * zaúčtovaná (saldo, DPH, vyskladnění). Hotovost ani karta se nepohybují, účtenka nevzniká.
 */
export async function sellOnInvoice(data: DataApi, input: SaleInput): Promise<RecordData> {
  const customer = await customerOf(data, input.customerId);
  if (!customer) throw new UserError("@POS:CustomerRequired");
  const { reg, lines } = await quote(data, { ...input, payment: "invoice" });
  // faktura počítá řádek z množství × ceny — u ověřené váhy by se cena přepočítala
  if (lines.some((l) => "scale" in l && l.scale)) throw new UserError("@POS:WeighedNotOnInvoice");
  const inv = await data.create("ar.invoice", { customerId: customer.id, pricesInclTax: true, description: String(reg.name).slice(0, 255) });
  for (const l of lines)
    await data.create("ar.invoiceLine", { invoiceId: inv.id, itemId: l.itemId, description: l.description, qty: l.qty, unitId: l.unitId, unitPrice: l.unitPrice, taxCodeId: l.taxCodeId, ...(l.revenueAccountId ? { revenueAccountId: l.revenueAccountId } : {}) });
  await postInvoice(data, data.companyId ?? null, ar.cfg, (await data.get("ar.invoice", String(inv.id)))!);
  if (input.basketId) await closeBasket(data, input.basketId, "paid", null);
  return (await data.get("ar.invoice", String(inv.id)))!;
}

/**
 * Prodej na prodejní objednávku (pokladna v režimu objednávek): potvrzená objednávka odběratele s cenami s DPH
 * (ceny a slevy jako na pokladně) a záloha na celou částku (VS, QR, párování banky). Hotově: záloha se uhradí
 * do hotovosti pokladny (MD pokladna / D účet záloh, položka salda, daňový doklad k platbě); jinak čeká na úhradu.
 * Faktura vznikne z objednávky běžně (uhrazená záloha se odečte). Účtenka nevzniká.
 */
export async function sellOnOrder(data: DataApi, input: SaleInput, opts: { cash: boolean; paymentMethodId?: string | null }): Promise<{ order: RecordData; advance: RecordData }> {
  const customer = await customerOf(data, input.customerId);
  if (!customer) throw new UserError("@POS:OrderCustomerHint");
  const { reg, lines } = await quote(data, { ...input, payment: "invoice" });
  if (lines.some((l) => "scale" in l && l.scale)) throw new UserError("@POS:WeighedNotOnInvoice");
  const method = !opts.cash && opts.paymentMethodId ? await data.get("bank.paymentMethod", String(opts.paymentMethodId)).catch(() => null) : null;
  // popis objednávky = prodané zboží (tiskne se na objednávce a faktuře); pokladna a způsob platby jen u zálohy
  const description = [...new Set(lines.map((l) => String(l.description)))].join(", ").slice(0, 255);
  const advDescription = [String(reg.name), opts.cash ? null : method?.name ? String(method.name) : null].filter(Boolean).join(" · ").slice(0, 255);
  const created = await data.create("ar.order", { customerId: customer.id, pricesInclTax: true, description });
  const orderId = String(created.id);
  for (const l of lines)
    await data.create("ar.orderLine", { orderId, itemId: l.itemId, description: l.description, qty: l.qty, unitId: l.unitId, unitPrice: l.unitPrice, taxCodeId: l.taxCodeId, ...(l.revenueAccountId ? { revenueAccountId: l.revenueAccountId } : {}) });
  await data.update("ar.order", orderId, { status: "confirmed" });
  const order = (await data.get("ar.order", orderId))!;
  const gross = toCents(order.amountGross ?? 0);
  if (gross <= BigInt(0)) throw new UserError("@POS:EmptySale");
  const created2 = await data.create("ar.advance", { customerId: customer.id, orderId, currencyId: order.currencyId ?? null, description: advDescription, amount: order.amountGross });
  const advanceId = String(created2.id);
  if (opts.cash) {
    const date = today();
    const advAcc = await advanceAccount(data, "customer", advanceId);
    const adv = (await data.get("ar.advance", advanceId))!;
    const voucher = await postVoucher(data, {
      date,
      description: `${reg.code} · ${order.orderNum}`,
      sourceObject: "ar.advance",
      sourceId: advanceId,
      lines: [
        { accountId: String(reg.cashAccountId), amount: fromCents(gross), text: String(order.orderNum), viaSubledger: true },
        { accountId: advAcc, amount: fromCents(-gross), text: String(order.orderNum), viaSubledger: true },
      ],
    });
    await recordAdvancePayment(data, "customer", advanceId, { paidCur: gross, paidAcc: gross, voucherId: String(voucher.id), documentNum: String(order.orderNum), date, vs: adv.vs ?? null, currencyId: (order.currencyId as string) ?? null });
  }
  if (input.basketId) await closeBasket(data, input.basketId, "paid", null);
  return { order, advance: (await data.get("ar.advance", advanceId))! };
}

/** Odběratel bez evidence → pole účtenky (oříznuté; prázdný = nic). */
function buyerFields(b: SaleInput["buyer"]): RecordData {
  const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n) || null;
  const out = { buyerName: clip(b?.name, 255), buyerStreet: clip(b?.street, 255), buyerZip: clip(b?.zip, 20), buyerCity: clip(b?.city, 255) };
  return Object.values(out).some(Boolean) ? out : {};
}

/** Prodej: účtenka s řádky v otevřené směně pokladny. */
export async function sell(data: DataApi, input: SaleInput): Promise<RecordData> {
  if (input.payment === "invoice") throw new UserError("@POS:CustomerRequired");
  const done = await receiptOfClient(data, input.clientId);
  if (done) return done;
  const customer = await customerOf(data, input.customerId);
  const { reg, shift, lines, gross, net, paid } = await quote(data, input);
  const cash = input.payment === "cash";
  const qr = input.payment === "qr";
  if (qr && !(await qrBankAccount(data, reg))) throw new UserError("@POS:QrNoAccount");
  let given: bigint | null = null;
  if (cash && input.cashGiven) {
    given = toCents(String(input.cashGiven).replace(",", "."));
    if (given < paid) throw new UserError("@POS:NotEnoughCash");
  }

  const receipt = await data.create("pos.receipt", {
    registerId: reg.id,
    shiftId: shift.id,
    date: today(),
    paymentMethod: input.payment,
    amountNet: fromCents(net),
    taxAmount: fromCents(gross - net),
    amountGross: fromCents(gross),
    rounding: fromCents(paid - gross),
    amountPaid: fromCents(paid),
    cashGiven: given === null ? null : fromCents(given),
    change: given === null ? null : fromCents(given - paid),
    paymentRef: input.payment === "card" ? (input.paymentRef ?? null) : null,
    ...(qr ? { payStatus: "awaiting" } : {}),
    ...(customer ? { customerId: customer.id } : buyerFields(input.buyer)),
    clientId: input.clientId && UUID.test(input.clientId) ? input.clientId.toLowerCase() : null,
  });
  // VS QR platby = číslice čísla účtenky (číslo přidělí řada až při založení)
  if (qr) {
    const vs = String(receipt.receiptNum ?? "").replace(/\D/g, "").slice(-10);
    await data.update("pos.receipt", String(receipt.id), { vs });
    receipt.vs = vs;
  }
  await createReceiptLines(data, String(receipt.id), lines);
  // zaplacený odložený nákup se uzavře (box je volný)
  if (input.basketId) await closeBasket(data, input.basketId, "paid", String(receipt.id));
  return receipt;
}

/** Řádky účtenky z výpočtu `quote` (prodej i přepsání účtenky). */
export async function createReceiptLines(data: DataApi, receiptId: string, lines: Awaited<ReturnType<typeof quote>>["lines"]) {
  for (const l of lines) {
    await data.create("pos.receiptLine", {
      receiptId,
      itemId: l.itemId,
      description: l.description,
      qty: l.qty,
      unitId: l.unitId,
      unitPrice: l.unitPrice,
      originalPrice: l.originalPrice,
      discountId: l.discountId,
      taxCodeId: l.taxCodeId,
      revenueAccountId: l.revenueAccountId,
      amountGross: fromCents(l.gross),
      amountNet: fromCents(l.net),
      taxAmount: fromCents(l.tax),
      ...("scale" in l && l.scale ? l.scale : {}),
    });
  }
}

/** Prodej uložený v kase bez připojení (ceny, které zákazník zaplatil, a číslo z offline řady kasy). */
export interface OfflineSale {
  clientId: string;
  registerId: string;
  /** směna, ve které se prodávalo (je-li ještě otevřená) */
  shiftId?: string | null;
  /** číslo z offline řady kasy OF-<kasa>-<pořadí> */
  receiptNum: string;
  /** čas prodeje (ISO) */
  soldAt: string;
  payment: "cash" | "card";
  cashGiven?: string | null;
  lines: { itemId: string; qty: string; unitPrice: string; scale?: ScaleLine | null }[];
}

export const OFFLINE_NUM = /^OF-[A-Z0-9]{5}-\d{5}$/;
const DEC2 = /^\d{1,7}(\.\d{1,2})?$/;

/**
 * Zápis prodeje z kasy bez připojení. Prodej už proběhl (zákazník zaplatil a má účtenku), proto:
 * ceny jsou ty z kasy (ne z dnešního ceníku), zablokovaná položka i pokladna nevadí, směna = ta, ve které
 * se prodávalo, jinak právě otevřená. Opakované odeslání (stejné `clientId`) vrátí stejnou účtenku.
 */
export async function sellOffline(data: DataApi, input: OfflineSale): Promise<{ receipt: RecordData; existed: boolean }> {
  const done = await receiptOfClient(data, input.clientId);
  if (done) return { receipt: done, existed: true };
  if (!UUID.test(String(input.clientId)) || !OFFLINE_NUM.test(String(input.receiptNum))) throw new UserError("@POS:InvalidQty");
  const reg = await data.get("pos.register", String(input.registerId));
  if (!reg) throw new UserError("@SYS:NotFound");
  const sold = new Date(String(input.soldAt));
  if (Number.isNaN(sold.getTime()) || sold.getTime() > Date.now() + 10 * 60_000) throw new UserError("@POS:InvalidQty");
  let shift = input.shiftId ? await data.get("pos.shift", String(input.shiftId)).catch(() => null) : null;
  if (!shift || shift.status !== "open" || shift.registerId !== reg.id) shift = await openShiftOf(data, String(reg.id));
  if (!shift) throw new UserError("@POS:ShiftNotOpen");
  if (!input.lines?.length || input.lines.length > 500) throw new UserError("@POS:EmptySale");
  const lines = [];
  for (const l of input.lines) {
    const item = await data.get("inv.item", String(l.itemId));
    if (!item) throw new UserError("@SYS:NotFound");
    const group = await data.get("inv.itemGroup", String(item.groupId));
    const code = await itemSalesTaxCode(data, item, { group });
    const scale = l.scale && DEC[3].test(l.scale.weight) && DEC[2].test(l.scale.total) && DEC[2].test(l.scale.unitPrice) ? l.scale : null;
    const qty = scale ? scale.weight : String(l.qty).replace(",", ".").trim();
    const unitPrice = scale ? scale.unitPrice : String(l.unitPrice).replace(",", ".").trim();
    if (!/^\d+(\.\d{1,4})?$/.test(qty) || Number(qty) <= 0 || !DEC2.test(unitPrice)) throw new UserError("@POS:InvalidQty");
    const gross = scale ? toCents(scale.total) : mulCents(qty, 4, unitPrice, 2);
    const net = netFromGross(gross, code?.rate ?? 0);
    lines.push({
      itemId: String(item.id),
      description: String(item.name),
      qty,
      unitId: (item.unitId as string) ?? null,
      unitPrice,
      taxCodeId: (code?.id as string) ?? null,
      revenueAccountId: (group?.revenueAccountId as string) ?? null,
      gross,
      net,
      scale: scale ? ({ scaleWeight: scale.weight, scaleUnitPrice: scale.unitPrice, scaleTotal: scale.total, scaleProtocol: "dialog06", scaleRaw: String(scale.raw ?? "").slice(0, 2000), weighedAt: scale.weighedAt && !Number.isNaN(Date.parse(scale.weighedAt)) ? new Date(scale.weighedAt).toISOString() : sold.toISOString() } as RecordData) : null,
    });
  }
  const gross = sumCents(lines.map((l) => l.gross));
  const net = sumCents(lines.map((l) => l.net));
  const cash = input.payment === "cash";
  const r = await currencyRounding(data, await accountingCurrencyId(data, data.companyId ?? null));
  const paid = cash ? roundCents(gross, r.cashUnit, r.cashMethod) : gross;
  let given = cash && input.cashGiven && DEC2.test(String(input.cashGiven)) ? toCents(String(input.cashGiven)) : null;
  if (given !== null && given < paid) given = null;
  // stejné číslo z jiné kasy (náhodný kód kasy se shoduje) → odlišit příponou
  let receiptNum = String(input.receiptNum);
  for (let i = 2; (await data.find("pos.receipt", { receiptNum }, { take: 1 })).length; i++) receiptNum = `${input.receiptNum}-${i}`;
  const receipt = await data.create("pos.receipt", {
    receiptNum,
    registerId: reg.id,
    shiftId: shift.id,
    date: sold.toLocaleDateString("sv-SE", { timeZone: "Europe/Prague" }),
    paymentMethod: cash ? "cash" : "card",
    amountNet: fromCents(net),
    taxAmount: fromCents(gross - net),
    amountGross: fromCents(gross),
    rounding: fromCents(paid - gross),
    amountPaid: fromCents(paid),
    cashGiven: given === null ? null : fromCents(given),
    change: given === null ? null : fromCents(given - paid),
    clientId: input.clientId.toLowerCase(),
    offline: true,
    soldAt: sold.toISOString(),
  });
  for (const l of lines)
    await data.create("pos.receiptLine", {
      receiptId: receipt.id,
      itemId: l.itemId,
      description: l.description,
      qty: l.qty,
      unitId: l.unitId,
      unitPrice: l.unitPrice,
      taxCodeId: l.taxCodeId,
      revenueAccountId: l.revenueAccountId,
      amountGross: fromCents(l.gross),
      amountNet: fromCents(l.net),
      taxAmount: fromCents(l.gross - l.net),
      ...(l.scale ?? {}),
    });
  return { receipt, existed: false };
}

export interface ShiftTotals {
  receiptCount: number;
  gross: bigint;
  tax: bigint;
  cash: bigint;
  card: bigint;
  qr: bigint;
  rounding: bigint;
  /** účet tržeb → základ */
  revenue: Map<string, bigint>;
  /** daňový kód → { základ, daň } */
  taxes: Map<string, { base: bigint; tax: bigint }>;
}

export async function shiftTotals(data: DataApi, shiftId: string): Promise<ShiftTotals> {
  const receipts = await data.find("pos.receipt", { shiftId }, { take: 100000 });
  const t: ShiftTotals = { receiptCount: receipts.length, gross: zero, tax: zero, cash: zero, card: zero, qr: zero, rounding: zero, revenue: new Map(), taxes: new Map() };
  // řádky všech účtenek směny po dávkách (ne dotaz za účtenku)
  const linesOf = new Map<string, RecordData[]>();
  const rids = receipts.map((r) => String(r.id));
  for (let i = 0; i < rids.length; i += 500)
    for (const l of await data.find("pos.receiptLine", { receiptId: { in: rids.slice(i, i + 500) } }, { take: 1_000_000 })) {
      const k = String(l.receiptId);
      linesOf.set(k, [...(linesOf.get(k) ?? []), l]);
    }
  for (const r of receipts) {
    t.gross += toCents(r.amountGross);
    t.tax += toCents(r.taxAmount);
    t.rounding += toCents(r.rounding);
    if (r.paymentMethod === "cash") t.cash += toCents(r.amountPaid);
    else if (r.paymentMethod === "qr") t.qr += toCents(r.amountPaid);
    else t.card += toCents(r.amountPaid);
    for (const l of linesOf.get(String(r.id)) ?? []) {
      const net = toCents(l.amountNet);
      const acc = String(l.revenueAccountId ?? "");
      t.revenue.set(acc, (t.revenue.get(acc) ?? zero) + net);
      const code = String(l.taxCodeId ?? "");
      const x = t.taxes.get(code) ?? { base: zero, tax: zero };
      x.base += net;
      x.tax += toCents(l.taxAmount);
      t.taxes.set(code, x);
    }
  }
  return t;
}

/** Uzávěrka: zaúčtování směny, daňové transakce, uzavření. */
export async function closeShift(data: DataApi, shift: RecordData) {
  if (shift.status !== "open") throw new UserError("@SYS:Locked");
  const reg = await data.get("pos.register", String(shift.registerId));
  if (!reg) throw new UserError("@SYS:NotFound");
  const t = await shiftTotals(data, String(shift.id));
  const date = String(shift.openDate);
  let voucherId: unknown = null;
  if (t.receiptCount) {
    const lines: PostingLine[] = [];
    if (t.cash) lines.push({ accountId: String(reg.cashAccountId), amount: fromCents(t.cash), text: String(reg.name) });
    if (t.card) lines.push({ accountId: String(reg.cardAccountId), amount: fromCents(t.card), text: String(reg.name) });
    // QR tržba na analytiku bankovního účtu pro QR (výpis ji pak jen spáruje)
    if (t.qr) lines.push({ accountId: await qrGlAccount(data, reg), amount: fromCents(t.qr), text: String(reg.name) });
    for (const [acc, net] of t.revenue) {
      if (!acc) throw new UserError("@SYS:FixErrors", {}, { revenueAccountId: "@SYS:Required" });
      if (net) lines.push({ accountId: acc, amount: fromCents(-net) });
    }
    for (const [codeId, x] of t.taxes) {
      if (!codeId || !x.tax) continue;
      const code = await data.get("tax.taxCode", codeId);
      lines.push({ accountId: String(code!.accountId), amount: fromCents(-x.tax) });
    }
    if (t.rounding > zero) lines.push({ accountId: await systemAccount(data, "roundingGain"), amount: fromCents(-t.rounding) });
    if (t.rounding < zero) lines.push({ accountId: await systemAccount(data, "roundingLoss"), amount: fromCents(-t.rounding) });
    const voucher = await postVoucher(data, {
      date,
      description: `${shift.shiftNum} · ${reg.name}`,
      sourceObject: "pos.shift",
      sourceId: String(shift.id),
      lines,
    });
    voucherId = voucher.id;
    // účtenka s odběratelem s českým DIČ od 10 000 Kč = daňový doklad pro KH jednotlivě (A.4), zbytek souhrnně (A.5)
    for (const r of await data.find("pos.receipt", { shiftId: shift.id }, { take: 100000 })) {
      const a4 = await receiptA4(data, r);
      if (!a4) continue;
      const own = await receiptTaxParts(data, String(r.id));
      for (const [codeId, x] of own) {
        const agg = t.taxes.get(codeId);
        if (agg) {
          agg.base -= x.base;
          agg.tax -= x.tax;
        }
      }
      await createReceiptTaxTrans(data, r, a4, own, voucherId, date);
    }
    for (const [codeId, x] of t.taxes) {
      if (!codeId || (x.base === zero && x.tax === zero)) continue;
      const code = await data.get("tax.taxCode", codeId);
      await data.create("tax.trans", {
        taxDate: date,
        taxCodeId: codeId,
        direction: code!.direction,
        base: fromCents(x.base),
        tax: fromCents(x.tax),
        baseCur: fromCents(x.base),
        taxCur: fromCents(x.tax),
        documentNum: String(shift.shiftNum),
        voucherId,
        sourceObject: "pos.shift",
        sourceId: String(shift.id),
        simplified: true,
      });
    }
  }
  await data.update("pos.shift", String(shift.id), {
    status: "closed",
    receiptCount: t.receiptCount,
    salesGross: fromCents(t.gross),
    taxAmount: fromCents(t.tax),
    cashTotal: fromCents(t.cash),
    cardTotal: fromCents(t.card),
    qrTotal: fromCents(t.qr),
    roundingTotal: fromCents(t.rounding),
    expectedCash: fromCents(toCents(shift.openingCash) + t.cash),
    voucherId,
  });
}

/**
 * Účtenka jde do KH jednotlivě (A.4): známý odběratel s českým DIČ a částka od 10 000 Kč
 * (storno = záporná částka stejné velikosti jako stornovaná účtenka).
 */
export async function receiptA4(data: DataApi, r: RecordData): Promise<{ subjectId: string; vatId: string } | null> {
  if (!r.customerId) return null;
  const g = toCents(r.amountGross);
  if ((g < zero ? -g : g) < BigInt(1_000_000)) return null;
  const cust = await data.get("ar.customer", String(r.customerId)).catch(() => null);
  const subj = cust?.subjectId ? await data.get("gab.subject", String(cust.subjectId)) : null;
  const vatId = String(subj?.vatId ?? "").replace(/\s/g, "").toUpperCase();
  return subj && /^CZ\d{8,10}$/.test(vatId) ? { subjectId: String(subj.id), vatId } : null;
}

/** Základ a daň účtenky po daňových kódech (z řádků). */
export async function receiptTaxParts(data: DataApi, receiptId: string): Promise<Map<string, { base: bigint; tax: bigint }>> {
  const own = new Map<string, { base: bigint; tax: bigint }>();
  for (const l of await data.find("pos.receiptLine", { receiptId }, { take: 10000 })) {
    const codeId = String(l.taxCodeId ?? "");
    if (!codeId) continue;
    const x = own.get(codeId) ?? { base: zero, tax: zero };
    x.base += toCents(l.amountNet);
    x.tax += toCents(l.taxAmount);
    own.set(codeId, x);
  }
  return own;
}

/** Daňové transakce účtenky pro KH jednotlivě (A.4). */
export async function createReceiptTaxTrans(data: DataApi, r: RecordData, a4: { subjectId: string; vatId: string }, parts: Map<string, { base: bigint; tax: bigint }>, voucherId: unknown, fallbackDate: string) {
  for (const [codeId, x] of parts) {
    const code = await data.get("tax.taxCode", codeId);
    await data.create("tax.trans", {
      taxDate: String(r.date ?? fallbackDate).slice(0, 10),
      taxCodeId: codeId,
      direction: code!.direction,
      reportLine: code!.reportLine ?? null,
      khSection: code!.khSection === "A4" || code!.khSection === "A5" ? "A4" : (code!.khSection ?? null),
      base: fromCents(x.base),
      tax: fromCents(x.tax),
      baseCur: fromCents(x.base),
      taxCur: fromCents(x.tax),
      subjectId: a4.subjectId,
      vatId: a4.vatId,
      documentNum: String(r.receiptNum),
      voucherId,
      sourceObject: "pos.receipt",
      sourceId: String(r.id),
      simplified: false,
    });
  }
}

export const posHandlers: Record<string, ObjectHandlers> = {
  "pos.shift": {
    async beforeSave(ctx, data, isNew) {
      if (!isNew) return;
      const reg = await ctx.data.get("pos.register", String(data.registerId));
      if (reg?.blocked) throw new UserError("@POS:RegisterBlocked");
      const open = await openShiftOf(ctx.data, String(data.registerId));
      if (open) throw new UserError("@POS:ShiftAlreadyOpen", { shift: String(open.shiftNum) });
    },
    actions: {
      async close(ctx, shift) {
        await closeShift(ctx.data, shift);
      },
    },
  },
};

export interface ReceiptPrint {
  /** id účtenky (odeslání e-mailem z pokladny) */
  id?: string;
  receiptNum: string;
  issuedAt: string;
  register: string;
  /** tradeName = název provozovny/značka nad obchodním jménem (jen když se liší) */
  company: { name: string; tradeName?: string | null; regNo: string | null; vatId: string | null; address: string | null; logoId?: string | null; registration?: string | null };
  /** plátce DPH (neplátce: účtenka / faktura bez DPH, ne daňový doklad) */
  vatPayer?: boolean;
  /**
   * odběratel na účtence. Známý (z Odběratelů) = účtenka je faktura – daňový doklad;
   * `adhoc` = zadaný jen na účtenku (jméno, adresa) — doklad zůstává zjednodušený
   */
  customer?: { name: string; regNo: string | null; vatId: string | null; address: string | null; email: string | null; adhoc?: boolean } | null;
  lines: { description: string; qty: string; unit: string; unitPrice: string; amount: string; rate: string; originalPrice?: string | null }[];
  vat: { rate: string; base: string; tax: string }[];
  gross: string;
  rounding: string;
  paid: string;
  payment: string;
  cashGiven: string | null;
  change: string | null;
  footer: string | null;
  eet: { status: string | null; pok: string | null } | null;
  /** počet neodeslaných tržeb EET pokladny (vyplní akce prodeje) */
  eetQueue?: number;
  /** QR platba čekající na úhradu: řetězec QR platby (SPAYD) a variabilní symbol */
  qr?: string | null;
  vs?: string | null;
  /** QR odkaz pokladny (e-shop, portál) — jen když se neplatilo QR platbou */
  promo?: { url: string; text: string | null } | null;
}

/** QR odkaz na konci účtenky podle pokladny; u QR platby ne (QR kódy by se pletly). */
export function receiptPromo(reg: RecordData | null | undefined, payment: unknown): ReceiptPrint["promo"] {
  const url = String(reg?.promoQrUrl ?? "").trim();
  if (!url || payment === "qr") return null;
  return { url, text: String(reg?.promoQrText ?? "").trim() || null };
}

/** Podklady pro tisk účtenky (zjednodušený daňový doklad). */
export async function receiptPrint(data: DataApi, companyId: string | null, receiptId: string): Promise<ReceiptPrint> {
  const r = await data.get("pos.receipt", receiptId);
  if (!r) throw new UserError("@SYS:NotFound");
  const reg = await data.get("pos.register", String(r.registerId));
  const company = companyId ? await data.get("sys.company", companyId) : null;
  const org = await orgOf(data);
  const [tp] = org ? [] : await data.find("tax.parameters", {}, { take: 1 }).catch(() => [] as RecordData[]);
  const addr = addressLine(org ?? tp);
  const lines = await data.find("pos.receiptLine", { receiptId }, { take: 10000 });
  // odběratel: údaje subjektu z adresáře (sídlo = první adresa)
  let customer: ReceiptPrint["customer"] = null;
  if (r.customerId) {
    const c = await data.get("ar.customer", String(r.customerId)).catch(() => null);
    const subj = c?.subjectId ? await data.get("gab.subject", String(c.subjectId)) : null;
    if (subj) {
      const [a] = await data.find("gab.address", { subjectId: subj.id }, { take: 1 });
      customer = {
        name: String(subj.name),
        regNo: (subj.regNo as string) ?? null,
        vatId: (subj.vatId as string) ?? null,
        address: a ? [a.street, [a.zipCode, a.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null : null,
        email: String(c?.docEmail || subj.email || "") || null,
      };
    }
  }
  if (!customer && (r.buyerName || r.buyerStreet || r.buyerCity)) {
    customer = {
      name: String(r.buyerName ?? ""),
      regNo: null,
      vatId: null,
      address: [r.buyerStreet, [r.buyerZip, r.buyerCity].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
      email: null,
      adhoc: true,
    };
  }
  const rates = new Map<string, string>();
  const units = new Map<string, string>();
  const vat = new Map<string, { base: bigint; tax: bigint }>();
  const out: ReceiptPrint["lines"] = [];
  for (const l of lines) {
    const codeId = String(l.taxCodeId ?? "");
    if (codeId && !rates.has(codeId)) rates.set(codeId, String(Number((await data.get("tax.taxCode", codeId))?.rate ?? 0)));
    const unitId = String(l.unitId ?? "");
    if (unitId && !units.has(unitId)) units.set(unitId, String((await data.get("inv.unit", unitId))?.code ?? ""));
    const rate = rates.get(codeId) ?? "0";
    const v = vat.get(rate) ?? { base: zero, tax: zero };
    v.base += toCents(l.amountNet);
    v.tax += toCents(l.taxAmount);
    vat.set(rate, v);
    out.push({
      description: String(l.description),
      // vážení z ověřené váhy: hmotnost tak, jak ji vrátila váha (3 desetinná místa, bez ořezání nul)
      qty: l.scaleWeight ? Number(l.scaleWeight).toFixed(3) : String(Number(l.qty)),
      unit: units.get(unitId) ?? "",
      unitPrice: String(l.unitPrice),
      amount: String(l.amountGross),
      rate,
      originalPrice: (l.originalPrice as string) ?? null,
    });
  }
  return {
    id: String(r.id),
    receiptNum: String(r.receiptNum),
    issuedAt: String(r.soldAt ?? r.createdAt ?? r.date),
    register: String(reg?.name ?? ""),
    company: {
      name: String(org?.legalName ?? company?.name ?? ""),
      tradeName: org?.tradeName && org.tradeName !== org.legalName ? String(org.tradeName) : null,
      logoId: (org?.logo as string) ?? null,
      regNo: ((org?.regNo ?? company?.regNo) as string) ?? null,
      vatId: ((org?.vatId ?? company?.vatId) as string) ?? null,
      address: addr,
      // zápis ve veřejném rejstříku (spisová značka), když ho organizace má
      registration: (org?.registration as string) || null,
    },
    customer,
    vatPayer: await vatPayer(data),
    lines: out,
    vat: [...vat].map(([rate, v]) => ({ rate, base: fromCents(v.base), tax: fromCents(v.tax) })),
    gross: String(r.amountGross),
    rounding: String(r.rounding),
    paid: String(r.amountPaid),
    payment: String(r.paymentMethod),
    cashGiven: (r.cashGiven as string) ?? null,
    change: (r.change as string) ?? null,
    footer: (reg?.receiptFooter as string) ?? null,
    promo: receiptPromo(reg, r.paymentMethod),
    eet: r.eetStatus ? { status: String(r.eetStatus), pok: (r.eetPok as string) ?? null } : null,
    ...(await receiptQr(data, r, reg)),
  };
}

/** QR kód účtenky placené QR platbou — i zaplacené (opakovaný tisk, kopie pro zákazníka); storno bez QR. */
async function receiptQr(data: DataApi, r: RecordData, reg: RecordData | null): Promise<Pick<ReceiptPrint, "qr" | "vs">> {
  if (r.paymentMethod !== "qr" || !reg || toCents(r.amountPaid) <= zero) return { qr: null, vs: (r.vs as string) ?? null };
  const acc = await qrBankAccount(data, reg);
  const vs = (r.vs as string) ?? null;
  if (!acc) return { qr: null, vs };
  return { qr: spayd({ iban: acc.iban, amount: String(r.amountPaid), currency: acc.currency, vs, message: `Uctenka ${r.receiptNum}` }), vs };
}

/** Nejčastěji prodávané položky pokladny za posledních `days` dní (počet řádků účtenek). */
export async function topItems(data: DataApi, registerId: string, days = 30, limit = 24): Promise<string[]> {
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const counts = new Map<string, number>();
  const ids = (await data.find("pos.receipt", { registerId, date: { gte: since } }, { take: 2000 })).map((r) => String(r.id));
  // řádky hromadně po dávkách (ne dotaz za účtenku — běží při každém otevření kasy)
  for (let i = 0; i < ids.length; i += 500)
    for (const l of await data.find("pos.receiptLine", { receiptId: { in: ids.slice(i, i + 500) } }, { take: 100_000 }))
      if (l.itemId) counts.set(String(l.itemId), (counts.get(String(l.itemId)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
}
