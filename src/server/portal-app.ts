/**
 * Aplikace Portál — agendy přihlášeného (podle firmy a druhu přístupu) a podání dokladů.
 *
 * Podání = Doklad ke zpracování (`int.document`, zdroj „app“) s přílohou, odesílatelem z ověřené identity
 * a poznámkou; účtenka zaměstnance nese `employeeId` (zalistuje se na jeho dodavatele s profilem ZAM).
 * Firmu a agendu ověřuje server vždy znovu (identita z relace, nastavení portálu firmy). Limity a protokol
 * jako u veřejného portálu (`int.portalUpload`). Vytěžení se spustí hned po přijetí (na pozadí), jinak dávka.
 *
 * Majetek (modul fa): dodavatel přiřazený ke kartě (`fa.assetVendor`) vybere u dokladu kartu (řádky faktury ji
 * převezmou) a má agendu Výkaz práce — hodiny, materiál a fotky / protokoly ke schválení (`fa.workReport`).
 * Zaměstnanec s platným vztahem má agendu Docházka a práce: den, hodiny, kde (karta z podmínek), co dělal, fotky
 * → `hr.attendance` (nahradí předvyplněný den; 0 h = nepracoval), přehled měsíce s počtem dnů / hodin.
 * Zaměstnanec, jehož subjekt v adresáři je zároveň dodavatelem (OSVČ s IČO), má pod stejným přihlášením i agendy
 * dodavatele povolené portálem (faktura, záloha…); doklad jde na dodavatele podle IČO z vytěžení, ne na proplacení.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type DataApi, type RecordData } from "@/core/module";
import { toCents } from "@/core/money";
import { ADMIN } from "@/core/security";
import { PORTAL_CAPS, sniffPortalFile } from "@/modules/int/portal";
import { kmRate } from "@/modules/gab/expenses";
import { saveAttendeeAccount, subjectAccounts } from "@/modules/gab/settle-transfers";
import { hoursBetween, recordAbsence, recordWorkDay, workDayInfo } from "@/modules/hr/attendance";
import { inTenant, type Ctx } from "./data";
import { prisma } from "./db";
import { addFile } from "./docuref";
import { getT } from "./i18n";
import { companyModules } from "./modules";
import type { PortalCompany, PortalIdentity } from "./portal-auth";

/** Agenda Portálu: doklady dodavatele (podle povolených druhů portálu) a zaměstnance. */
export type PortalAgenda = "invoice" | "advance" | "order" | "other" | "receipt" | "companyDoc" | "workReport" | "request" | "attendance" | "absence" | "eventExpense";
const TARGET: Record<PortalAgenda, string> = { invoice: "apInvoice", advance: "apAdvance", order: "apOrder", other: "auto", receipt: "apInvoice", companyDoc: "auto", workReport: "auto", request: "auto", attendance: "auto", absence: "auto", eventExpense: "apInvoice" };

/** Akce, na kterou účastník posílá výdaje (Portál pro výdaje u akce): účastníci pro volbu Za koho, `me` = on sám. */
export interface PortalEvent {
  id: string;
  title: string;
  start: string;
  me: string;
  attendees: { id: string; name: string }[];
  /** cestovní náhrady: sazba za km a cena paliva (bez sazby jízdu autem nejde zapsat) */
  carRate: number | null;
  fuelPrice: number | null;
  /** vzájemné placení vyúčtování: účet pro vrácení (zadat jde kdykoli) */
  account: { mine: string | null } | null;
}

/**
 * Akce dodavatele (kontakt portálu → dodavatel → subjekt; nebo e-mail účastníka) se zapnutým Portálem pro výdaje,
 * od 90 dnů po konci do 60 dnů před začátkem. Dotazy hromadně (účastníci, akce, jejich účastníci).
 */
async function vendorEvents(api: DataApi, identity: PortalIdentity, c: PortalCompany, modules: ReadonlySet<string>): Promise<PortalEvent[]> {
  if (identity.kind !== "vendor" || !modules.has("ap")) return [];
  const contact = await api.get("int.portalContact", c.refId);
  const vendor = contact?.vendorId ? await api.get("ap.vendor", String(contact.vendorId)) : null;
  const mine = [
    ...(vendor?.subjectId ? await api.find("gab.eventAttendee", { subjectId: vendor.subjectId }, { take: 500 }) : []),
    ...(await api.find("gab.eventAttendee", { email: identity.login }, { take: 500 })),
  ];
  const ids = [...new Set(mine.map((a) => String(a.eventId)))];
  if (!ids.length) return [];
  const now = Date.now();
  const events = (await api.find("gab.event", { id: { in: ids } }, { take: ids.length })).filter(
    (e) => e.expensePortal && e.expensePortal !== "none" && !e.cancelled && Date.parse(String(e.start)) <= now + 60 * 86_400_000 && Date.parse(String(e.end || e.start)) >= now - 90 * 86_400_000,
  );
  if (!events.length) return [];
  const all = await api.find("gab.eventAttendee", { eventId: { in: events.map((e) => String(e.id)) } }, { take: 10_000 });
  // vyúčtovaná akce (vystavené pohledávky účastníkům) už výdaje nebere — podíly by nesouhlasily s vystavenými fakturami
  const settled = new Set(all.filter((a) => a.claimInvoiceId).map((a) => String(a.eventId)));
  const meOf = (e: RecordData) => mine.find((a) => String(a.eventId) === String(e.id))!;
  const mutual = (e: RecordData) => e.settleType === "journal" && e.settlePayment === "mutual";
  const subj = [...new Set(events.filter(mutual).map((e) => String(meOf(e).subjectId ?? "")).filter(Boolean))];
  const accs = await subjectAccounts(api, subj);
  return events
    .filter((e) => !settled.has(String(e.id)))
    .sort((a, b) => String(b.start).localeCompare(String(a.start)))
    .map((e) => ({
      id: String(e.id),
      title: String(e.title),
      start: String(e.start),
      me: String(mine.find((a) => String(a.eventId) === String(e.id))!.id),
      // sazba za km podle výpočtu jízdného (zákon / mezi přáteli)
      carRate: kmRate(e) > 0 ? kmRate(e) : null,
      fuelPrice: Number(e.fuelPrice ?? 0) > 0 ? Number(e.fuelPrice) : null,
      account: mutual(e) ? { mine: accs.get(String(meOf(e).subjectId ?? ""))?.label ?? null } : null,
      attendees: all
        .filter((a) => String(a.eventId) === String(e.id))
        .map((a) => ({ id: String(a.id), name: String(a.name || a.email || "") }))
        .sort((x, y) => x.name.localeCompare(y.name, "cs")),
    }));
}

