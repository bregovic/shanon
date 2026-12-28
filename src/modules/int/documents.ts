/**
 * Doklady ke zpracování (int.document) — mezitabulka vytěžených dokladů.
 *
 * Nový → (vytěžit, mimo transakci: src/server/doc-import.ts) → K kontrole / Připraveno
 * → Zalistovat (koncept faktury, zálohy nebo objednávky v agendě) → Zalistováno.
 *
 * Tady je logika nad daty (v transakci, DataApi): převzetí výsledku, kontrola
 * (partner, součty, duplicita), založení partnera a vytvoření dokladu v agendě.
 */
import { fromCents, mulCents, percentOf, rescale, sumCents, toCents, toScaled } from "@/core/money";
import { vatPayer } from "@/modules/tax/orders";
import { UserError, type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";
import { findDuplicate } from "./duplicates";
import { vendorLineMemory } from "./line-memory";
import type { OcrParty, OcrResult } from "./ocr";
import { createFromRegistry, createPartner, lookupRegistry } from "@/modules/gab/registry-lookup";
import { taxCodeFor as groupTaxCode } from "@/modules/tax/tax-groups";

/** Cíl dokladu → objekt agendy a strana partnera. */
export const TARGETS: Record<string, { object: string; partner: "ap.vendor" | "ar.customer"; field: "vendorId" | "customerId" }> = {
  apInvoice: { object: "ap.invoice", partner: "ap.vendor", field: "vendorId" },
  apAdvance: { object: "ap.advance", partner: "ap.vendor", field: "vendorId" },
  apOrder: { object: "ap.order", partner: "ap.vendor", field: "vendorId" },
  arInvoice: { object: "ar.invoice", partner: "ar.customer", field: "customerId" },
  arAdvance: { object: "ar.advance", partner: "ar.customer", field: "customerId" },
  arOrder: { object: "ar.order", partner: "ar.customer", field: "customerId" },
};

type T = (ref: string, p?: Record<string, string>) => string;

/**
 * Smazání dokladu zalistovaného z integrace (koncept faktury, zálohy, objednávky): integrovaný doklad přejde do
 * stavu Smazáno (výsledek zůstane v historii). Doklad jde znovu vytěžit a zalistovat.
 */
export const documentResultHandlers: Record<string, ObjectHandlers> = Object.fromEntries(
  Object.values(TARGETS).map((tg) => [
    tg.object,
    {
      async afterDelete(ctx, d) {
        let docs: RecordData[];
        try {
          docs = await ctx.data.find("int.document", { resultObject: tg.object, resultId: String(d.id) }, { take: 20 });
        } catch {
          return; // Integrace ve firmě není
        }
        for (const doc of docs) if (doc.status === "listed") await ctx.data.update("int.document", String(doc.id), { status: "deleted" });
      },
    } satisfies ObjectHandlers,
  ]),
);

const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");
const normVat = (s: unknown) => String(s ?? "").replace(/\s/g, "").toUpperCase();
const amount = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n) ? null : n.toFixed(2));
const isoDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
/** číslo na `d` desetinných míst (nečíslo → null) */
const round = (n: number | null | undefined, d: number) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
/** IČO / DIČ jen ve tvaru, který pole přijme (zahraniční registrační číslo „HRB 2367“ by zablokovalo uložení celého vytěžení) */
const regNoOf = (s: unknown) => {
  const d = digits(s);
  return /^\d{6,12}$/.test(d) ? d : null;
};
const vatIdOf = (s: unknown) => {
  const v = normVat(s).replace(/[^0-9A-Z]/g, "");
  return /^[A-Z]{2}[0-9A-Z]{2,14}$/.test(v) ? v : null;
};

/**
 * Řádek z vytěžení v mezích polí: cena na 2 desetinná místa, množství na 4. Cena za kus, která na haléře nedá
 * částku řádku (balení po 10 ks za 138,84), → 1 × částka řádku a množství s cenou do popisu.
 */
export function docLineValues(l: OcrResult["lines"][number]): { description: string; qty: number; unitPrice: number | null; amountNet: string | null } {
  let qty = round(l.qty, 4) || 1;
  const net = round(l.amountNet ?? (l.unitPrice !== null && l.unitPrice !== undefined ? l.unitPrice * (l.qty ?? 1) : null), 2);
  let price = round(l.unitPrice ?? (net !== null ? net / qty : null), 2);
  let description = (l.description ?? "").trim();
  if (net !== null && price !== null && Math.abs(price * qty - net) > 0.005) {
    description = `${description} (${qty} × ${l.unitPrice ?? round(net / qty, 4)})`.trim();
    qty = 1;
    price = net;
  }
  return { description: description.slice(0, 255) || "—", qty, unitPrice: price, amountNet: amount(net) };
}

