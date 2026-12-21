/**
 * Odpověď na pozvánku z kalendáře bez přihlášení: odkaz z e-mailu `/rsvp/<tenant>/<klíč účastníka>`.
 * Účast / Neúčast z odkazu zapíše stránka sama po načtení v prohlížeči (kontroly pošty, které odkazy otevírají,
 * stránku nespouští); Částečná účast = výběr dne příjezdu a odjezdu. Odpověď jde měnit, dokud akce neskončí.
 * Organizátor dostane upozornění, kalendář s e-mailem pro oznámení i e-mail. Pozvánka .ics a logo / pozadí
 * akce tamtéž (`/rsvp/…/ics`, `/rsvp/…/img/<logo|bg>`).
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type DataApi, type RecordData } from "@/core/module";
import { ADMIN } from "@/core/security";
import { toCalEvent, withSkips } from "@/modules/gab/calendar";
import { navigateLink } from "@/lib/maps";
import { companyHolidays } from "@/modules/gab/holidays";
import { kmRate, participants } from "@/modules/gab/expenses";
import { settlementReport, type SettlementReport } from "@/modules/gab/settle-journal";
import { confirmTransfer, saveAttendeeAccount, subjectAccounts } from "@/modules/gab/settle-transfers";
import { matchShop } from "@/modules/gab/shopping";
import { buildIcs, pragueDay } from "@/modules/gab/ics";
import { notify } from "@/modules/sys/notify";
import { prisma, withTenant } from "./db";
import { inTenant, type Ctx } from "./data";
import { addFile, readFile } from "./docuref";
import { extractDocument } from "./doc-import";
import { PORTAL_CAPS, sniffPortalFile } from "@/modules/int/portal";
import { accountingCurrencyId } from "@/modules/gl/posting";
import { fromCents, toCents } from "@/core/money";
import { getT } from "./i18n";
import { sendMail } from "./mail";
import { companyModules } from "./modules";
import { googleCalendarLink, whenText } from "./calendar";
import QRCode from "qrcode";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{16,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const RSVP_ANSWERS = ["yes", "partial", "no"] as const;
export type RsvpAnswer = (typeof RSVP_ANSWERS)[number];

export interface RsvpInfo {
  company: string;
  title: string;
  when: string;
  location: string | null;
  /** odkaz na navigaci k místu akce, jinak null */
  navigate: string | null;
  description: string | null;
  name: string;
  response: string;
  /** skutečná účast zapsaná organizátorem (yes / partial / no), jinak null */
  attended: string | null;
  note: string;
  arrive: string | null;
  leave: string | null;
  /** dny akce (vícedenní akce: výběr příjezdu a odjezdu) */
  days: string[];
  closed: boolean;
  google: string;
  logo: string | null;
  background: string | null;
  /** pozadí na výšku pro mobil (do 600 px šířky), jinak null = použije se hlavní */
  backgroundMobile: string | null;
  /**
   * Za koho ještě odpovídám: účastníci se stejnou kontaktní osobou (rodič odpovídá za své děti
   * jedním odkazem). Každý má vlastní klíč — odpověď se ukládá jemu. Prázdné = nikdo.
   */
  family: { token: string; name: string; response: string }[];
  /** Portál pro výdaje akce (`/p/<kód>?akce=<klíč>`), jinak null */
  portal: string | null;
  /** výdaje přímo na stránce pozvánky (akce má Portál pro výdaje), jinak null */
  expenses: RsvpExpenses | null;
  /** Mé údaje: co o účastníkovi vedeme v adresáři (účty si spravuje sám) */
  profile: RsvpProfile;
}

export interface RsvpProfile {
  name: string;
  email: string | null;
  phone: string | null;
  /** bankovní účty osoby; `isDefault` = na něj chodí vrácené peníze z vyúčtování */
  accounts: { id: string; label: string; isDefault: boolean }[];
}

export interface RsvpExpense {
  id: string;
  date: string;
  description: string;
  amount: string;
  /** jízda autem: „134 km“ */
  ride: string | null;
  /** cizí měna: „12,50 EUR“, jinak null */
  foreign: string | null;
  forAll: boolean;
  /** za koho (jen u výdaje za vybrané) */
  people: string[];
  files: number;
  /** jde ještě smazat (doklad nezpracovaný) */
  removable: boolean;
}

export interface RsvpExpenses {
  me: string;
  attendees: { id: string; name: string }[];
  currencies: { id: string; code: string }[];
  /** měna akce (prázdné = účetní měna firmy): předvybraná u nového výdaje */
  currencyId: string | null;
  baseCurrency: string;
  /** výdaje jde ještě zapisovat; jinak důvod */
  closedReason: string | null;
  /** dny akce (datum výdaje / jízdy) */
  days: string[];
  /** jízdy autem: sazba za km a cena paliva z akce; bez sazby jízdy nejdou */
  carRate: number | null;
  /** jízdné mezi přáteli: sazba = opotřebení auta */
  friends: boolean;
  /** někdo z účastníků má koeficient nákladů ≠ 1 (nabídnout Všichni stejně) */
  weights: boolean;
  fuelPrice: number | null;
  mine: RsvpExpense[];
  /** vyúčtování účastníka (po Vyúčtovat deníkem): výdaje, podíl, rozdíl, QR na doplatek */
  settlement: SettlementReport | null;
  /** nákupní seznam akce (zapnutý u akce) */
  shopping: RsvpShopping | null;
  /** vzájemné placení vyúčtování: číslo účtu účastníka pro vrácení (zadat jde kdykoli) */
  account: { mine: string | null } | null;
}

/** Nákupní seznam pro stránku pozvánky: seznamy podle obchodu a žádanky všech účastníků. */
export interface RsvpShopping {
  /** po vyúčtování jen ke čtení */
  open: boolean;
  shops: { id: string; name: string; buyer: string | null; mine: boolean; bought: boolean; receipt: boolean }[];
  requests: { id: string; shopId: string | null; description: string; qty: string; unit: string; who: string; mine: boolean; personal: boolean; status: string; /** za koho jmenovitě (id účastníků); prázdné = za všechny */ forIds: string[]; /** cena, pokud ji nakupující zapsal */ price: string | null }[];
}