/** Docházka a práce zaměstnance v Portálu: předvyplnění, karty majetku a zapsané dny aktuálního měsíce. */
export interface PortalWork {
  dayHours: number;
  rateUnit: "day" | "hour" | null;
  dayStart: string | null;
  assets: PortalAsset[];
  month: string;
  days: { date: string; hours: number; asset: string | null; note: string | null }[];
  /** kalendář měsíce: práce, svátky, nepřítomnost (`kind` = popisek druhu) */
  calendar: { date: string; kind: string; label: string; hours: number; start: string | null; end: string | null; asset: string | null; address: string | null; note: string | null; planned: boolean }[];
}

/** Způsob úhrady dokladu zaměstnance se zaškrtnutým „Pro Portál“ (firemní karta…) — doklad zaplacený tímto způsobem. */
export interface PortalPayMethod {
  id: string;
  label: string;
}

export interface PortalAgendaInfo {
  id: PortalAgenda;
  label: string;
  hint: string;
}

async function companyCtx(identity: PortalIdentity, c: PortalCompany, client: PrismaClient): Promise<Ctx> {
  const tenant = await client.sysTenant.findUniqueOrThrow({ where: { id: identity.tenantId }, include: { modules: true, users: { where: { role: "admin" }, take: 1 } } });
  return {
    tenantId: identity.tenantId,
    companyId: c.companyId,
    userId: String(tenant.users[0]?.id ?? identity.tenantId),
    userName: `Portál · ${c.name || identity.login}`,
    role: "admin",
    perms: ADMIN,
    modules: await companyModules(identity.tenantId, c.companyId, tenant.modules.map((m) => m.moduleId), client),
    extensions: new Set(),
    lang: "cs",
  };
}

export interface PortalAsset {
  id: string;
  label: string;
  /** adresa místa (Umístění na kartě majetku) — v Portálu s odkazem na mapu */
  address?: string | null;
}

/** Žádosti zaměstnance v Portálu: nabízené druhy a zůstatek dovolené (hodiny) platného vztahu. */
export interface PortalRequests {
  kinds: { id: string; label: string }[];
  vacationLeft: number | null;
}

const REQUEST_KINDS = ["vacation", "sickDay", "doctor", "trip", "homeOffice", "compOff", "overtime", "unpaid"];

async function employeeRequests(api: DataApi, identity: PortalIdentity, c: PortalCompany, modules: ReadonlySet<string>, t: (r: string) => string): Promise<PortalRequests | null> {
  if (identity.kind !== "employee" || !modules.has("hr")) return null;
  const today = new Date().toISOString().slice(0, 10);
  const [emps, params] = await Promise.all([api.find("hr.employment", { employeeId: c.refId }, { take: 20 }), api.find("hr.parameters", {}, { take: 1 })]);
  const valid = emps.filter((e) => String(e.startDate).slice(0, 10) <= today && (!e.endDate || String(e.endDate).slice(0, 10) >= today));
  const future = emps.filter((e) => String(e.startDate).slice(0, 10) > today);
  const emp = valid.find((e) => e.kind === "full" || e.kind === "part") ?? valid[0] ?? future[0];
  // spolupráce nežádá — nepřítomnost zapíše sám (agenda Nepřítomnost)
  if (!emp || emp.kind === "contractor") return null;
  const kinds = REQUEST_KINDS.filter((k) => k !== "sickDay" || Number(params[0]?.sickDays ?? 0) > 0);
  return { kinds: kinds.map((k) => ({ id: k, label: t(`@HR:Ak${k[0].toUpperCase()}${k.slice(1)}`) })), vacationLeft: emp.vacationLeft === null || emp.vacationLeft === undefined ? null : Number(emp.vacationLeft) };
}