/** Jsme to my? (podle IČO, DIČ nebo názvu firmy) */
function isUs(p: OcrParty, company: RecordData | null): boolean {
  if (!company) return false;
  if (p.regNo && company.regNo && digits(p.regNo) === digits(company.regNo)) return true;
  if (p.vatId && company.vatId && normVat(p.vatId) === normVat(company.vatId)) return true;
  return !!p.name && !!company.name && p.name.trim().toLowerCase() === String(company.name).trim().toLowerCase();
}

/** Cíl podle druhu dokladu a směru (vystavili jsme ho my, nebo nám). */
export function inferTarget(r: OcrResult, outgoing: boolean): string {
  if (r.docType === "advance") return outgoing ? "arAdvance" : "apAdvance";
  if (r.docType === "order") return outgoing ? "apOrder" : "arOrder"; // naše objednávka u dodavatele / objednávka od odběratele
  return outgoing ? "arInvoice" : "apInvoice";
}

/** Převzít výsledek vytěžení do mezitabulky (hlavička + řádky) a zkontrolovat. */
export async function applyExtraction(data: DataApi, doc: RecordData, r: OcrResult, company: RecordData | null, t: T): Promise<RecordData> {
  const issuerIsUs = isUs(r.issuer, company);
  // u objednávky, kterou jsme vystavili my, je partnerem příjemce
  const other = issuerIsUs ? r.recipient : r.issuer;
  const target = doc.target && doc.target !== "auto" ? String(doc.target) : inferTarget(r, issuerIsUs);
  // „jen vytěžit“ zůstane (účtenka výdaje akce s vyúčtováním deníkem)
  // jistota: strukturovaný ISDOC je vždy jistý; vytěžení ji vrací samo
  const confidence = r.confidence ?? "high";
  const uncertain = (r.uncertainFields ?? []).filter(Boolean).join(", ").slice(0, 255) || null;
  await data.update("int.document", String(doc.id), {
    target,
    docType: r.docType,
    confidence,
    uncertain,
    partnerName: other.name?.slice(0, 120) ?? null,
    regNo: regNoOf(other.regNo),
    vatId: vatIdOf(other.vatId),
    bankAccount: (other.bankAccount ?? other.iban)?.slice(0, 60) ?? null,
    docNumber: r.docNumber?.slice(0, 40) ?? null,
    orderNumber: r.orderNumber?.slice(0, 40) ?? null,
    issueDate: isoDate(r.issueDate),
    taxDate: isoDate(r.taxDate),
    dueDate: isoDate(r.dueDate),
    vs: r.vs ? digits(r.vs).slice(-10) || null : null,
    currencyCode: r.currency?.toUpperCase().slice(0, 3) ?? null,
    amountNet: amount(r.amountNet),
    taxAmount: amount(r.taxAmount),
    amountGross: amount(r.amountGross),
    reverseCharge: !!r.reverseCharge,
    raw: JSON.stringify(r, null, 1),
  });
  for (const l of await data.find("int.documentLine", { documentId: doc.id }, { take: 1000 })) await data.remove("int.documentLine", String(l.id));
  let n = 0;
  for (const l of r.lines ?? []) {
    if (!l.description && l.amountNet === null && l.unitPrice === null) continue;
    await data.create("int.documentLine", {
      documentId: doc.id,
      lineNum: ++n,
      ...docLineValues(l),
      unit: l.unit?.trim().slice(0, 10) || null,
      taxRate: round(l.taxRate, 4),
      khItemCode: l.khItemCode?.slice(0, 4) || null,
      lineKind: l.kind === "goods" || l.kind === "service" ? l.kind : null,
    });
  }
  const checked = await checkDocument(data, (await data.get("int.document", String(doc.id)))!, t);
  // nejisté vytěžení = vždy ke kontrole (i když údaje formálně sedí); opakovaná kontrola po opravě to už nevrací
  if (confidence === "high") return checked;
  const note = t("@INT:DocUncertainMsg", { fields: uncertain ?? "—" });
  return data.update("int.document", String(doc.id), { status: "attention", message: [note, checked.message].filter(Boolean).join(" · ").slice(0, 255) });
}

/**
 * Původce dokladu (komu jdou úkoly): portál → jeho odpovědná osoba; jinak kdo doklad nahrál (je-li to uživatel);
 * jinak odpovědná osoba z Parametrů integrace; jinak nikdo.
 */
export async function docOriginator(data: DataApi, doc: RecordData): Promise<string | null> {
  if ((doc.source === "portal" || doc.source === "app") && doc.portalId) {
    const p = await data.get("int.portal", String(doc.portalId));
    return (p?.responsible as string) || null;
  }
  const by = await data.createdBy?.("int.document", String(doc.id));
  if (by) return by;
  const [p] = await data.find("int.parameters", {}, { take: 1 });
  return (p?.responsible as string) || null;
}