/** Výdaj zapsaný na stránce pozvánky. */
export interface RsvpExpenseInput {
  /** expense = výdaj, car = jízda autem */
  kind?: string;
  /** den výdaje / jízdy (RRRR-MM-DD), jinak dnes */
  date?: string | null;
  description: string;
  amount: string;
  km?: string;
  consumption?: string;
  fuelPrice?: string;
  currencyId?: string | null;
  forAll: boolean;
  /** jízdenky, vstupné: bez koeficientů nákladů účastníků */
  equalShare?: boolean;
  attendeeIds: string[];
  /** účtenka k nákupnímu seznamu obchodu (spáruje se s žádankami) */
  shopId?: string | null;
}

const expensesOn = (ev: RecordData) => !!ev.expensePortal && ev.expensePortal !== "none" && !ev.cancelled;

/** výdaje jde zapisovat i po akci (účtenky chodí později): do 90 dnů po konci, jako v Portálu */
const EXPENSE_DAYS_AFTER = 90;

/** Proč už výdaje k akci nejde zapsat ani mazat (null = jde): akce dávno skončila, nebo už jsou vystavené pohledávky vyúčtování. */
function expensesClosedReason(ev: RecordData, attendees: RecordData[]): string | null {
  const end = Date.parse(String(ev.end || ev.start));
  if (Number.isFinite(end) && end < Date.now() - EXPENSE_DAYS_AFTER * 86400_000) return "Výdaje k této akci už nejde zapisovat.";
  if (ev.settledAt || attendees.some((a) => a.claimInvoiceId)) return "Akce je už vyúčtovaná. Další výdaj pošlete prosím organizátorovi.";
  return null;
}

async function load(tenantId: string, token: string, client: PrismaClient) {
  if (!UUID.test(tenantId) || !TOKEN.test(token)) return null;
  const tenant = await client.sysTenant.findUnique({
    where: { id: tenantId },
    include: { modules: true, users: { where: { role: "admin" }, take: 1 } },
  });
  if (!tenant) return null;
  const row = await withTenant(
    tenantId,
    async (tx) => {
      const a = await (
        tx as unknown as {
          gabEventAttendee: {
            findFirst(a: unknown): Promise<Record<string, unknown> | null>;
          };
        }
      ).gabEventAttendee.findFirst({ where: { tenantId, token } });
      if (!a) return null;
      const c = await tx.sysCompany.findFirst({
        where: { id: String(a.companyId), tenantId },
      });
      return c ? { a, company: c } : null;
    },
    client,
  );
  if (!row) return null;
  const ctx: Ctx = {
    tenantId,
    companyId: String(row.a.companyId),
    userId: String(tenant.users[0]?.id ?? tenantId),
    userName: "Pozvánka",
    role: "admin",
    perms: ADMIN,
    modules: await companyModules(
      tenantId,
      String(row.a.companyId),
      tenant.modules.map((m) => m.moduleId),
      client,
    ),
    extensions: new Set(),
    lang: "cs",
  };
  const found = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const a = await api.get("gab.eventAttendee", String(row.a.id));
      const ev = a ? await api.get("gab.event", String(a.eventId)) : null;
      const cal = ev?.calendarId ? await api.get("gab.calendar", String(ev.calendarId)) : null;
      return a && ev ? { a, ev, cal } : null;
    },
    client,
  );
  return found ? { ctx, company: row.company.name, tenantCode: tenant.code, ...found } : null;
}

/**
 * Koho otevřený účastník zastupuje nebo s kým ho zastupuje tentýž člověk: pozvánka jde kontaktní
 * osobě a ta na jedné stránce odpoví za všechny. Sám účastník v seznamu není.
 */
async function familyOf(l: NonNullable<Awaited<ReturnType<typeof load>>>, client: PrismaClient) {
  const contactId = l.a.contactId ? String(l.a.contactId) : null;
  const ownSubject = l.a.subjectId ? String(l.a.subjectId) : null;
  if (!contactId && !ownSubject) return [];
  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      // zastoupení stejnou osobou (sourozenci) + ti, které zastupuje sám otevřený účastník
      const ids = [...new Set([contactId, ownSubject].filter(Boolean) as string[])];
      const rows = await api.find("gab.eventAttendee", { eventId: l.a.eventId, contactId: { in: ids } }, { take: 200 });
      return rows
        .filter((x) => String(x.id) !== String(l.a.id) && x.token)
        .map((x) => ({ token: String(x.token), name: String(x.name ?? x.email ?? ""), response: String(x.response ?? "none") }));
    },
    client,
  );
}

/** konec akce (u opakované konec řady), po něm odpověď nejde změnit */
function closed(ev: RecordData): boolean {
  if (ev.cancelled) return true;
  const until = ev.repeat && ev.repeat !== "none" ? (ev.repeatUntil ? new Date(`${String(ev.repeatUntil).slice(0, 10)}T23:59:59Z`) : null) : new Date(String(ev.end || ev.start));
  return !!until && until.getTime() < Date.now() - 86400_000;
}

/** dny akce v pražském čase (nejvýš 31), jednodenní akce = jeden den */
function eventDays(ev: RecordData): string[] {
  const from = pragueDay(new Date(String(ev.start)));
  const to = ev.end ? pragueDay(new Date(String(ev.end))) : from;
  const out: string[] = [];
  const [y, m, d] = from.split("-").map(Number);
  for (let i = 0; i < 31; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    if (day > to) break;
    out.push(day);
  }
  return out;
}

const imgUrl = (tenantId: string, token: string, kind: string, ref: unknown) => (ref ? `/rsvp/${tenantId}/${token}/img/${kind}?v=${ref}` : null);