async function employeeWork(api: DataApi, identity: PortalIdentity, c: PortalCompany, modules: ReadonlySet<string>, t: (r: string) => string, month = new Date().toISOString().slice(0, 7)): Promise<PortalWork | null> {
  if (identity.kind !== "employee" || !modules.has("hr")) return null;
  const info = await workDayInfo(api, c.refId, month);
  if (!info) return null;
  const ids = [...new Set([...info.assetIds, ...info.calendar.map((d) => d.assetId).filter((x): x is string => !!x)])];
  const assets = ids.length && modules.has("fa") ? await api.find("fa.asset", { id: { in: ids } }, { take: ids.length, orderBy: { assetNum: "asc" } }) : [];
  const label = new Map(assets.map((a) => [String(a.id), String(a.name)]));
  const address = new Map(assets.map((a) => [String(a.id), String(a.location ?? "").trim() || null]));
  return {
    dayHours: info.dayHours,
    rateUnit: info.rateUnit,
    dayStart: info.dayStart,
    calendar: info.calendar.map((d) => ({ ...d, label: t(`@HR:Ak${d.kind[0].toUpperCase()}${d.kind.slice(1)}`), asset: d.assetId ? (label.get(d.assetId) ?? null) : null, address: d.assetId ? (address.get(d.assetId) ?? null) : null, assetId: undefined })),
    assets: assets.filter((a) => info.assetIds.includes(String(a.id))).map((a) => ({ id: String(a.id), label: label.get(String(a.id))!, address: address.get(String(a.id)) ?? null })),
    month,
    days: info.days.map((d) => ({ date: d.date, hours: d.hours, asset: d.assetId ? (label.get(d.assetId) ?? null) : null, note: d.note })),
  };
}

/** Zaměstnanec, který je zároveň dodavatelem (OSVČ: jeho subjekt má IČO a kartu dodavatele). */
async function employeeIsVendor(api: DataApi, identity: PortalIdentity, c: PortalCompany, modules: ReadonlySet<string>): Promise<boolean> {
  if (identity.kind !== "employee" || !modules.has("ap")) return false;
  const emp = await api.get("hr.employee", c.refId);
  if (!emp?.subjectId) return false;
  // subjekt s IČO a kartou dodavatele (i když je zároveň dodavatelem pro proplácení)
  const subj = await api.get("gab.subject", String(emp.subjectId));
  if (!String(subj?.regNo ?? "").trim()) return false;
  return (await api.find("ap.vendor", { subjectId: emp.subjectId }, { take: 1 })).length > 0;
}

/** Karty majetku, ke kterým je dodavatel (kontakt portálu) přiřazený — jen nevyřazené. */
async function vendorAssets(api: DataApi, identity: PortalIdentity, c: PortalCompany, modules: ReadonlySet<string>): Promise<PortalAsset[]> {
  if (identity.kind !== "vendor" || !modules.has("fa")) return [];
  const contact = await api.get("int.portalContact", c.refId);
  if (!contact?.vendorId) return [];
  const links = await api.find("fa.assetVendor", { vendorId: contact.vendorId, active: true }, { take: 500 });
  if (!links.length) return [];
  const assets = await api.find("fa.asset", { id: { in: links.map((l) => String(l.assetId)) }, status: { in: ["acquiring", "inUse"] } }, { take: 500, orderBy: { assetNum: "asc" } });
  return assets.map((a) => ({ id: String(a.id), label: `${a.assetNum} · ${a.name}${a.location ? ` (${a.location})` : ""}` }));
}

/** Agendy firmy pro přihlášeného (dodavatel: druhy povolené portálem; zaměstnanec: účtenka + doklad pro firmu). */
export async function portalAgendas(
  identity: PortalIdentity,
  companyId: string,
  client: PrismaClient = prisma,
): Promise<{ agendas: PortalAgendaInfo[]; maxFileMb: number; maxFiles: number; assets: PortalAsset[]; requests: PortalRequests | null; work: PortalWork | null; payMethods: PortalPayMethod[]; events: PortalEvent[] } | null> {
  const c = identity.companies.find((x) => x.companyId === companyId);
  if (!c) return null;
  const ctx = await companyCtx(identity, c, client);
  const t = await getT("cs", identity.tenantId);
  const [portal, vAssets, requests, work, alsoVendor, methods, events] = await inTenant(
    ctx,
    async (s) =>
      [
        await s.sys().api().get("int.portal", c.portalId),
        await vendorAssets(s.sys().api(), identity, c, ctx.modules),
        await employeeRequests(s.sys().api(), identity, c, ctx.modules, t),
        await employeeWork(s.sys().api(), identity, c, ctx.modules, t),
        await employeeIsVendor(s.sys().api(), identity, c, ctx.modules),
        identity.kind === "employee" && ctx.modules.has("bank") ? await s.sys().api().find("bank.paymentMethod", { portal: true }, { take: 50, orderBy: { code: "asc" } }) : [],
        await vendorEvents(s.sys().api(), identity, c, ctx.modules),
      ] as const,
    client,
  );
  if (!portal) return null;
  const vendorKinds = (["invoice", "advance", "order", "other"] as const).filter((k) => portal[`allow${k[0].toUpperCase()}${k.slice(1)}`] !== false);
  const ids: PortalAgenda[] = identity.kind === "employee" ? ["receipt", "companyDoc", ...(alsoVendor ? vendorKinds.filter((k) => k !== "other") : [])] : [...vendorKinds];
  if (vAssets.length) ids.push("workReport");
  if (events.length) ids.unshift("eventExpense");
  // zaměstnanec vybírá u dokladu dodavatele kartu z podmínek spolupráce
  const assets = identity.kind === "employee" ? (alsoVendor ? (work?.assets ?? []) : []) : vAssets;
  if (requests) ids.unshift("request");
  else if (work) ids.unshift("absence");
  if (work) ids.unshift("attendance");
  const key = (k: string) => k[0].toUpperCase() + k.slice(1);
  return {
    agendas: ids.map((id) => ({ id, label: t(`@INT:Agenda${key(id)}`), hint: t(`@INT:Agenda${key(id)}Hint`) })),
    maxFileMb: Math.min(PORTAL_CAPS.maxFileMb, Number(portal.maxFileMb ?? 10)),
    maxFiles: Math.min(PORTAL_CAPS.maxFiles, Number(portal.maxFiles ?? 5)),
    assets,
    requests,
    work,
    payMethods: methods.filter((m) => !m.blocked).map((m) => ({ id: String(m.id), label: String(m.name) })),
    events,
  };
}