/** Subjekt adresáře podle IČO, jinak DIČ. */
async function findSubject(data: DataApi, doc: RecordData): Promise<RecordData | null> {
  if (doc.regNo) {
    const [s] = await data.find("gab.subject", { regNo: String(doc.regNo) }, { take: 1 });
    if (s) return s;
  }
  if (doc.vatId) {
    const [s] = await data.find("gab.subject", { vatId: String(doc.vatId) }, { take: 1 });
    if (s) return s;
  }
  // bez IČO i DIČ (drobný dodavatel, účtenka): jen jednoznačná shoda přesného názvu
  if (!doc.regNo && !doc.vatId && doc.partnerName) {
    const same = await data.find("gab.subject", { name: String(doc.partnerName).trim() }, { take: 2 });
    if (same.length === 1) return same[0];
  }
  return null;
}

/**
 * Kontrola před zalistováním: partner v agendě, povinné údaje, součty,
 * duplicita. Bez výhrad → Připraveno, jinak K kontrole se seznamem výhrad.
 */
export async function checkDocument(data: DataApi, doc: RecordData, t: T): Promise<RecordData> {
  // jen vytěžit: žádné partnery ani kontroly pro zalistování
  if (doc.target === "none") return data.update("int.document", String(doc.id), { status: "ready", message: t("@INT:DocExtractOnly") });
  const issues: string[] = [];
  const notes: string[] = [];
  const tg = TARGETS[String(doc.target)];
  let partnerId: string | null = null;
  let subjectId: string | null = null;
  let moduleOff = false;
  if (!tg) issues.push(t("@INT:DocNoTarget"));
  else if (doc.paymentState === "employee" && !doc.employeeId && !doc.payerVendorId) issues.push(t("@INT:DocNeedEmployee"));
  else if (doc.payerVendorId) {
    // výdaj účastníka akce: partnerem je účastník (jeho dodavatel), ne obchod z dokladu
    if (tg.partner !== "ap.vendor") issues.push(t("@INT:DocEmployeeTarget"));
    else partnerId = String(doc.payerVendorId);
  }
  else if (doc.employeeId) {
    // účtenka zaplacená zaměstnancem: partnerem je zaměstnanec (dodavatel s profilem ZAM), ne obchod z účtenky
    const emp = await data.get("hr.employee", String(doc.employeeId)).catch(() => null);
    if (!emp) issues.push(t("@INT:DocNoEmployee"));
    else if (tg.partner !== "ap.vendor") issues.push(t("@INT:DocEmployeeTarget"));
    else if (emp.vendorId) partnerId = String(emp.vendorId);
    else notes.push(t("@INT:DocEmployeeVendor", { name: String(emp.name ?? "") }));
  } else {
    try {
      const subj = await findSubject(data, doc);
      subjectId = subj ? String(subj.id) : null;
      const [p] = subj ? await data.find(tg.partner, { subjectId: subj.id }, { take: 1 }) : [];
      partnerId = p ? String(p.id) : null;
      // partner chybí: s IČO / DIČ ho zalistování založí samo (z registru), bez nich ne
      if (!partnerId && !doc.regNo && !doc.vatId) issues.push(t("@INT:DocNoPartner", { name: String(doc.partnerName ?? "?") }));
      else if (!partnerId) notes.push(t("@INT:DocNewPartner", { name: String(doc.partnerName ?? doc.regNo ?? doc.vatId) }));
      else if (p.blocked) issues.push(t("@SYS:PartnerBlocked"));
    } catch {
      issues.push(t("@INT:DocModuleOff"));
      moduleOff = true;
    }
  }
  if (!doc.issueDate) issues.push(t("@INT:DocNoDate"));
  // číslo dokladu dodavatele: dar (potvrzení o daru) ho mít nemusí
  if (!doc.docNumber && doc.docType !== "donation" && (doc.target === "apInvoice" || doc.target === "apAdvance")) issues.push(t("@INT:DocNoNumber"));
  const lines = await data.find("int.documentLine", { documentId: doc.id }, { take: 1000 });
  const gross = doc.amountGross !== null && doc.amountGross !== undefined ? toCents(doc.amountGross) : null;
  const net = doc.amountNet !== null && doc.amountNet !== undefined ? toCents(doc.amountNet) : null;
  const tax = doc.taxAmount !== null && doc.taxAmount !== undefined ? toCents(doc.taxAmount) : null;
  const tol = BigInt(100); // 1 Kč (zaokrouhlení na dokladu)
  const abs = (x: bigint) => (x < BigInt(0) ? -x : x);
  if (gross === null) issues.push(t("@INT:DocNoAmount"));
  if (net !== null && tax !== null && gross !== null && abs(net + tax - gross) > tol) issues.push(t("@INT:DocSumMismatch", { net: fromCents(net), tax: fromCents(tax), gross: fromCents(gross) }));
  if (lines.length && net !== null) {
    const sum = lines.reduce((a, l) => a + toCents(l.amountNet ?? 0), BigInt(0));
    if (abs(sum - net) > tol) issues.push(t("@INT:DocLinesMismatch", { lines: fromCents(sum), net: fromCents(net) }));
  }
  // přenesená daňová povinnost: sazba na řádcích, ale DPH 0 → zeptat se; s příznakem musí existovat skupina DPH PDP
  if (doc.reverseCharge) {
    if (tg && tg.object.endsWith(".invoice") && !(await pdpGroup(data))) issues.push(t("@INT:DocRcNoGroup"));
    else notes.push(t("@INT:DocRcNote"));
  } else if (tax === BigInt(0) && net !== null && net > BigInt(0)) {
    const rated = lines.find((l) => Number(l.taxRate ?? 0) > 0);
    if (rated) issues.push(t("@INT:DocRcSuspect", { rate: String(Number(rated.taxRate)) }));
  }
  // duplicita: stejný soubor, číslo (i jinak zapsané) nebo částka a den — jako první výhrada, ať ji nic neodsune
  const dup = tg && !moduleOff ? await findDuplicate(data, doc, partnerId, t) : null;
  if (dup) issues.unshift(dup);
  return data.update("int.document", String(doc.id), {
    subjectId,
    [tg?.field === "customerId" ? "customerId" : "vendorId"]: partnerId,
    status: issues.length ? "attention" : "ready",
    message: [...issues, ...notes].join(" · ").slice(0, 255) || null,
  });
}