/** Výdaje akce pro stránku pozvánky: účastníci, měny a výdaje, které zaplatil tento účastník. */
async function rsvpExpenses(l: NonNullable<Awaited<ReturnType<typeof load>>>, client: PrismaClient): Promise<RsvpExpenses | null> {
  // vyúčtovaná akce ukáže vyúčtování i bez zápisu výdajů účastníky
  if (!expensesOn(l.ev) && !l.ev.settledAt) return null;
  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const all = await api.find("gab.eventAttendee", { eventId: l.ev.id }, { take: 2000 });
      const name = (a: RecordData) => String(a.name || a.email || "");
      const curs = await api.find("sys.currency", {}, { take: 200 });
      const baseId = l.ctx.modules.has("gl") ? await accountingCurrencyId(api, l.ctx.companyId) : null;
      const base = curs.find((c) => String(c.id) === baseId) ?? curs.find((c) => c.code === "CZK");
      const mine = await api.find("gab.eventExpense", { eventId: l.ev.id, payerId: l.a.id }, { take: 500 });
      const ids = mine.map((x) => String(x.id));
      const shares = ids.length ? await api.find("gab.eventExpenseShare", { expenseId: { in: ids } }, { take: 10_000 }) : [];
      const docIds = mine
        .map((x) => x.documentId)
        .filter(Boolean)
        .map(String);
      const docs = docIds.length && l.ctx.modules.has("int") ? await api.find("int.document", { id: { in: docIds } }, { take: docIds.length }) : [];
      const files =
        ids.length || docIds.length
          ? await s.tx.sysDocuRef.groupBy({
              by: ["recordId"],
              where: {
                tenantId: l.ctx.tenantId,
                recordId: { in: [...ids, ...docIds] },
                kind: "file",
              },
              _count: { _all: true },
            })
          : [];
      const fileCount = (id: unknown) => (id ? (files.find((f: { recordId: string }) => f.recordId === String(id))?._count._all ?? 0) : 0);
      const byId = new Map(all.map((a) => [String(a.id), name(a)]));
      const coming = new Set(participants(all));
      return {
        me: String(l.a.id),
        // za koho: jen kdo se akce účastní (bez Neúčasti), zapisující vždy
        attendees: all.filter((a) => a.id === l.a.id || coming.has(a)).map((a) => ({ id: String(a.id), name: name(a) })).sort((x, y) => x.name.localeCompare(y.name, "cs")),
        currencyId: l.ev.currencyId ? String(l.ev.currencyId) : null,
        currencies: [...curs].sort((a, b) => (a === base ? -1 : b === base ? 1 : String(a.code).localeCompare(String(b.code)))).map((c) => ({ id: String(c.id), code: String(c.code) })),
        baseCurrency: String(base?.code ?? "CZK"),
        closedReason: expensesClosedReason(l.ev, all),
        days: eventDays(l.ev),
        carRate: kmRate(l.ev) > 0 ? kmRate(l.ev) : null,
        friends: l.ev.travelMode === "friends",
        weights: all.some((a) => Number(a.costWeight ?? 1) !== 1),
        fuelPrice: Number(l.ev.fuelPrice ?? 0) > 0 ? Number(l.ev.fuelPrice) : null,
        shopping: l.ev.shoppingList ? await shoppingOf(api, l.ev, l.a, all) : null,
        account: mutualPay(l.ev) ? { mine: l.a.subjectId ? ((await subjectAccounts(api, [String(l.a.subjectId)])).get(String(l.a.subjectId))?.label ?? null) : null } : null,
        settlement: l.ev.settledAt ? await settlementReport(api, l.ev, all.find((a) => a.id === l.a.id) ?? l.a, String(base?.code ?? "CZK")) : null,
        mine: mine
          .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))
          .map((x) => {
            const cur = x.currencyId && String(x.currencyId) !== String(base?.id) ? curs.find((c) => String(c.id) === String(x.currencyId)) : null;
            const doc = docs.find((d) => String(d.id) === String(x.documentId));
            return {
              id: String(x.id),
              date: String(x.date ?? "").slice(0, 10),
              description: String(x.description ?? ""),
              amount: String(x.amount ?? "0"),
              ride: x.kind === "car" ? `${Number(x.km ?? 0).toLocaleString("cs-CZ")} km` : null,
              foreign: cur && x.amountCur ? `${String(x.amountCur)} ${String(cur.code)}` : null,
              forAll: x.forAll !== false,
              people: x.forAll !== false ? [] : shares.filter((h) => String(h.expenseId) === String(x.id)).map((h) => byId.get(String(h.attendeeId)) ?? ""),
              files: fileCount(x.id) + fileCount(x.documentId),
              removable: !expensesClosedReason(l.ev, all) && (!doc || doc.status !== "listed"),
            };
          }),
      };
    },
    client,
  );
}

/** Nákupní seznam akce pro účastníka (3 dotazy bez ohledu na počet žádanek). */
async function shoppingOf(api: DataApi, ev: RecordData, me: RecordData, all: RecordData[]): Promise<RsvpShopping> {
  const [shops, reqs] = await Promise.all([api.find("gab.eventShop", { eventId: ev.id }, { take: 200 }), api.find("gab.eventRequest", { eventId: ev.id }, { take: 2000 })]);
  const name = new Map(all.map((a) => [String(a.id), String(a.name || a.email || "")]));
  // za koho se kupuje (jmenovitě) a zapsaná cena položky
  const ids = reqs.map((r) => String(r.id));
  const shares = ids.length ? await api.find("gab.eventRequestShare", { requestId: { in: ids } }, { take: 5000 }) : [];
  const forIds = new Map<string, string[]>();
  for (const h of shares) forIds.set(String(h.requestId), [...(forIds.get(String(h.requestId)) ?? []), String(h.attendeeId)]);
  const itemIds = reqs.map((r) => String(r.expenseItemId ?? "")).filter(Boolean);
  const items = itemIds.length ? await api.find("gab.eventExpenseItem", { id: { in: itemIds } }, { take: 2000 }) : [];
  const price = new Map(items.map((it) => [String(it.id), String(it.amount ?? "")]));
  return {
    open: !ev.settledAt && !ev.cancelled,
    shops: shops
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "cs"))
      .map((x) => ({ id: String(x.id), name: String(x.name), buyer: x.buyerId ? (name.get(String(x.buyerId)) ?? null) : null, mine: x.buyerId === me.id, bought: x.status === "bought", receipt: !!x.expenseId })),
    requests: reqs
      .sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")))
      .map((r) => ({
        id: String(r.id),
        shopId: r.shopId ? String(r.shopId) : null,
        description: String(r.description ?? ""),
        qty: String(Number(r.qty ?? 1)),
        unit: String(r.unit ?? ""),
        who: r.attendeeId ? (name.get(String(r.attendeeId)) ?? "") : "",
        mine: r.attendeeId === me.id,
        personal: !!r.personal,
        status: String(r.status ?? "requested"),
        forIds: forIds.get(String(r.id)) ?? [],
        price: r.expenseItemId ? (price.get(String(r.expenseItemId)) ?? null) : null,
      })),
  };
}