/** Kalendář pracovníka za měsíc (RRRR-MM) — přepínání měsíců v Portálu. */
export async function portalCalendar(identity: PortalIdentity, companyId: string, month: string, client: PrismaClient = prisma): Promise<PortalWork | null> {
  const c = identity.companies.find((x) => x.companyId === companyId);
  if (!c || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const ctx = await companyCtx(identity, c, client);
  const t = await getT("cs", identity.tenantId);
  return inTenant(ctx, (s) => employeeWork(s.sys().api(), identity, c, ctx.modules, t, month), client);
}

/** Číslo účtu pro vrácení u akce se vzájemným placením: jen akce, kterou přihlášený v Portálu vidí; uloží se k jeho subjektu. */
export async function portalEventAccount(identity: PortalIdentity, companyId: string, eventId: string, account: string, client: PrismaClient = prisma): Promise<string | null> {
  const c = identity.companies.find((x) => x.companyId === companyId);
  if (!c) throw new UserError("@INT:AppError");
  const ctx = await companyCtx(identity, c, client);
  return inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const ev = (await vendorEvents(api, identity, c, ctx.modules)).find((e) => e.id === eventId);
      if (!ev?.account) throw new UserError("@INT:AppError");
      const me = await api.get("gab.eventAttendee", ev.me);
      return me ? saveAttendeeAccount(api, me, account) : "?";
    },
    client,
  );
}

export interface PortalSubmitResult {
  ok: boolean;
  error?: string;
  files: { name: string; ok: boolean; docNum?: string; error?: string }[];
}

/** Doklad v přehledu Moje doklady (stav srozumitelně pro odesílatele, bez interních výhrad). */
export interface PortalMyDoc {
  id: string;
  docNum: string;
  fileName: string;
  at: string;
  /** received = přijato, čeká; review = kontroluje účtárna; done = zpracováno; paid = proplaceno / uhrazeno; rejected; cancelled */
  state: "received" | "review" | "done" | "paid" | "rejected" | "cancelled";
  /** důvod zamítnutí */
  reason: string | null;
  partner: string | null;
  amount: string | null;
  currency: string | null;
  note: string | null;
}

const MY_DOCS = 50;

/** Moje doklady: posledních 50 dokladů, které přihlášený poslal z aplikace ve zvolené firmě (2 dotazy + 1 na faktury). */
export async function portalMyDocuments(identity: PortalIdentity, companyId: string, client: PrismaClient = prisma): Promise<PortalMyDoc[]> {
  const c = identity.companies.find((x) => x.companyId === companyId);
  if (!c) return [];
  const ctx = await companyCtx(identity, c, client);
  return inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const docs = await api.find("int.document", { submitterId: c.refId, portalId: c.portalId }, { take: MY_DOCS, orderBy: { createdAt: "desc" } });
      // zalistované přijaté faktury: proplaceno / uhrazeno podle zaplacené částky (bez modulu závazků jen „zpracováno“)
      const invIds = docs.filter((d) => d.status === "listed" && d.resultObject === "ap.invoice" && d.resultId).map((d) => String(d.resultId));
      let invoices = new Map<string, RecordData>();
      if (invIds.length && ctx.modules?.has("ap"))
        invoices = new Map((await api.find("ap.invoice", { id: { in: invIds } }, { take: MY_DOCS }).catch(() => [] as RecordData[])).map((i) => [String(i.id), i]));
      return docs.map((d): PortalMyDoc => {
        const inv = d.resultId ? invoices.get(String(d.resultId)) : undefined;
        const paid = !!inv && (inv.paymentState === "paid" || (toCents(inv.amountGross ?? 0) > BigInt(0) && toCents(inv.paidAmount ?? 0) >= toCents(inv.amountGross ?? 0)));
        const st = String(d.status);
        const state: PortalMyDoc["state"] =
          st === "rejected" ? "rejected" : st === "deleted" ? "cancelled" : st === "listed" ? (paid ? "paid" : "done") : st === "new" || st === "processing" ? "received" : "review";
        return {
          id: String(d.id),
          docNum: String(d.docNum ?? ""),
          fileName: String(d.fileName ?? ""),
          at: String(d.createdAt ?? ""),
          state,
          // jen důvod zamítnutí — interní výhrady kontroly odesílateli nepatří
          reason: state === "rejected" ? ((d.message as string) ?? null) : null,
          partner: (d.partnerName as string) ?? null,
          amount: d.amountGross === null || d.amountGross === undefined ? null : String(d.amountGross),
          currency: (d.currencyCode as string) ?? null,
          note: (d.senderNote as string) ?? null,
        };
      });
    },
    client,
  );
}

