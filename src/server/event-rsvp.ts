/**
 * Odpověď na pozvánku z kalendáře bez přihlášení: odkaz z e-mailu `/rsvp/<tenant>/<klíč účastníka>`.
 * Stránka ukáže akci a zvolenou odpověď, zápis až po potvrzení (odkaz v e-mailu otevírají i kontroly pošty).
 * Odpověď jde změnit, dokud akce neskončí. Pozvánka .ics ke stažení tamtéž (`/api/rsvp/…/ics`).
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import type { RecordData } from "@/core/module";
import { ADMIN } from "@/core/security";
import { toCalEvent, withSkips } from "@/modules/gab/calendar";
import { companyHolidays } from "@/modules/gab/holidays";
import { buildIcs } from "@/modules/gab/ics";
import { prisma, withTenant } from "./db";
import { inTenant, type Ctx } from "./data";
import { companyModules } from "./modules";
import { googleCalendarLink, whenText } from "./calendar";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{16,40}$/;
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
  closed: boolean;
  google: string;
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
      return a && ev ? { a, ev } : null;
    },
    client,
  );
  return found ? { ctx, company: row.company.name, ...found } : null;
}

/** konec akce (u opakované konec řady), po něm odpověď nejde změnit */
function closed(ev: RecordData): boolean {
  if (ev.cancelled) return true;
  const until = ev.repeat && ev.repeat !== "none" ? (ev.repeatUntil ? new Date(`${String(ev.repeatUntil).slice(0, 10)}T23:59:59Z`) : null) : new Date(String(ev.end || ev.start));
  return !!until && until.getTime() < Date.now() - 86400_000;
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
    description: ce.description ?? null,
    name: String(l.a.name ?? ""),
    response: String(l.a.response ?? "none"),
    note: String(l.a.responseNote ?? ""),
    closed: closed(l.ev),
    google: googleCalendarLink(ce),
  };
}

/** Zápis odpovědi; `false` = neplatný odkaz nebo akce už skončila. */
export async function rsvpAnswer(tenantId: string, token: string, answer: string, note: string, client: PrismaClient = prisma): Promise<boolean> {
  if (!(RSVP_ANSWERS as readonly string[]).includes(answer)) return false;
  const l = await load(tenantId, token, client);
  if (!l || closed(l.ev)) return false;
  await inTenant(
    l.ctx,
    (s) => s.sys().api().update("gab.eventAttendee", String(l.a.id), { response: answer, responseNote: note.trim().slice(0, 255) || null, respondedAt: new Date().toISOString() }),
    client,
  );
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