/** obecná slova názvů firem — shoda v nich nic neznamená */
const COMMON_WORDS = new Set(["ceska", "cesky", "ceske", "republika", "czech", "republic", "cz", "praha", "brno", "group", "trading", "holding", "international", "servis", "service", "services", "company", "spolecnost", "the", "and", "pro", "stavby", "obchod"]);

/** Název bez právní formy, diakritiky a interpunkce — slova k porovnání. */
function nameWords(s: string): string[] {
  const n = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/(s\.?\s?r\.?\s?o|spol|a\.?\s?s|v\.?\s?o\.?\s?s|k\.?\s?s|z\.?\s?s|o\.?\s?p\.?\s?s|se|gmbh|co|kg|ag|ltd|llc|inc|sa|sro|as|s|r|o)\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ");
  return n.split(" ").filter((w) => w.length > 1 && !COMMON_WORDS.has(w));
}

/** Je to stejná firma? (registr „---“ / jen DIČ = nelze porovnat → ano; jinak společné slovo názvu) */
export function sameCompany(registry: string, doc: string): boolean {
  const a = nameWords(registry);
  const b = nameWords(doc);
  if (!a.length || !b.length || /^[A-Z]{2}[0-9A-Z]+$/.test(registry.trim())) return true;
  return a.some((w) => b.includes(w) || b.some((x) => (x.length >= 4 && w.startsWith(x)) || (w.length >= 4 && x.startsWith(w))));
}

/** Vytěžená strana dokladu, která je partnerem (podle uloženého výsledku vytěžení). */
function docParty(doc: RecordData): OcrParty | null {
  try {
    const r = JSON.parse(String(doc.raw ?? "")) as OcrResult;
    const name = String(doc.partnerName ?? "").trim().toLowerCase();
    return [r.issuer, r.recipient].find((p) => p?.name && p.name.trim().toLowerCase() === name) ?? r.issuer ?? null;
  } catch {
    return null;
  }
}

/**
 * Hned po vytěžení: IČO / DIČ nového partnera proti registru, ať se špatně přečtené číslo ukáže dřív než při zalistování
 * (tam se partner jiné firmy nezaloží). Nedostupný registr nic nehlásí.
 */
export async function registryIssue(doc: RecordData, t: T, lookup: (query: string) => Promise<{ name: string } | null>): Promise<string | null> {
  const query = String(doc.regNo || doc.vatId || "");
  if (!query || !doc.partnerName || doc.vendorId || doc.customerId || !TARGETS[String(doc.target)]) return null;
  const hit = await lookup(query).catch(() => undefined);
  if (hit === undefined) return null;
  if (!hit) return t("@INT:DocNotInRegistry", { query });
  return sameCompany(hit.name, String(doc.partnerName)) ? null : t("@INT:DocPartnerMismatch", { query, registry: hit.name, doc: String(doc.partnerName) });
}