/** Podání dokladů z aplikace Portál. */
export async function portalAppSubmit(
  identity: PortalIdentity,
  input: {
    companyId: string;
    agenda: string;
    note: string;
    paymentState?: string;
    /** způsob úhrady (firemní karta, hotovost) — jen z nabízených */
    paymentMethodId?: string;
    /** docházka: příchod a odchod */
    start?: string;
    end?: string;
    files: { name: string; type: string; data: Buffer }[];
    /** karta majetku (jen z karet přiřazených dodavateli) */
    assetId?: string;
    /** výkaz práce */
    work?: { date: string; description: string; hours: string; material: string; amount: string };
    /** žádost zaměstnance */
    request?: { kind: string; dateFrom: string; dateTo: string; hours: string };
    /** výdaj akce: akce, částka, za všechny / za vybrané účastníky */
    expense?: { eventId: string; amount: string; forAll: boolean; attendeeIds: string[]; kind?: string; km?: string; consumption?: string };
  },
  client: PrismaClient = prisma,
): Promise<PortalSubmitResult> {
  const t = await getT("cs", identity.tenantId);
  const c = identity.companies.find((x) => x.companyId === input.companyId);
  if (!c) return { ok: false, error: t("@INT:AppNoCompany"), files: [] };
  const info = await portalAgendas(identity, c.companyId, client);
  const agenda = input.agenda as PortalAgenda;
  if (!info || !info.agendas.some((a) => a.id === agenda)) return { ok: false, error: t("@INT:PortalErrKind"), files: [] };
  const assetId = input.assetId && info.assets.some((a) => a.id === input.assetId) ? input.assetId : null;
  if (agenda === "workReport") return submitWork(identity, c, info, assetId, input, t, client);
  if (agenda === "request") return submitRequest(identity, c, info, input, t, client);
  if (agenda === "attendance") return submitAttendance(identity, c, info, input, t, client);
  if (agenda === "absence") return submitAbsence(identity, c, input, t, client);
  const ev = agenda === "eventExpense" ? info.events.find((e) => e.id === input.expense?.eventId) : null;
  const amount = Number(String(input.expense?.amount ?? "").replace(",", ".").replace(/\s/g, ""));
  if (agenda === "eventExpense" && input.expense?.kind === "car") return submitRide(identity, c, ev, input.expense, input.note, t, client);
  if (agenda === "eventExpense") {
    if (!ev || !Number.isFinite(amount) || amount <= 0 || amount >= 1e9) return { ok: false, error: t("@INT:AppExpenseMissing"), files: [] };
    if (!input.expense!.forAll && !input.expense!.attendeeIds.some((id) => ev.attendees.some((a) => a.id === id))) return { ok: false, error: t("@INT:AppExpenseNobody"), files: [] };
  }
  const paymentMethodId = input.paymentMethodId && info.payMethods.some((m) => m.id === input.paymentMethodId) ? input.paymentMethodId : null;
  if (!input.files.length) return { ok: false, error: t("@SYS:Required"), files: [] };
  if (input.files.length > info.maxFiles) return { ok: false, error: t("@INT:PortalErrCount", { max: String(info.maxFiles) }), files: [] };
  const ctx = await companyCtx(identity, c, client);
  const note = input.note.trim().slice(0, 255);
  const created: { id: string; file: (typeof input.files)[number]; name: string }[] = [];
  // výdaj akce = jeden doklad (víc souborů = stránky téhož dokladu), zalistuje se na účastníka s dimenzemi akce
  const expense = ev ? { ev, amount: amount.toFixed(2), forAll: input.expense!.forAll, ids: input.expense!.attendeeIds.filter((id) => ev.attendees.some((a) => a.id === id)) } : null;

  const res = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const portal = (await api.get("int.portal", c.portalId))!;
      const dayAgo = new Date(Date.now() - 86400_000).toISOString();
      const today = (await api.find("int.portalUpload", { portalId: portal.id, status: "accepted", at: { gte: dayAgo } }, { take: 5000 })).length;
      if (today + input.files.length > Number(portal.dailyLimit ?? 100)) return { ok: false, error: t("@INT:PortalErrDaily"), files: [] } as PortalSubmitResult;
      const log = (status: "accepted" | "rejected", reason: string | null, f: { name: string; size: number }, documentId?: string) =>
        api.create("int.portalUpload", { portalId: portal.id, at: new Date().toISOString(), status, reason, fileName: f.name.slice(0, 255), size: f.size, senderName: c.name || identity.login, documentId: documentId ?? null });
      const out: PortalSubmitResult["files"] = [];
      let expenseDoc: RecordData | null = null;
      const evRec = expense ? await api.get("gab.event", expense.ev.id) : null;
      const payerVendorId = expense ? ((await api.get("int.portalContact", c.refId))?.vendorId ?? null) : null;
      for (const f of input.files) {
        const fname = f.name.replace(/[\\/]/g, "_").slice(0, 200) || "doklad";
        let err: string | null = null;
        if (f.data.length > info.maxFileMb * 1024 * 1024) err = t("@INT:PortalErrSize", { max: String(info.maxFileMb) });
        else if (!sniffPortalFile(fname, f.data)) err = t("@INT:PortalErrType");
        if (err) {
          await log("rejected", err, { name: fname, size: f.data.length });
          out.push({ name: fname, ok: false, error: err });
          continue;
        }
        if (expenseDoc) {
          await log("accepted", null, { name: fname, size: f.data.length }, String(expenseDoc.id));
          out.push({ name: fname, ok: true, docNum: String(expenseDoc.docNum ?? "") });
          created.push({ id: String(expenseDoc.id), file: f, name: fname });
          continue;
        }
        const doc: RecordData = await api.create("int.document", {
          fileName: fname,
          target: TARGET[agenda],
          source: "app",
          portalId: portal.id,
          senderName: (c.name || identity.login).slice(0, 120),
          senderEmail: identity.kind === "vendor" ? identity.login : c.email,
          senderNote: note || null,
          // odesílatel (karta zaměstnance / kontakt dodavatele) — jeho přehled Moje doklady
          submitterId: c.refId,
          // účtenka zaměstnance: platil on (proplatit, jeho dodavatel) / firma (zaplaceno, dodavatel z dokladu)
          employeeId: agenda === "receipt" && input.paymentState !== "paid" ? c.refId : null,
          paymentState: agenda === "receipt" ? (input.paymentState === "paid" ? "paid" : "employee") : "toPay",
          ...(paymentMethodId && agenda === "receipt" && input.paymentState === "paid" ? { paymentMethodId } : {}),
          ...(assetId ? { faAssetId: assetId } : {}),
          ...(expense && evRec
            ? {
                docType: "receipt",
                paymentState: "employee",
                payerVendorId,
                eventId: evRec.id,
                ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`dim${n}`, evRec[`dim${n}`]]).filter(([, v]) => v)),
              }
            : {}),
        });
        if (expense) {
          expenseDoc = doc;
          const x = await api.create("gab.eventExpense", { eventId: expense.ev.id, payerId: expense.ev.me, date: new Date().toISOString().slice(0, 10), description: (note || fname).slice(0, 255), amount: expense.amount, forAll: expense.forAll, documentId: doc.id });
          if (!expense.forAll) for (const id of expense.ids) await api.create("gab.eventExpenseShare", { expenseId: x.id, attendeeId: id });
        }
        await log("accepted", null, { name: fname, size: f.data.length }, String(doc.id));
        out.push({ name: fname, ok: true, docNum: String(doc.docNum ?? "") });
        created.push({ id: String(doc.id), file: f, name: fname });
      }
      const ok = out.some((x) => x.ok);
      return { ok, error: ok ? undefined : out[0]?.error, files: out };
    },
    client,
  );
  // soubory mimo hlavní transakci; vytěžení na pozadí (odpověď nečeká na síť)
  for (const x of created) {
    try {
      await addFile(ctx, "int.document", x.id, { name: x.name, type: x.file.type || "application/octet-stream", data: x.file.data }, client);
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
    }
  }
  if (created.length) {
    const { extractDocument } = await import("./doc-import");
    void (async () => {
      for (const x of created) await extractDocument(ctx, x.id, client).catch(() => undefined);
    })();
  }
  return res;
}

