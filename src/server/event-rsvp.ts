/**
 * Odpověď na pozvánku z kalendáře bez přihlášení: odkaz z e-mailu `/rsvp/<tenant>/<klíč účastníka>`.
 * Účast / Neúčast z odkazu zapíše stránka sama po načtení v prohlížeči (kontroly pošty, které odkazy otevírají,
 * stránku nespouští); Částečná účast = výběr dne příjezdu a odjezdu. Odpověď jde měnit, dokud akce neskončí.
 * Organizátor dostane upozornění, kalendář s e-mailem pro oznámení i e-mail. Pozvánka .ics a logo / pozadí
 * akce tamtéž (`/rsvp/…/ics`, `/rsvp/…/img/<logo|bg>`).
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type RecordData } from "@/core/module";
import { ADMIN } from "@/core/security";
import { toCalEvent, withSkips } from "@/modules/gab/calendar";
import { companyHolidays } from "@/modules/gab/holidays";
import { buildIcs, pragueDay } from "@/modules/gab/ics";
import { notify } from "@/modules/sys/notify";
import { prisma, withTenant } from "./db";
import { inTenant, type Ctx } from "./data";
import { readFile } from "./docuref";
import { getT } from "./i18n";
import { sendMail } from "./mail";
import { companyModules } from "./modules";
import { googleCalendarLink, whenText } from "./calendar";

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
  description: string | null;
  name: string;
  response: string;
  note: string;
  arrive: string | null;
  leave: string | null;
  /** dny akce (vícedenní akce: výběr příjezdu a odjezdu) */
  days: string[];
  closed: boolean;
  google: string;
  logo: string | null;
  background: string | null;
  /** Portál pro výdaje akce (`/p/<kód>?akce=<klíč>`), jinak null */
  portal: string | null;
}

async function load(tenantId: string, token: string, client: PrismaClient) {
  if (!UUID.test(tenantId) || !TOKEN.test(token)) return null;
  const tenant = await client.sysTenant.findUnique({ where: { id: tenantId }, include: { modules: true, users: { where: { role: "admin" }, take: 1 } } });
  if (!tenant) return null;
  const row = await withTenant(
    tenantId,
    async (tx) => {
      const a = await (tx as unknown as { gabEventAttendee: { findFirst(a: unknown): Promise<Record<string, unknown> | null> } }).gabEventAttendee.findFirst({ where: { tenantId, token } });
      if (!a) return null;
      const c = await tx.sysCompany.findFirst({ where: { id: String(a.companyId), tenantId } });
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
    modules: await companyModules(tenantId, String(row.a.companyId), tenant.modules.map((m) => m.moduleId), client),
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

export async function rsvpInfo(tenantId: string, token: string, client: PrismaClient = prisma): Promise<RsvpInfo | null> {
  const l = await load(tenantId, token, client);
  if (!l) return null;
  const ce = toCalEvent(l.ev);
  return {
    company: l.company,
    title: ce.title,
    when: whenText(ce, "cs"),
    location: ce.location ?? null,
    description: ce.description ?? null,
    name: String(l.a.name ?? ""),
    response: String(l.a.response ?? "none"),
    note: String(l.a.responseNote ?? ""),
    arrive: l.a.arriveDate ? String(l.a.arriveDate).slice(0, 10) : null,
    leave: l.a.leaveDate ? String(l.a.leaveDate).slice(0, 10) : null,
    days: eventDays(l.ev),
    closed: closed(l.ev),
    google: googleCalendarLink(ce),
    logo: imgUrl(tenantId, token, "logo", l.ev.logo),
    background: imgUrl(tenantId, token, "bg", l.ev.backgroundImage),
    portal: l.ev.expensePortal && l.ev.expensePortal !== "none" && !l.ev.cancelled ? `/p/${l.tenantCode}?akce=${token}` : null,
  };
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
  const arrive = answer === "partial" ? day(input.arrive) : null;
  const leave = answer === "partial" ? day(input.leave) : null;
  if ((input.arrive && answer === "partial" && !arrive) || (input.leave && answer === "partial" && !leave) || (arrive && leave && leave < arrive)) return false;
  const note = String(input.note ?? "").trim().slice(0, 255) || null;
  const same = l.a.response === answer && (l.a.responseNote ?? null) === note && String(l.a.arriveDate ?? "").slice(0, 10) === (arrive ?? "") && String(l.a.leaveDate ?? "").slice(0, 10) === (leave ?? "");
  if (same) return true; // stejná odpověď znovu (obnovení stránky) — nic nového, nic neposílat
  const t = await getT("cs", tenantId);
  const label = t(answer === "yes" ? "@GAB:AttYes" : answer === "partial" ? "@GAB:AttPartial" : "@GAB:AttNo");
  const fmt = (d: string | null) => (d ? `${Number(d.slice(8, 10))}. ${Number(d.slice(5, 7))}.` : "");
  const span = arrive || leave ? ` (${fmt(arrive)}–${fmt(leave)})` : "";
  const who = String(l.a.name || l.a.email || "");
  const notifyTo = String(l.cal?.notifyEmail ?? "").trim();
  const mailId = await inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      await api.update("gab.eventAttendee", String(l.a.id), { response: answer, responseNote: note, arriveDate: arrive, leaveDate: leave, respondedAt: new Date().toISOString() });
      const params = { name: who, answer: `${label}${span}`, title: String(l.ev.title) };
      if (l.ev.organizer) await notify(api, { kind: "info", title: "@GAB:AttNotice", params, message: note, href: `/gab/event/${l.ev.id}`, userId: String(l.ev.organizer), key: `rsvp:${l.a.id}:${answer}:${arrive}:${leave}`, dedupeHours: 1 });
      if (!notifyTo || !l.ctx.modules.has("int")) return null;
      const body = [t("@GAB:AttNoticeBody", params), note ? `${t("@GAB:AttResponseNote")}: ${note}` : ""].filter(Boolean).join("\n\n");
      return String((await api.create("int.mail", { mailTo: notifyTo, subject: t("@GAB:AttNoticeSubject", params).slice(0, 250), body, status: "draft", reference: String(l.ev.title).slice(0, 200), sourceObject: "gab.event", sourceId: String(l.ev.id) } as RecordData)).id);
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
  const ref = !l ? null : kind === "logo" ? l.ev.logo : kind === "bg" ? l.ev.backgroundImage : null;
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