/**
 * Založit partnera z registru (ARES podle IČO, VIES podle DIČ), jinak z vytěžených údajů — pak upozornit, že ho registr
 * neověřil. Registr bez názvu (VIES u německých firem vrací jen DIČ) → název a adresa z dokladu.
 */
export async function createDocPartner(data: DataApi, doc: RecordData, t: T): Promise<RecordData> {
  const tg = TARGETS[String(doc.target)];
  if (!tg) throw new UserError("@INT:DocNoTarget");
  const name = String(doc.partnerName || doc.regNo || doc.vatId || "?").slice(0, 120);
  const party = docParty(doc);
  const address = async (subjectId: string) => {
    if (!party?.street && !party?.city) return;
    if ((await data.find("gab.address", { subjectId }, { take: 1 })).length) return;
    await data.create("gab.address", { subjectId, kind: "registered", street: party.street?.slice(0, 120) ?? null, city: party.city?.slice(0, 80) ?? null, zipCode: party.zip?.slice(0, 10) ?? null });
  };
  let subj = await findSubject(data, doc);
  if (!subj) {
    const query = String(doc.regNo || doc.vatId || "");
    let id: string | null = null;
    if (query) {
      // špatně přečtené IČO může patřit jiné firmě: název z registru musí odpovídat dokladu
      const hit = await lookupRegistry(data, query).catch(() => null);
      if (hit && doc.partnerName && !sameCompany(hit.name, String(doc.partnerName)))
        throw new UserError("@INT:DocPartnerMismatch", { query, registry: hit.name, doc: String(doc.partnerName) });
      if (hit) id = await createFromRegistry(data, query, {}).catch(() => null);
    }
    if (id) {
      subj = await data.get("gab.subject", id);
      // registr DIČ potvrdil, ale název nezveřejňuje → z dokladu
      if (subj && doc.partnerName && (String(subj.name) === String(subj.vatId) || String(subj.name) === "---")) {
        subj = await data.update("gab.subject", id, { name });
        await address(id);
      }
    } else {
      const cc = String(doc.vatId ?? "").slice(0, 2);
      subj = await data.create("gab.subject", { name, regNo: doc.regNo ?? null, vatId: doc.vatId ?? null, ...(/^[A-Z]{2}$/.test(cc) ? { country: cc === "EL" ? "GR" : cc } : {}) });
      await address(String(subj.id));
      data.warn?.("@INT:DocPartnerUnverified", { name });
    }
    if (subj?.vatReliability === "unreliable") data.warn?.("@INT:DocPartnerUnreliable", { name: String(subj.name) });
  }
  const [has] = await data.find(tg.partner, { subjectId: subj!.id }, { take: 1 });
  if (!has) {
    await createPartner(data, String(subj!.id), tg.partner);
  }
  return checkDocument(data, (await data.get("int.document", String(doc.id)))!, t);
}

/** Daňový kód podle sazby a směru (nákup = vstup, prodej = výstup); `reverse` = kód přenesené povinnosti (nákup). */
export async function taxCodeFor(data: DataApi, rate: number | null, direction: "input" | "output", reverse = false): Promise<string | null> {
  if (rate === null || rate === undefined) return null;
  const want = reverse && direction === "input" && rate > 0;
  const codes = (await data.find("tax.taxCode", { direction }, { take: 200 })).filter((c) => !!c.reverseCharge === want);
  const hit = codes.find((c) => Math.abs(Number(c.rate) - rate) < 0.01);
  return hit ? String(hit.id) : null;
}

/** Skupina DPH tuzemské přenesené povinnosti (kód PDP z výchozího nastavení daní). */
async function pdpGroup(data: DataApi): Promise<string | null> {
  try {
    const [g] = await data.find("tax.taxGroup", { code: "PDP" }, { take: 1 });
    return g ? String(g.id) : null;
  } catch {
    return null; // modul Daně ve firmě není
  }
}

/**
 * Položka DPH podle sazby: první položka DPH (podle kódu), kterou některá skupina DPH převádí na běžný kód s touto
 * sazbou (21 → S21/Z21, 0 → MIMO/OSV). Řádek pak dostane kód z kombinace se skupinou hlavičky (PDP → PPDP21),
 * ne ruční kód — změna skupiny na hlavičce ho přepočte.
 */
async function itemGroupsByRate(data: DataApi, side: "sales" | "purchase"): Promise<(rate: number) => string | null> {
  const rows = await data.find("tax.taxGroupCode", {}, { take: 1000 });
  const codes = new Map((await data.find("tax.taxCode", {}, { take: 500 })).map((c) => [String(c.id), c]));
  const items = new Map((await data.find("tax.itemTaxGroup", {}, { take: 500 })).map((g) => [String(g.id), String(g.code)]));
  const col = side === "sales" ? "salesCodeId" : "purchaseCodeId";
  const cands = rows
    .map((r) => ({ item: String(r.itemTaxGroupId), code: codes.get(String(r[col])) }))
    .filter((x) => x.code && !x.code.reverseCharge && items.has(x.item))
    .sort((a, b) => items.get(a.item)!.localeCompare(items.get(b.item)!));
  return (rate) => cands.find((x) => Math.abs(Number(x.code!.rate) - rate) < 0.01)?.item ?? null;
}