/** Jízda autem na akci (cestovní náhrada): výdaj akce druhu car — částku a fakturu řidiči doplní obsluha výdaje. */
async function submitRide(
  identity: PortalIdentity,
  c: PortalCompany,
  ev: PortalEvent | null | undefined,
  x: { forAll: boolean; attendeeIds: string[]; km?: string; consumption?: string },
  note: string,
  t: (r: string, p?: Record<string, string>) => string,
  client: PrismaClient,
): Promise<PortalSubmitResult> {
  const num = (v: string | undefined) => Number(String(v ?? "").replace(",", ".").replace(/\s/g, ""));
  const km = num(x.km);
  const cons = num(x.consumption);
  const route = note.trim().slice(0, 255);
  if (!ev || !route || !(km > 0 && km < 100_000)) return { ok: false, error: t("@INT:AppCarMissing"), files: [] };
  if (!ev.carRate) return { ok: false, error: t("@GAB:TravelNoRate"), files: [] };
  if (!Number.isFinite(cons) || cons < 0 || cons > 100) return { ok: false, error: t("@INT:AppCarMissing"), files: [] };
  const ids = x.attendeeIds.filter((id) => ev.attendees.some((a) => a.id === id));
  if (!x.forAll && !ids.length) return { ok: false, error: t("@INT:AppExpenseNobody"), files: [] };
  const ctx = await companyCtx(identity, c, client);
  const rec = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const r = await api.create("gab.eventExpense", { eventId: ev.id, kind: "car", payerId: ev.me, date: new Date().toISOString().slice(0, 10), description: route, km: String(km), consumption: cons ? String(cons) : null, forAll: x.forAll });
      if (!x.forAll) for (const id of ids) await api.create("gab.eventExpenseShare", { expenseId: r.id, attendeeId: id });
      return r;
    },
    client,
  );
  return { ok: true, files: [{ name: `${route} · ${String(rec.amount)} Kč`, ok: true }] };
}