/** Za koho se kupuje: jmenovitý seznam účastníků akce u žádanky (prázdné = za všechny). */
async function setRequestShares(api: DataApi, l: NonNullable<Awaited<ReturnType<typeof load>>>, requestId: string, ids: string[]): Promise<void> {
  const ok = new Set((await api.find("gab.eventAttendee", { eventId: l.ev.id }, { take: 5000 })).map((a) => String(a.id)));
  const want = new Set(ids.map(String).filter((x) => ok.has(x)).slice(0, 200));
  const have = await api.find("gab.eventRequestShare", { requestId }, { take: 2000 });
  for (const h of have) if (!want.has(String(h.attendeeId))) await api.remove("gab.eventRequestShare", String(h.id));
  const had = new Set(have.map((h) => String(h.attendeeId)));
  for (const id of want) if (!had.has(id)) await api.create("gab.eventRequestShare", { requestId, attendeeId: id });
}

/** žádanek účastníka za den (stránka bez přihlášení) */
const REQUESTS_PER_DAY = 100;

/**
 * Nákupní seznam ze stránky pozvánky. Úkony: add (co, kolik, MJ, obchod podle id nebo nový názvem, jen pro mě),
 * plus (+1 ke společné žádance), remove (vlastní, dokud není koupená), buyer (Koupím to / už ne), bought (odškrtnout
 * koupené – kdo nakupuje v obchodě nebo žadatel). Vrací chybu pro účastníka, null = hotovo.
 */
export async function rsvpShopping(
  tenantId: string,
  token: string,
  input: { op: string; id?: string; description?: string; qty?: string; unit?: string; shopId?: string; shopName?: string; personal?: boolean; on?: boolean; forIds?: string[]; prices?: { id: string; price: string }[] },
  client: PrismaClient = prisma,
): Promise<string | null> {
  const l = await load(tenantId, token, client);
  if (!l?.ev.shoppingList || l.ev.settledAt || l.ev.cancelled) return "Nákupní seznam už nejde měnit.";
  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const shopOf = async (id: unknown) => {
        const x = id ? await api.get("gab.eventShop", String(id)) : null;
        return x && x.eventId === l.ev.id ? x : null;
      };
      const reqOf = async (id: unknown) => {
        const x = id ? await api.get("gab.eventRequest", String(id)) : null;
        return x && x.eventId === l.ev.id ? x : null;
      };
      switch (input.op) {
        case "add": {
          const description = String(input.description ?? "").trim().slice(0, 255);
          if (!description) return "Napište, co koupit.";
          const qty = Number(String(input.qty ?? "1").replace(",", "."));
          if (!(qty > 0 && qty < 100000)) return "Zadejte množství.";
          const recent = await api.find("gab.eventRequest", { eventId: l.ev.id, attendeeId: l.a.id, createdAt: { gte: new Date(Date.now() - 86400_000).toISOString() } }, { take: REQUESTS_PER_DAY + 1 });
          if (recent.length >= REQUESTS_PER_DAY) return "Dnes už jste toho zapsali hodně, zkuste to zítra.";
          let shop = input.shopId ? await shopOf(input.shopId) : null;
          const newName = String(input.shopName ?? "").trim().slice(0, 100);
          if (!shop && newName) {
            const same = (await api.find("gab.eventShop", { eventId: l.ev.id }, { take: 200 })).find((x) => String(x.name).toLowerCase() === newName.toLowerCase());
            shop = same ?? (await api.create("gab.eventShop", { eventId: l.ev.id, name: newName }));
          }
          const r = await api.create("gab.eventRequest", {
            eventId: l.ev.id,
            shopId: shop?.id ?? null,
            attendeeId: l.a.id,
            description,
            qty: String(qty),
            unit: String(input.unit ?? "").trim().slice(0, 10) || null,
            personal: !!input.personal,
          });
          if (!input.personal) await setRequestShares(api, l, String(r.id), input.forIds ?? []);
          return null;
        }
        case "plus": {
          const r = await reqOf(input.id);
          if (!r || r.personal || r.status !== "requested") return "Tuhle položku už nejde přidat.";
          await api.update("gab.eventRequest", String(r.id), { qty: String(Number(r.qty ?? 1) + 1) });
          return null;
        }
        case "remove": {
          const r = await reqOf(input.id);
          if (!r || r.attendeeId !== l.a.id || r.status === "bought") return "Tuhle položku už nejde smazat.";
          await api.remove("gab.eventRequest", String(r.id));
          return null;
        }
        case "buyer": {
          const x = await shopOf(input.shopId);
          if (!x) return "Obchod nenalezen.";
          if (x.buyerId && x.buyerId !== l.a.id) return "Tady už nakupuje někdo jiný.";
          await api.update("gab.eventShop", String(x.id), { buyerId: x.buyerId ? null : l.a.id });
          return null;
        }
        case "for": {
          const r = await reqOf(input.id);
          if (!r) return "Položka nenalezena.";
          const shop = await shopOf(r.shopId);
          if (r.attendeeId !== l.a.id && shop?.buyerId !== l.a.id) return "Za koho se kupuje, mění žadatel nebo ten, kdo nakupuje.";
          if (r.expenseItemId) return "Položka je už spárovaná s účtenkou, za koho už opraví pořadatel.";
          const ids = input.forIds ?? [];
          await api.update("gab.eventRequest", String(r.id), { personal: !!input.personal });
          await setRequestShares(api, l, String(r.id), input.personal ? [] : ids);
          return null;
        }
        case "prices": {
          // bez účtenky: nakupující zapíše ceny a vznikne jeho výdaj s položkami (za koho si nese každá žádanka)
          const shop = await shopOf(input.shopId);
          if (!shop) return "Obchod nenalezen.";
          if (shop.buyerId !== l.a.id) return "Ceny zapisuje ten, kdo nakupuje.";
          if (shop.expenseId) return "K tomuhle seznamu už je účtenka.";
          const closed = expensesClosedReason(l.ev, await api.find("gab.eventAttendee", { eventId: l.ev.id }, { take: 5000 }));
          if (closed) return closed;
          const want = (input.prices ?? []).map((x) => ({ id: String(x.id), cents: toCents(String(x.price ?? "").replace(/\s/g, "").replace(",", ".") || "0") })).filter((x) => x.cents > BigInt(0));
          if (!want.length) return "Zapište ceny.";
          const reqs = await api.find("gab.eventRequest", { shopId: shop.id }, { take: 2000 });
          const pick = want.map((w) => ({ ...w, r: reqs.find((r) => String(r.id) === w.id) })).filter((w) => w.r && !w.r.expenseItemId);
          if (!pick.length) return "Položky už jsou zapsané.";
          const sum = pick.reduce((a, w) => a + w.cents, BigInt(0));
          const x = await api.create("gab.eventExpense", {
            eventId: l.ev.id,
            payerId: l.a.id,
            date: new Date().toISOString().slice(0, 10),
            kind: "expense",
            description: `Nákup – ${String(shop.name)}`.slice(0, 255),
            amount: fromCents(sum),
            forAll: true,
          } as RecordData);
          for (const w of pick) {
            const r = w.r!;
            const named = (await api.find("gab.eventRequestShare", { requestId: r.id }, { take: 200 })).length > 0;
            const it = await api.create("gab.eventExpenseItem", {
              expenseId: x.id,
              eventId: l.ev.id,
              description: String(r.description ?? "").slice(0, 255) || "—",
              amount: fromCents(w.cents),
              requestId: r.id,
              ...(r.personal && r.attendeeId ? { split: "requester", attendeeId: r.attendeeId } : named ? { split: "selected" } : { split: "all" }),
            } as RecordData);
            await api.update("gab.eventRequest", String(r.id), { status: "bought", expenseItemId: it.id });
          }
          await api.update("gab.eventShop", String(shop.id), { status: "bought", expenseId: x.id });
          return null;
        }
        case "bought": {
          const r = await reqOf(input.id);
          if (!r || r.expenseItemId) return "Položka je už spárovaná s účtenkou.";
          const shop = await shopOf(r.shopId);
          if (r.attendeeId !== l.a.id && shop?.buyerId !== l.a.id) return "Odškrtávat může ten, kdo nakupuje.";
          await api.update("gab.eventRequest", String(r.id), { status: input.on ? "bought" : "requested" });
          return null;
        }
      }
      return "Neznámá operace.";
    },
    client,
  );
}