/**
 * Jednotkové ceny řádků s DPH (neplátce). Základ řádku × (1 + sazba), cena za jednotku na haléře; rozdíl
 * ze zaokrouhlení (do 1 Kč, u velkých dokladů do 0,5 %) proti celkem dokladu dorovná největší řádek s množstvím 1. Větší rozdíl (chybějící
 * řádek) zůstane — ukáže ho kontrola součtu konceptu.
 */
export function grossPrices(lines: RecordData[], doc: RecordData): string[] {
  const docRate = rateOf(doc);
  const out = lines.map((l) => {
    const qty = toScaled(l.qty ?? 1, 4) || BigInt(10000);
    const net = l.amountNet !== null && l.amountNet !== undefined ? toCents(l.amountNet) : mulCents(l.qty ?? 1, 4, l.unitPrice ?? 0, 2);
    const rate = l.taxRate === null || l.taxRate === undefined ? (docRate ?? 0) : Number(l.taxRate);
    const gross = net + percentOf(net, rate);
    return { qty, unit: rescale((gross * BigInt(100000)) / qty, 1, 0) }; // haléře za jednotku (o místo přesněji, pak zaokrouhlit)
  });
  const total = sumCents(out.map((x) => rescale(x.unit * x.qty, 6, 2)));
  const diff = doc.amountGross !== null && doc.amountGross !== undefined ? toCents(doc.amountGross) - total : BigInt(0);
  const limit = BigInt(100) > total / BigInt(200) ? BigInt(100) : total / BigInt(200); // 1 Kč, u velkých dokladů 0,5 %
  if (diff !== BigInt(0) && diff >= -limit && diff <= limit) {
    const ones = out.map((x, i) => ({ x, i })).filter(({ x }) => x.qty === BigInt(10000));
    if (ones.length) {
      const big = ones.reduce((a, b) => (b.x.unit > a.x.unit ? b : a));
      big.x.unit += diff;
    }
  }
  return out.map((x) => fromCents(x.unit));
}

/** Sazba z částek (DPH / základ), zaokrouhlená na známou sazbu. */
const rateOf = (doc: RecordData) => {
  const n = Number(doc.amountNet ?? 0);
  const x = Number(doc.taxAmount ?? 0);
  if (!n) return null;
  const r = (x / n) * 100;
  return [0, 10, 12, 15, 21].reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a), 0);
};

/**
 * Zalistovat (tlačítko i automatický krok workflow): chybějící partner se založí (registr podle IČO / DIČ),
 * vznikne koncept dokladu v agendě s řádky a přiloží se k němu původní soubor.
 */
export async function listDocumentFull(data: DataApi, doc: RecordData, t: T): Promise<{ object: string; id: string; title: string }> {
  if (doc.status !== "ready" && doc.status !== "attention") throw new UserError("@SYS:Locked");
  let d = await checkDocument(data, doc, t);
  const tg = TARGETS[String(d.target)];
  if (tg && !d[tg.field] && d.employeeId) {
    await employeeVendor(data, String(d.employeeId));
    d = await checkDocument(data, d, t);
  } else if (tg && !d[tg.field] && (d.regNo || d.vatId)) d = await createDocPartner(data, d, t);
  const out = await listDocument(data, d, t);
  await data.copyAttachments?.("int.document", String(doc.id), out.object, out.id);
  return out;
}

/** Dimenze z dokladu ke zpracování (akce v Portálu) na řádky dokladu — jen vyplněné, jinak výchozí řádku. */
const docDims = (doc: RecordData): RecordData => Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`dim${n}`, doc[`dim${n}`]]).filter(([, v]) => v));

/**
 * Dodavatel zaměstnance pro proplácení výdajů: subjekt (osoba) + dodavatel s účtovacím profilem ZAM (333),
 * odkaz na kartě zaměstnance. Už existuje → jeho id.
 */
export async function employeeVendor(data: DataApi, employeeId: string): Promise<string> {
  const emp = await data.get("hr.employee", employeeId);
  if (!emp) throw new UserError("@INT:DocNoEmployee");
  if (emp.vendorId && (await data.get("ap.vendor", String(emp.vendorId)))) return String(emp.vendorId);
  const subj = await data.create("gab.subject", { name: String(emp.name || emp.personalNum).slice(0, 120), type: "person" });
  const vendor = await createPartner(data, String(subj.id), "ap.vendor");
  const [zam] = await data.find("ap.postingProfile", { code: "ZAM" }, { take: 1 });
  if (zam) await data.update("ap.vendor", String(vendor.id), { postingProfileId: zam.id });
  await data.update("hr.employee", employeeId, { vendorId: vendor.id });
  return String(vendor.id);
}