/** Výkaz práce dodavatele na kartu majetku: záznam ke schválení, fotky a protokoly jako přílohy. */
async function submitWork(
  identity: PortalIdentity,
  c: PortalCompany,
  info: { maxFileMb: number; maxFiles: number },
  assetId: string | null,
  input: { files: { name: string; type: string; data: Buffer }[]; note: string; work?: { date: string; description: string; hours: string; material: string; amount: string } },
  t: (r: string, p?: Record<string, string>) => string,
  client: PrismaClient,
): Promise<PortalSubmitResult> {
  const w = input.work;
  const description = (w?.description ?? "").trim().slice(0, 255);
  if (!assetId || !description) return { ok: false, error: t("@INT:AppWorkMissing"), files: [] };
  if (input.files.length > info.maxFiles) return { ok: false, error: t("@INT:PortalErrCount", { max: String(info.maxFiles) }), files: [] };
  const num = (v: string | undefined) => {
    const n = Number(String(v ?? "").replace(",", ".").replace(/\s/g, ""));
    return Number.isFinite(n) && n > 0 && n < 1e9 ? String(n) : null;
  };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(w?.date ?? "") ? w!.date : new Date().toISOString().slice(0, 10);
  const files: PortalSubmitResult["files"] = [];
  const ok: { name: string; type: string; data: Buffer }[] = [];
  for (const f of input.files) {
    const name = f.name.replace(/[\\/]/g, "_").slice(0, 200) || "foto";
    const err = f.data.length > info.maxFileMb * 1024 * 1024 ? t("@INT:PortalErrSize", { max: String(info.maxFileMb) }) : !sniffPortalFile(name, f.data) ? t("@INT:PortalErrType") : null;
    if (err) files.push({ name, ok: false, error: err });
    else ok.push({ ...f, name });
  }
  const ctx = await companyCtx(identity, c, client);
  const rec = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const contact = await api.get("int.portalContact", c.refId);
      return api.create("fa.workReport", {
        assetId,
        vendorId: contact?.vendorId ?? null,
        date,
        description,
        hours: num(w?.hours),
        material: [w?.material?.trim(), input.note.trim()].filter(Boolean).join("\n").slice(0, 2000) || null,
        amount: num(w?.amount),
        senderName: (c.name || identity.login).slice(0, 120),
      });
    },
    client,
  );
  for (const f of ok) {
    try {
      await addFile(ctx, "fa.workReport", String(rec.id), { name: f.name, type: f.type || "application/octet-stream", data: f.data }, client);
      files.push({ name: f.name, ok: true, docNum: String(rec.reportNum) });
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      files.push({ name: f.name, ok: false, error: t(e.label, e.params) });
    }
  }
  return { ok: true, files: files.length ? files : [{ name: description, ok: true, docNum: String(rec.reportNum) }] };
}

/** Den práce zaměstnance: docházka (nahradí předvyplněný den), fotky z práce jako přílohy záznamu. */
async function submitAttendance(
  identity: PortalIdentity,
  c: PortalCompany,
  info: { maxFileMb: number; maxFiles: number; work: PortalWork | null },
  input: { files: { name: string; type: string; data: Buffer }[]; note: string; assetId?: string; start?: string; end?: string; work?: { date: string; description: string; hours: string } },
  t: (r: string, p?: Record<string, string>) => string,
  client: PrismaClient,
): Promise<PortalSubmitResult> {
  const w = input.work;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(w?.date ?? "") ? w!.date : null;
  const time = (v: string | undefined) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v ?? "") ? v! : null);
  const start = time(input.start);
  const end = time(input.end);
  // hodinová sazba: hodiny z příchodu a odchodu; jinak zadané hodiny, prázdné = celý den podle smlouvy
  const typed = String(w?.hours ?? "").trim();
  const hours = start && end ? (hoursBetween(start, end) ?? NaN) : typed ? Number(typed.replace(",", ".").replace(/\s/g, "")) : (info.work?.rateUnit === "hour" ? NaN : (info.work?.dayHours ?? NaN));
  if (!info.work || !date || date > new Date().toISOString().slice(0, 10) || !Number.isFinite(hours) || hours < 0 || hours > 24) return { ok: false, error: t("@INT:AppAttMissing"), files: [] };
  const assetId = input.assetId && info.work.assets.some((a) => a.id === input.assetId) ? input.assetId : (info.work.assets.length === 1 ? info.work.assets[0].id : null);
  const note = [w?.description?.trim(), input.note.trim()].filter(Boolean).join(" · ").slice(0, 255) || null;
  const ctx = await companyCtx(identity, c, client);
  let rec: RecordData | null;
  try {
    rec = await inTenant(ctx, (s) => recordWorkDay(s.sys().api(), c.refId, { date, hours, assetId, note, start, end }), client);
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: t(e.label, e.params), files: [] };
    throw e;
  }
  const label = `${date.slice(8, 10)}. ${date.slice(5, 7)}. · ${hours} h`;
  const files: PortalSubmitResult["files"] = [];
  for (const f of rec ? input.files.slice(0, info.maxFiles) : []) {
    const name = f.name.replace(/[\\/]/g, "_").slice(0, 200) || "foto";
    if (f.data.length > info.maxFileMb * 1024 * 1024 || !sniffPortalFile(name, f.data)) {
      files.push({ name, ok: false, error: t("@INT:PortalErrType") });
      continue;
    }
    await addFile(ctx, "hr.attendance", String(rec!.id), { name, type: f.type || "application/octet-stream", data: f.data }, client);
    files.push({ name, ok: true, docNum: label });
  }
  return { ok: true, files: files.some((f) => f.ok) ? files : [...files, { name: label, ok: true, docNum: label }] };
}