/** nejvýš souborů k jednomu výdaji a výdajů účastníka za den (stránka bez přihlášení) */
const EXPENSE_FILES = 10;
const EXPENSES_PER_DAY = 40;

/**
 * Výdaj zapsaný účastníkem na stránce pozvánky: platil on, za všechny nebo za vybrané, částka (cizí měna kurzem ke dni).
 * Soubory: má-li účastník dodavatele (Založit účastníkům dodavatele), vznikne doklad ke zpracování na něj
 * (jako z Portálu, vytěží se), jinak jsou přílohou výdaje. Vrací chybu jako text, nebo null.
 */
export async function rsvpExpense(
  tenantId: string,
  token: string,
  input: RsvpExpenseInput,
  files: { name: string; type: string; data: Buffer }[],
  client: PrismaClient = prisma,
): Promise<string | null> {
  const l = await load(tenantId, token, client);
  if (!l || !expensesOn(l.ev)) return "Výdaje k této akci už nejde zapisovat.";
  const num = (v: unknown) =>
    Number(
      String(v ?? "")
        .replace(/\s/g, "")
        .replace(",", "."),
    );
  const car = input.kind === "car";
  const description = input.description.trim().slice(0, 255);
  const amount = num(input.amount);
  const km = num(input.km);
  const cons = input.consumption ? num(input.consumption) : 0;
  const fuel = input.fuelPrice ? num(input.fuelPrice) : 0;
  if (!description) return car ? "Doplňte trasu." : "Doplňte, za co jste platili.";
  if (car) {
    if (!(kmRate(l.ev) > 0)) return "Jízdy autem u této akce organizátor nezapnul.";
    if (!(km > 0 && km < 100_000)) return "Zadejte ujeté kilometry.";
    if (!(cons >= 0 && cons <= 100) || !(fuel >= 0 && fuel < 1000)) return "Zkontrolujte spotřebu a cenu paliva.";
    if (cons > 0 && !(fuel > 0) && !(Number(l.ev.fuelPrice ?? 0) > 0)) return "Zadejte cenu paliva.";
  } else if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e9) return "Zadejte částku.";
  if (car && files.length) return "K jízdě se účtenky nepřikládají.";
  if (files.length > EXPENSE_FILES) return `Najednou nejvýš ${EXPENSE_FILES} souborů.`;
  for (const f of files) {
    if (f.data.length > PORTAL_CAPS.maxFileMb * 1024 * 1024) return `Soubor ${f.name} je větší než ${PORTAL_CAPS.maxFileMb} MB.`;
    if (!sniffPortalFile(f.name, f.data)) return `Soubor ${f.name} není PDF ani obrázek.`;
  }
  const days = eventDays(l.ev);
  const now = new Date().toISOString().slice(0, 10);
  // den výdaje: zadaný (dny akce, týden před ní a po ní), jinak dnes
  const lo = new Date(Date.parse(`${days[0]}T00:00:00Z`) - 7 * 86400_000).toISOString().slice(0, 10);
  const hi = new Date(Date.parse(`${days.at(-1)}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
  const today = input.date && DAY.test(input.date) && input.date >= lo && input.date <= hi ? input.date : now;
  const made = await inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const all = await api.find("gab.eventAttendee", { eventId: l.ev.id }, { take: 2000 });
      const ids = input.forAll ? [] : [...new Set(input.attendeeIds)].filter((id) => all.some((a) => String(a.id) === id));
      const why = expensesClosedReason(l.ev, all);
      if (why) return why;
      if (!input.forAll && !ids.length) return "Vyberte, za koho jste platili.";
      const recent = await api.find(
        "gab.eventExpense",
        {
          eventId: l.ev.id,
          payerId: l.a.id,
          createdAt: { gte: new Date(Date.now() - 86400_000).toISOString() },
        },
        { take: EXPENSES_PER_DAY + 1 },
      );
      if (recent.length >= EXPENSES_PER_DAY) return "Dnes už jste zapsali hodně výdajů, zkuste to zítra.";
      const curs = await api.find("sys.currency", {}, { take: 200 });
      const cur = input.currencyId ? curs.find((c) => String(c.id) === input.currencyId) : null;
      const baseId = l.ctx.modules.has("gl") ? await accountingCurrencyId(api, l.ctx.companyId) : null;
      const foreign = !car && cur && String(cur.id) !== baseId;
      if (foreign && !l.ctx.modules.has("gl")) return "Zadejte částku v korunách.";
      const money = car ? "0" : fromCents(toCents(amount.toFixed(2)));
      // doklad ke zpracování jen pro účastníka s dodavatelem (proplacení přes saldo), jinak soubory k výdaji;
      // vyúčtování deníkem (soukromé osoby): účtenka se jen vytěží (položky výdaje), bez dokladu k zaúčtování
      const journal = l.ev.settleType === "journal";
      const vendor = files.length && !journal && l.ctx.modules.has("int") && l.ctx.modules.has("ap") && l.a.subjectId ? (await api.find("ap.vendor", { subjectId: l.a.subjectId }, { take: 1 }))[0] : null;
      const extractOnly = !!files.length && journal && !car && l.ctx.modules.has("int");
      const doc =
        vendor || extractOnly
        ? await api.create("int.document", {
            fileName: files[0].name.replace(/[\\/]/g, "_").slice(0, 200) || "doklad",
            target: vendor ? "apInvoice" : "none",
            source: "app",
            senderName: String(l.a.name || l.a.email || "").slice(0, 120),
            senderEmail: (l.a.email as string) || null,
            senderNote: description,
            docType: "receipt",
            ...(vendor ? { paymentState: "employee", payerVendorId: vendor.id } : {}),
            eventId: l.ev.id,
            ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`dim${n}`, l.ev[`dim${n}`]]).filter(([, v]) => v)),
          } as RecordData)
        : null;
      const x = await api.create("gab.eventExpense", {
        eventId: l.ev.id,
        payerId: l.a.id,
        date: today,
        description,
        ...(car
          ? {
              kind: "car",
              km: String(km),
              consumption: cons ? String(cons) : null,
              fuelPrice: fuel ? String(fuel) : null,
              // tankování v zahraničí: cena paliva je v této měně (obsluha ji přepočte kurzem)
              ...(fuel && cur && String(cur.id) !== baseId ? { currencyId: cur.id } : {}),
            }
          : foreign
            ? { currencyId: cur!.id, amountCur: money }
            : {
                amount: money,
                ...(cur ? { currencyId: cur.id, amountCur: money } : {}),
              }),
        forAll: !!input.forAll,
        equalShare: !!input.equalShare,
        documentId: doc ? doc.id : null,
      } as RecordData);
      for (const id of ids)
        await api.create("gab.eventExpenseShare", {
          expenseId: x.id,
          attendeeId: id,
        });
      // účtenka k nákupnímu seznamu obchodu: seznam je nakoupený, položky se po vytěžení spárují s žádankami
      const shop = input.shopId && l.ev.shoppingList && !car ? await api.get("gab.eventShop", input.shopId) : null;
      const shopId = shop && shop.eventId === l.ev.id && !shop.expenseId ? String(shop.id) : null;
      if (shopId) await api.update("gab.eventShop", shopId, { expenseId: x.id, status: "bought", buyerId: shop!.buyerId ?? l.a.id });
      return { expenseId: String(x.id), docId: doc ? String(doc.id) : null, extractOnly: !vendor && !!doc, shopId };
    },
    client,
  );
  if (typeof made === "string") return made;
  // soubory mimo transakci; doklad se vytěží na pozadí
  for (const f of files) {
    const name = f.name.replace(/[\\/]/g, "_").slice(0, 200) || "doklad";
    await addFile(l.ctx, made.docId ? "int.document" : "gab.eventExpense", made.docId ?? made.expenseId, { name, type: f.type || "application/octet-stream", data: f.data }, client).catch((e) => {
      if (!(e instanceof UserError)) throw e;
    });
  }
  if (made.docId)
    void extractDocument(l.ctx, made.docId, client)
      // jen vytěžit / nákupní seznam: položky účtenky rovnou k výdaji, u seznamu spárovat s žádankami
      .then(() =>
        made.extractOnly || made.shopId
          ? inTenant(
              l.ctx,
              async (s) => {
                await s.sys().action("gab.eventExpense", made.expenseId, "loadItems");
                const shop = made.shopId ? await s.sys().api().get("gab.eventShop", made.shopId) : null;
                if (shop) await matchShop(s.sys().api(), shop);
              },
              client,
            )
          : undefined,
      )
      .catch(() => undefined);
  return null;
}

const mutualPay = (ev: RecordData) => ev.settleType === "journal" && ev.settlePayment === "mutual";

/**
 * Vzájemné platby ze stránky pozvánky: číslo účtu účastníka (uloží se k jeho subjektu, QR ostatním) a potvrzení
 * převodu, který platí nebo dostává (zaplaceno / přijato). Vrací chybu pro účastníka, null = hotovo.
 */
export async function rsvpSettle(tenantId: string, token: string, input: { op: string; account?: string; id?: string }, client: PrismaClient = prisma): Promise<string | null> {
  const l = await load(tenantId, token, client);
  // číslo účtu jde zadat kdykoli, potvrzení převodu až po vyúčtování
  if (!l || !mutualPay(l.ev) || (input.op !== "account" && !l.ev.settledAt)) return "Vyúčtování akce se neplatí vzájemně.";
  // překlady mimo transakci (vlastní dotaz)
  const t = await getT(l.ctx.lang ?? "cs", l.ctx.tenantId);
  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      if (input.op === "account") return saveAttendeeAccount(api, l.a, String(input.account ?? ""));
      if (input.op !== "paid") return "Neznámá operace.";
      const x = input.id ? await api.get("gab.eventTransfer", input.id) : null;
      if (!x || x.eventId !== l.ev.id || (x.fromId !== l.a.id && x.toId !== l.a.id)) return "Platba nenalezena.";
      await confirmTransfer(api, String(x.id), `${String(l.a.name || l.a.email || "")} (${x.fromId === l.a.id ? t("@GAB:TransferByPayer") : t("@GAB:TransferByReceiver")})`, t, l.ctx.modules);
      return null;
    },
    client,
  );
}

/** Smazat vlastní výdaj (jen dokud akce neskončila a doklad není zpracovaný). */
export async function rsvpExpenseDelete(tenantId: string, token: string, expenseId: string, client: PrismaClient = prisma): Promise<boolean> {
  const l = await load(tenantId, token, client);
  if (!l || !UUID.test(expenseId)) return false;
  // jízda se zaúčtovanou fakturou řidiči: obsluha výdaje smazání odmítne
  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const x = await api.get("gab.eventExpense", expenseId);
      if (!x || String(x.payerId) !== String(l.a.id) || String(x.eventId) !== String(l.ev.id)) return false;
      if (expensesClosedReason(l.ev, await api.find("gab.eventAttendee", { eventId: l.ev.id }, { take: 2000 }))) return false;
      const doc = x.documentId && l.ctx.modules.has("int") ? await api.get("int.document", String(x.documentId)) : null;
      if (doc?.status === "listed") return false;
      for (const h of await api.find("gab.eventExpenseShare", { expenseId }, { take: 2000 })) await api.remove("gab.eventExpenseShare", String(h.id));
      await api.remove("gab.eventExpense", expenseId);
      if (doc) await api.remove("int.document", String(doc.id));
      return true;
    },
    client,
  ).catch((e) => {
    if (e instanceof UserError) return false;
    throw e;
  });
}

export async function rsvpInfo(tenantId: string, token: string, client: PrismaClient = prisma): Promise<RsvpInfo | null> {
  const l = await load(tenantId, token, client);
  if (!l) return null;
  const ce = toCalEvent(l.ev);
  return {
    company: l.company,
    title: ce.title,
    when: whenText(ce, "cs"),
    location: ce.location ?? null,
    navigate: ce.location ? navigateLink(String(ce.location)) : null,
    description: ce.description ?? null,
    name: String(l.a.name ?? ""),
    response: String(l.a.response ?? "none"),
    attended: l.a.attended ? String(l.a.attended) : null,
    note: String(l.a.responseNote ?? ""),
    arrive: l.a.arriveDate ? String(l.a.arriveDate).slice(0, 10) : null,
    leave: l.a.leaveDate ? String(l.a.leaveDate).slice(0, 10) : null,
    days: eventDays(l.ev),
    closed: closed(l.ev),
    google: googleCalendarLink(ce),
    logo: imgUrl(tenantId, token, "logo", l.ev.logo),
    background: imgUrl(tenantId, token, "bg", l.ev.backgroundImage),
    backgroundMobile: imgUrl(tenantId, token, "bgm", l.ev.backgroundImageMobile),
    family: await familyOf(l, client),
    portal: expensesOn(l.ev) ? `/p/${l.tenantCode}?akce=${token}` : null,
    expenses: await rsvpExpenses(l, client),
    profile: await profileOf(l, client),
  };
}

/** Mé údaje: jméno, kontakty ze subjektu (jen ke čtení) a vlastní bankovní účty. */
async function profileOf(l: NonNullable<Awaited<ReturnType<typeof load>>>, client: PrismaClient): Promise<RsvpProfile> {
  const subjectId = l.a.subjectId ? String(l.a.subjectId) : null;
  const base: RsvpProfile = { name: String(l.a.name ?? ""), email: l.a.email ? String(l.a.email) : null, phone: null, accounts: [] };
  if (!subjectId) return base;
  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const subj = await api.get("gab.subject", subjectId);
      const contacts = await api.find("gab.contact", { subjectId }, { take: 50 });
      const phone = contacts.find((c) => String(c.kind) === "phone" && c.value);
      const accounts = await api.find("gab.bankAccount", { subjectId }, { take: 50 });
      return {
        name: String(subj?.name ?? base.name),
        email: base.email ?? (subj?.email ? String(subj.email) : null) ?? (contacts.find((c) => String(c.kind) === "email" && c.value)?.value as string) ?? null,
        phone: phone ? String(phone.value) : (subj?.phone ? String(subj.phone) : null),
        accounts: accounts
          .filter((x) => !x.blocked)
          .map((x) => ({ id: String(x.id), label: String(x.accountNum || x.iban || ""), isDefault: !!x.isDefault }))
          .filter((x) => x.label),
      };
    },
    client,
  );
}

/**
 * Mé údaje ze stránky pozvánky: přidání účtu a volba toho, na který chodí vrácené peníze.
 * Kontakty se odsud nemění (e-mail je adresa pozvánky) — ty opraví pořadatel.
 */
export async function rsvpProfile(tenantId: string, token: string, input: { op: string; account?: string; id?: string }, client: PrismaClient = prisma): Promise<string | null> {
  const l = await load(tenantId, token, client);
  if (!l) return "Neplatný odkaz.";
  return inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      if (input.op === "account") return saveAttendeeAccount(api, l.a, String(input.account ?? ""));
      if (input.op !== "default") return "Neznámá operace.";
      const subjectId = l.a.subjectId ? String(l.a.subjectId) : null;
      const mine = subjectId ? await api.find("gab.bankAccount", { subjectId }, { take: 50 }) : [];
      const pick = mine.find((x) => String(x.id) === String(input.id ?? ""));
      if (!pick) return "Účet nenalezen.";
      for (const x of mine) if (x.isDefault && x.id !== pick.id) await api.update("gab.bankAccount", String(x.id), { isDefault: false });
      if (!pick.isDefault) await api.update("gab.bankAccount", String(pick.id), { isDefault: true });
      return null;
    },
    client,
  );
}

export interface RsvpInput {
  answer: string;
  note?: string;
  arrive?: string | null;
  leave?: string | null;
}

/** Zápis odpovědi; `false` = neplatný odkaz, akce skončila nebo dny mimo akci. Organizátorovi upozornění (a e-mail). */
export async function rsvpAnswer(tenantId: string, token: string, input: RsvpInput, client: PrismaClient = prisma): Promise<boolean> {
  const answer = input.answer;
  if (!(RSVP_ANSWERS as readonly string[]).includes(answer)) return false;
  const l = await load(tenantId, token, client);
  if (!l || closed(l.ev)) return false;
  const days = eventDays(l.ev);
  const day = (v: unknown) => (typeof v === "string" && DAY.test(v) && days.includes(v) ? v : null);
  // Účast = celá akce: příjezd a odjezd jsou její první a poslední den (částečná si je zadává sama,
  // Neúčast je nechá prázdné) — organizátor tak má v přehledu rovnou od kdy do kdy
  const arrive = answer === "partial" ? day(input.arrive) : answer === "yes" ? (days[0] ?? null) : null;
  const leave = answer === "partial" ? day(input.leave) : answer === "yes" ? (days[days.length - 1] ?? null) : null;
  if ((input.arrive && answer === "partial" && !arrive) || (input.leave && answer === "partial" && !leave) || (arrive && leave && leave < arrive)) return false;
  const note =
    String(input.note ?? "")
      .trim()
      .slice(0, 255) || null;
  const same =
    l.a.response === answer && (l.a.responseNote ?? null) === note && String(l.a.arriveDate ?? "").slice(0, 10) === (arrive ?? "") && String(l.a.leaveDate ?? "").slice(0, 10) === (leave ?? "");
  if (same) return true; // stejná odpověď znovu (obnovení stránky) — nic nového, nic neposílat
  const t = await getT("cs", tenantId);
  const label = t(answer === "yes" ? "@GAB:AttYes" : answer === "partial" ? "@GAB:AttPartial" : "@GAB:AttNo");
  const fmt = (d: string | null) => (d ? `${Number(d.slice(8, 10))}. ${Number(d.slice(5, 7))}.` : "");
  // rozsah ve zprávě jen u částečné účasti; u celé akce je to jen šum (v záznamu data jsou)
  const span = answer === "partial" && (arrive || leave) ? ` (${fmt(arrive)}–${fmt(leave)})` : "";
  const who = String(l.a.name || l.a.email || "");
  const notifyTo = String(l.cal?.notifyEmail ?? "").trim();
  const mailId = await inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      await api.update("gab.eventAttendee", String(l.a.id), {
        response: answer,
        responseNote: note,
        arriveDate: arrive,
        leaveDate: leave,
        respondedAt: new Date().toISOString(),
      });
      const params = {
        name: who,
        answer: `${label}${span}`,
        title: String(l.ev.title),
      };
      if (l.ev.organizer)
        await notify(api, {
          kind: "info",
          title: "@GAB:AttNotice",
          params,
          message: note,
          href: `/gab/event/${l.ev.id}`,
          userId: String(l.ev.organizer),
          key: `rsvp:${l.a.id}:${answer}:${arrive}:${leave}`,
          dedupeHours: 1,
        });
      if (!notifyTo || !l.ctx.modules.has("int")) return null;
      const body = [t("@GAB:AttNoticeBody", params), note ? `${t("@GAB:AttResponseNote")}: ${note}` : ""].filter(Boolean).join("\n\n");
      return String(
        (
          await api.create("int.mail", {
            mailTo: notifyTo,
            subject: t("@GAB:AttNoticeSubject", params).slice(0, 250),
            body,
            status: "draft",
            reference: String(l.ev.title).slice(0, 200),
            sourceObject: "gab.event",
            sourceId: String(l.ev.id),
          } as RecordData)
        ).id,
      );
    },
    client,
  );
  // e-mail organizátorovi mimo transakci; nevyjde-li, odpověď platí (koncept zůstane v Odeslané poště)
  if (mailId) await sendMail(l.ctx, mailId, client).catch(() => null);
  return true;
}

/** Pozvánka .ics pro účastníka (řada i upravené výskyty). */
export async function rsvpIcs(tenantId: string, token: string, client: PrismaClient = prisma): Promise<{ name: string; data: string } | null> {
  const l = await load(tenantId, token, client);
  if (!l) return null;
  const data = await inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      const kids = (await api.find("gab.event", { parentId: l.ev.id }, { take: 1000 })).filter((k) => !k.cancelled);
      return buildIcs([...(await withSkips(api, [l.ev])), ...kids.map(toCalEvent)], { holidays: await companyHolidays(api) });
    },
    client,
  );
  return { name: "pozvanka.ics", data };
}

/** Logo a pozadí stránky akce (jen obrázky). */
export async function rsvpImage(tenantId: string, token: string, kind: string, client: PrismaClient = prisma): Promise<{ data: Buffer; mime: string } | null> {
  const l = await load(tenantId, token, client);
  // QR platba doplatku z vyúčtování (obrázek do e-mailu s vyúčtováním)
  if (kind === "qr" || kind === "qrg" || kind.startsWith("qr-")) {
    if (!l?.ev.settledAt) return null;
    const qr = await inTenant(
      l.ctx,
      async (s) => {
        const api = s.sys().api();
        const base = await accountingCurrencyId(api, l.ctx.companyId ?? null);
        const cur = base ? await api.get("sys.currency", base) : null;
        const r = await settlementReport(api, l.ev, l.a, String(cur?.code ?? "CZK"));
        if (kind === "qr") return r.qr;
        // qrg = platba za celou skupinu plátce (rodič za své děti)
        if (kind === "qrg") return r.group?.qr ?? null;
        return r.transfers.find((x) => `qr-${x.id}` === kind)?.qr ?? null;
      },
      client,
    );
    return qr ? { data: await QRCode.toBuffer(qr, { margin: 1, width: 300 }), mime: "image/png" } : null;
  }
  const ref = !l ? null : kind === "logo" ? l.ev.logo : kind === "bg" ? l.ev.backgroundImage : kind === "bgm" ? l.ev.backgroundImageMobile : null;
  if (!l || !ref) return null;
  try {
    const f = await readFile(l.ctx, String(ref), client);
    return /^image\/(png|jpeg|webp|gif)$/.test(f.mime) ? { data: f.data, mime: f.mime } : null;
  } catch (e) {
    if (e instanceof UserError) return null;
    throw e;
  }
}

/**
 * Vstup do Portálu z pozvánky (`/p/<kód>?akce=<klíč účastníka>`): e-mail účastníka k předvyplnění přihlášení, akce
 * k předvybrání a u Portálu „Vlastní pro akci“ logo / pozadí akce. Null = odkaz neplatí nebo akce Portál nemá.
 */
export interface EventPortalEntry {
  tenantId: string;
  eventId: string;
  /** firma akce: vzhled Portálu z jejího portálu (ne z prvního portálu organizace) */
  companyId: string;
  title: string;
  email: string;
  own: boolean;
  logo: string | null;
  background: string | null;
}

export async function eventPortalEntry(tenantId: string, token: string, client: PrismaClient = prisma): Promise<EventPortalEntry | null> {
  const l = await load(tenantId, token, client);
  if (!l || !l.ev.expensePortal || l.ev.expensePortal === "none") return null;
  const own = l.ev.expensePortal === "event";
  return {
    tenantId,
    eventId: String(l.ev.id),
    companyId: String(l.ctx.companyId),
    title: String(l.ev.title ?? ""),
    email: String(l.a.email ?? ""),
    own,
    logo: own ? imgUrl(tenantId, token, "logo", l.ev.logo) : null,
    background: own ? imgUrl(tenantId, token, "bg", l.ev.backgroundImage) : null,
  };
}