/**
 * Doklad bez DPH od dodavatele se samovyměřením (pořízení z EU, služba ze zahraničí): daň přizná odběratel podle
 * položky, ne podle nulové sazby na dokladu. Položka DPH položky (jinak její skupiny), když kombinace se skupinou
 * hlavičky dává kód s přenesením daně; jinak null.
 */
async function selfAssessedItemGroup(data: DataApi, headerGroup: unknown, itemId: string, side: "sales" | "purchase"): Promise<string | null> {
  if (!headerGroup) return null;
  const item = await data.get("inv.item", itemId);
  const ig = item ? (item.itemTaxGroupId ?? (await data.get("inv.itemGroup", String(item.groupId)))?.itemTaxGroupId ?? null) : null;
  if (!ig) return null;
  const code = await groupTaxCode(data, headerGroup, ig, side);
  const tc = code ? await data.get("tax.taxCode", code) : null;
  return tc?.reverseCharge ? String(ig) : null;
}

/** Položky pro druhy řádků (Parametry integrace); bez modulu Zásoby nebo nastavení prázdné. */
async function kindItems(data: DataApi): Promise<Record<string, string>> {
  const [p] = await data.find("int.parameters", {}, { take: 1 });
  const out: Record<string, string> = {};
  if (p?.goodsItemId) out.goods = String(p.goodsItemId);
  if (p?.serviceItemId) out.service = String(p.serviceItemId);
  return out;
}