/** Nepřítomnost spolupracovníka od–do (bez schválení): dny bez práce. */
async function submitAbsence(
  identity: PortalIdentity,
  c: PortalCompany,
  input: { note: string; request?: { dateFrom: string; dateTo: string } },
  t: (r: string, p?: Record<string, string>) => string,
  client: PrismaClient,
): Promise<PortalSubmitResult> {
  const day = (v: string | undefined) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? "") ? v! : null);
  const from = day(input.request?.dateFrom);
  if (!from) return { ok: false, error: t("@INT:AppRequestMissing"), files: [] };
  const to = day(input.request?.dateTo) ?? from;
  const ctx = await companyCtx(identity, c, client);
  try {
    const n = await inTenant(ctx, (s) => recordAbsence(s.sys().api(), c.refId, { from, to: to < from ? from : to, note: input.note.trim().slice(0, 255) || null }), client);
    const fmt = (d: string) => `${Number(d.slice(8, 10))}. ${Number(d.slice(5, 7))}.`;
    const label = from === to ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
    return { ok: true, files: [{ name: label, ok: true, docNum: t("@INT:AppAbsenceDays", { range: label, n: String(n) }) }] };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: t(e.label, e.params), files: [] };
    throw e;
  }
}

/** Žádost zaměstnance (dovolená, lékař…) ke schválení nadřízeným; příloha nepovinná (potvrzení od lékaře). */
async function submitRequest(
  identity: PortalIdentity,
  c: PortalCompany,
  info: { maxFileMb: number; maxFiles: number; requests: PortalRequests | null },
  input: { files: { name: string; type: string; data: Buffer }[]; note: string; request?: { kind: string; dateFrom: string; dateTo: string; hours: string } },
  t: (r: string, p?: Record<string, string>) => string,
  client: PrismaClient,
): Promise<PortalSubmitResult> {
  const r = input.request;
  const day = (v: string | undefined) => (/^\d{4}-\d{2}-\d{2}$/.test(v ?? "") ? v! : null);
  const from = day(r?.dateFrom);
  if (!r || !from || !info.requests?.kinds.some((k) => k.id === r.kind)) return { ok: false, error: t("@INT:AppRequestMissing"), files: [] };
  const hours = Number(String(r.hours ?? "").replace(",", "."));
  const ctx = await companyCtx(identity, c, client);
  let rec: RecordData;
  try {
    rec = await inTenant(
      ctx,
      (s) =>
        s.sys().api().create("hr.request", {
          employeeId: c.refId,
          kind: r.kind,
          dateFrom: from,
          dateTo: day(r.dateTo) ?? from,
          hours: Number.isFinite(hours) && hours > 0 && hours <= 24 ? hours : null,
          note: input.note.trim().slice(0, 255) || null,
        }),
      client,
    );
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.fields ? Object.values(e.fields).map((x) => t(x)).join(" ") : t(e.label, e.params), files: [] };
    throw e;
  }
  const files: PortalSubmitResult["files"] = [];
  for (const f of input.files.slice(0, info.maxFiles)) {
    const name = f.name.replace(/[\\/]/g, "_").slice(0, 200) || "priloha";
    if (f.data.length > info.maxFileMb * 1024 * 1024 || !sniffPortalFile(name, f.data)) {
      files.push({ name, ok: false, error: t("@INT:PortalErrType") });
      continue;
    }
    await addFile(ctx, "hr.request", String(rec.id), { name, type: f.type || "application/octet-stream", data: f.data }, client);
    files.push({ name, ok: true, docNum: String(rec.requestNum) });
  }
  return { ok: true, files: files.length ? files : [{ name: String(rec.requestNum), ok: true, docNum: String(rec.requestNum) }] };
}

/** Akce „Poslat pozvánku do Portálu“ na kartě zaměstnance / kontaktu dodavatele (síť mimo transakci). */
export async function inviteToPortal(ctx: Ctx, objectId: "hr.employee" | "int.portalContact", id: string, client: PrismaClient = prisma): Promise<void> {
  const rec = await inTenant(ctx, (s) => s.sys().api().get(objectId, id), client);
  if (!rec) throw new UserError("@SYS:NotFound");
  const { sendPortalInvite } = await import("./portal-auth");
  if (objectId === "hr.employee") {
    if (!rec.portalAccess) throw new UserError("@HR:InviteNoAccess", { num: String(rec.personalNum) });
    if (!rec.email) throw new UserError("@HR:InviteNoEmail", { num: String(rec.personalNum) });
    await sendPortalInvite(ctx.tenantId, "employee", String(rec.personalNum), ctx.userName ?? "", client);
    await inTenant(ctx, (s) => s.sys().api().update(objectId, id, { portalInvitedAt: new Date().toISOString() }), client);
  } else {
    await sendPortalInvite(ctx.tenantId, "vendor", String(rec.email), ctx.userName ?? "", client);
    await inTenant(ctx, (s) => s.sys().api().update(objectId, id, { invitedAt: new Date().toISOString() }), client);
  }
}