/** Zalistovat: koncept dokladu v agendě (faktura, záloha, objednávka) s řádky. */
export async function listDocument(data: DataApi, doc: RecordData, t: T): Promise<{ object: string; id: string; title: string }> {
  if (doc.status !== "ready" && doc.status !== "attention") throw new UserError("@SYS:Locked");
  const checked = await checkDocument(data, doc, t);
  const tg = TARGETS[String(checked.target)];
  if (!tg) throw new UserError("@INT:DocNoTarget");
  const partnerId = checked[tg.field];
  if (!partnerId) throw new UserError("@INT:DocNoPartner", { name: String(doc.partnerName ?? "?") });
  const [cur] = checked.currencyCode ? await data.find("sys.currency", { code: String(checked.currencyCode) }, { take: 1 }) : [];
  const direction = tg.partner === "ap.vendor" ? "input" : "output";
  const description = String(checked.partnerName ?? checked.docNumber ?? "").slice(0, 255) || null;
  const rc = !!checked.reverseCharge;
  const common: RecordData = { [tg.field]: partnerId, currencyId: cur?.id ?? null, description };
  let header: RecordData;
  const kind = tg.object.split(".")[1];
  if (kind === "invoice") {
    header = await data.create(tg.object, {
      ...common,
      ...(tg.partner === "ap.vendor"
        ? {
            externalNum: checked.docNumber ?? null,
            docType: checked.docType === "receipt" || checked.docType === "donation" ? checked.docType : "invoice",
            // úhrada z nahrání: zaplacený doklad nejde do platebního příkazu
            paymentState: checked.paymentState === "paid" ? "paid" : checked.paymentState === "employee" || checked.employeeId ? "employee" : "toPay",
            ...(checked.paymentMethodId ? { paymentMethodId: checked.paymentMethodId } : {}),
          }
        : {}),
      // přenesená povinnost: skupina DPH PDP (jinak skupina partnera — doplní faktura sama)
      ...(rc ? { taxGroupId: await pdpGroup(data) } : {}),
      invoiceDate: checked.issueDate,
      taxDate: checked.taxDate ?? checked.issueDate,
      dueDate: checked.dueDate ?? null,
      vs: checked.vs ?? null,
    });
  } else if (kind === "advance") {
    header = await data.create(tg.object, {
      ...common,
      ...(tg.partner === "ap.vendor" ? { externalNum: checked.docNumber ?? null } : {}),
      issueDate: checked.issueDate,
      dueDate: checked.dueDate ?? null,
      vs: checked.vs ?? null,
      amount: checked.amountGross,
    });
  } else {
    header = await data.create(tg.object, { ...common, externalRef: (checked.docNumber ?? checked.orderNumber ?? null) && String(checked.docNumber ?? checked.orderNumber).slice(0, 20), orderDate: checked.issueDate });
  }
  if (kind !== "advance") {
    const lineObj = `${tg.object}Line`;
    const headerField = kind === "invoice" ? "invoiceId" : "orderId";
    const lines = await data.find("int.documentLine", { documentId: doc.id }, { orderBy: { lineNum: "asc" }, take: 1000 });
    // DPH řádku: se skupinou DPH na hlavičce položka DPH podle sazby (kód dá kombinace skupin), jinak kód podle sazby
    const side = direction === "input" ? "purchase" : "sales";
    const headerGroup = kind === "invoice" ? ((await data.get(tg.object, String(header.id)))?.taxGroupId ?? null) : null;
    const byRate = headerGroup ? await itemGroupsByRate(data, side) : null;
    const lineTax = async (rate: number | null): Promise<RecordData> => {
      const ig = rate !== null && byRate ? byRate(rate) : null;
      if (ig && (await groupTaxCode(data, headerGroup, ig, side))) return { itemTaxGroupId: ig };
      return { taxCodeId: await taxCodeFor(data, rate, direction, rc) };
    };
    // přijatý doklad: položka podle druhu řádku z Parametrů integrace (účet a DPH dá její skupina položek)
    const kindItem = tg.partner === "ap.vendor" ? await kindItems(data) : {};
    // neplátce DPH: daň z přijatého dokladu je jeho náklad → řádky v cenách s DPH (kód bez daně), celkem = celkem dokladu
    const inclTax = kind === "invoice" && direction === "input" && !rc && !(await vatPayer(data));
    const prices = inclTax ? grossPrices(lines, checked) : null;
    // účet a nárok na odpočet jako na minulých fakturách dodavatele (majetek má účet z karty)
    const memory = lineObj === "ap.invoiceLine" && !doc.faAssetId ? await vendorLineMemory(data, String(partnerId), !checked.employeeId && !checked.payerVendorId) : () => ({});
    if (lines.length) {
      for (const [i, l] of lines.entries()) {
        const itemId = l.lineKind ? (kindItem[String(l.lineKind)] ?? null) : null;
        const rate = l.taxRate === null || l.taxRate === undefined ? rateOf(checked) : Number(l.taxRate);
        const selfTax = itemId && !rate ? await selfAssessedItemGroup(data, headerGroup, itemId, side) : null;
        await data.create(lineObj, {
          [headerField]: header.id,
          ...(itemId ? { itemId } : {}),
          description: String(l.description ?? "—").slice(0, 255),
          qty: l.qty ?? 1,
          unitPrice: prices ? prices[i] : (l.unitPrice ?? l.amountNet ?? 0),
          ...(selfTax ? { itemTaxGroupId: selfTax } : await lineTax(rate)),
          ...memory(l.description),
          ...(kind === "invoice" && l.khItemCode ? { khItemCode: l.khItemCode } : {}),
          ...(lineObj === "ap.invoiceLine" && doc.faAssetId ? { faAssetId: doc.faAssetId } : {}),
          ...docDims(doc),
        });
      }
    } else {
      // bez řádků: jeden řádek za celý základ
      await data.create(lineObj, {
        [headerField]: header.id,
        description: String(checked.docNumber ? `${t("@INT:DocLineText")} ${checked.docNumber}` : t("@INT:DocLineText")).slice(0, 255),
        qty: 1,
        unitPrice: (inclTax ? checked.amountGross : checked.amountNet) ?? checked.amountGross ?? 0,
        ...(await lineTax(rateOf(checked))),
        ...memory(null),
        ...(lineObj === "ap.invoiceLine" && doc.faAssetId ? { faAssetId: doc.faAssetId } : {}),
        ...docDims(doc),
      });
    }
  }
  const numField = kind === "invoice" ? "invoiceNum" : kind === "advance" ? "advanceNum" : "orderNum";
  const fresh = (await data.get(tg.object, String(header.id)))!;
  const title = String(fresh[numField] ?? "");
  // kontrola: celkem konceptu = celkem dokladu (jiné DPH na řádcích, chybějící řádek) — upozornit, koncept zůstane
  let message: string | null = (checked.message as string) ?? null;
  if (kind === "invoice" && checked.amountGross !== null && checked.amountGross !== undefined && fresh.amountGross !== null && fresh.amountGross !== undefined) {
    const diff = toCents(fresh.amountGross) - toCents(checked.amountGross);
    if (diff > BigInt(100) || diff < BigInt(-100)) {
      const params = { invoice: String(fresh.amountGross), doc: String(checked.amountGross) };
      data.warn?.("@INT:DocListSumDiff", params);
      message = t("@INT:DocListSumDiff", params).slice(0, 255);
    }
  }
  await data.update("int.document", String(doc.id), { status: "listed", resultObject: tg.object, resultId: String(header.id), resultTitle: title, message });
  return { object: tg.object, id: String(header.id), title };
}
