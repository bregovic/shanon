/**
 * Kalendář pro obrazovky: výskyty událostí v rozmezí (opakované rozvinuté) – panel na úvodní stránce
 * a měsíční pohled /gab/month. Pozvánka e-mailem: .ics v příloze, každému pozvanému zvlášť.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type ActionOutcome, type DataApi, type RecordData } from "@/core/module";
import { ADMIN, can } from "@/core/security";
import { toCalEvent, withSkips } from "@/modules/gab/calendar";
import { companyHolidays, companyNameDays } from "@/modules/gab/holidays";
import { inviteAttendees, markInvited, rsvpPath } from "@/modules/gab/attendees";
import { nameList, noMailAttendees, type NoMailAttendees } from "@/modules/gab/comm-channels";
import { navigateLink } from "@/lib/maps";
import { closeWorkItems } from "@/modules/wf/work";
import { buildIcs, occurrences, pragueDay, pragueToUtc, type CalEvent } from "@/modules/gab/ics";
import { holidaysInYear } from "@/lib/holidays";
import { addFile } from "./docuref";
import { inTenant, type Ctx } from "./data";
import { getT } from "./i18n";
import { sendMailRecord } from "./mail-list";
import { listEmails, parseRecipients } from "./share-mail";
import { publicUrl } from "./system-mail";


export interface CalItem {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  color: string;
  calendar: string;
  calendarId: string;
  repeat: boolean;
  /** odkaz položky (nepřítomnost → žádost, narozeniny → subjekt); prázdné = událost kalendáře */
  href?: string | null;
  /** položka z adresáře (narozeniny / svátek), ne událost */
  kind?: "birthday" | "nameDay";
}

/** Zdroj kalendáře s nepřítomnostmi zaměstnanců (schválené žádosti). */
const ABSENCE = { id: "attendance", color: "#8764b8" };
/** důvody, které jsou údajem o zdraví — kolegové vidí jen „Nepřítomen“ (GDPR) */
const HEALTH = new Set(["sick", "sickDay", "doctor"]);
const absenceOn = (ctx: Ctx) => ctx.modules.has("hr") && !!ctx.companyId;

/** Zdroj zobrazení kalendáře (kalendář firmy; později i docházka apod.) */
export interface CalSource {
  id: string;
  name: string;
  color: string;
}

/** Kalendáře firmy pro výběr zobrazení (výchozí první) a Docházka (nepřítomnosti zaměstnanců). */
export async function calendarSources(ctx: Ctx): Promise<CalSource[]> {
  if (!ctx.modules.has("gab") || !ctx.companyId || !can(ctx.perms, "gab.event", "read")) return [];
  const cals = await inTenant(ctx, async (s) =>
    (await s.sys().api().find("gab.calendar", {}, { take: 100 }))
      .sort((a, b) => Number(!!b.isDefault) - Number(!!a.isDefault) || String(a.name).localeCompare(String(b.name), "cs"))
      .map((c) => ({ id: String(c.id), name: String(c.name), color: String(c.color || "#0f6cbd") })),
  );
  if (!absenceOn(ctx)) return cals;
  const t = await getT(ctx.lang ?? "cs", ctx.tenantId);
  return [...cals, { ...ABSENCE, name: t("@HR:AttendanceCal") }];
}

/** Nepřítomnosti v [from, to): schválené žádosti (bez přesčasu) jako celodenní položky; důvod podle práva a GDPR. */
async function absenceItems(ctx: Ctx, api: DataApi, from: Date, to: Date, t: (r: string) => string): Promise<CalItem[]> {
  const f = pragueDay(from);
  const tDay = pragueDay(new Date(to.getTime() - 1));
  const reqs = (await api.find("hr.request", { status: "approved", dateFrom: { lte: tDay } }, { take: 5000 })).filter((r) => r.kind !== "overtime" && String(r.dateTo ?? r.dateFrom).slice(0, 10) >= f);
  if (!reqs.length) return [];
  const ids = [...new Set(reqs.map((r) => String(r.employeeId)))];
  const names = new Map((await api.find("hr.employee", { id: { in: ids } }, { take: ids.length })).map((e) => [String(e.id), String(e.name ?? e.personalNum)]));
  const detail = can(ctx.perms, "hr.request", "read");
  const day = (d: string, h: number) => pragueToUtc(...(d.split("-").map(Number) as [number, number, number]), h, 0, 0).toISOString();
  return reqs.map((r) => {
    const kind = String(r.kind);
    const why = !detail && HEALTH.has(kind) ? t("@HR:Absence") : t(`@HR:Ak${kind[0].toUpperCase()}${kind.slice(1)}`);
    return {
      id: String(r.id),
      title: `${names.get(String(r.employeeId)) ?? ""} – ${why}`,
      start: day(String(r.dateFrom).slice(0, 10), 0),
      end: day(String(r.dateTo ?? r.dateFrom).slice(0, 10), 23),
      allDay: true,
      location: null,
      color: ABSENCE.color,
      calendar: t("@HR:AttendanceCal"),
      calendarId: ABSENCE.id,
      repeat: false,
      href: detail ? `/hr/request/${r.id}` : null,
    };
  });
}

/**
 * Narozeniny a svátky osob z adresáře firmy v [from, to) pro kalendáře se zapnutým „Narozeniny“ / „Svátky“
 * (barva a zobrazení podle kalendáře). Svátek podle křestního jména (první slovo názvu, jinak poslední).
 */
async function subjectDayItems(api: DataApi, cals: RecordData[], from: Date, to: Date, t: (r: string) => string): Promise<CalItem[]> {
  const bCal = cals.find((c) => c.birthdays);
  const nCal = cals.find((c) => c.nameDays);
  if (!bCal && !nCal) return [];
  const f = pragueDay(from);
  const l = pragueDay(new Date(to.getTime() - 1));
  const people = await api.find("gab.subject", { type: "person" }, { take: 50_000 });
  const nd = nCal ? await companyNameDays(api) : new Map<string, string[]>();
  const nameDaysOf = (w: string) => nd.get(w.trim().toLocaleLowerCase("cs")) ?? [];
  const out: CalItem[] = [];
  const item = (cal: RecordData, kind: "birthday" | "nameDay", p: RecordData, day: string, title: string): CalItem => ({
    id: `${kind}:${p.id}:${day}`,
    title,
    start: pragueToUtc(...(day.split("-").map(Number) as [number, number, number]), 0, 0, 0).toISOString(),
    end: pragueToUtc(...(day.split("-").map(Number) as [number, number, number]), 23, 59, 0).toISOString(),
    allDay: true,
    location: null,
    color: String(cal.color || "#0f6cbd"),
    calendar: String(cal.name ?? ""),
    calendarId: String(cal.id),
    repeat: false,
    href: `/gab/subject/${p.id}`,
    kind,
  });
  // MM-DD v roce y (29. 2. v nepřestupném roce → 28. 2.)
  const inYear = (y: number, md: string) => (md === "02-29" && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? `${y}-02-28` : `${y}-${md}`);
  const years: number[] = [];
  for (let y = Number(f.slice(0, 4)); y <= Number(l.slice(0, 4)); y++) years.push(y);
  for (const p of people) {
    const name = String(p.name ?? "").trim();
    if (!name) continue;
    const born = p.birthDate ? String(p.birthDate).slice(0, 10) : "";
    if (bCal && born)
      for (const y of years) {
        const day = inYear(y, born.slice(5));
        const age = y - Number(born.slice(0, 4));
        if (day >= f && day <= l && age >= 0) out.push(item(bCal, "birthday", p, day, `${t("@GAB:Birthday")}: ${name}${age > 0 ? ` (${age})` : ""}`));
      }
    if (nCal) {
      const words = name.split(/\s+/);
      const days = nameDaysOf(words[0]).length ? nameDaysOf(words[0]) : words.length > 1 ? nameDaysOf(words[words.length - 1]) : [];
      for (const y of years)
        for (const md of days) {
          const day = inYear(y, md);
          if (day >= f && day <= l) out.push(item(nCal, "nameDay", p, day, `${t("@GAB:NameDay")}: ${name}`));
        }
    }
  }
  return out;
}

/** Výskyty událostí firmy v [from, to), seřazené (zrušené a nahrazené výskyty ne). Bez práva číst události = null. */
export async function calendarItems(ctx: Ctx, from: Date, to: Date): Promise<CalItem[] | null> {
  if (!ctx.modules.has("gab") || !ctx.companyId || !can(ctx.perms, "gab.event", "read")) return null;
  // překlady mimo transakci (nepřítomnosti zaměstnanců, narozeniny a svátky)
  const t = await getT(ctx.lang ?? "cs", ctx.tenantId);
  return inTenant(ctx, async (s) => {
    const api = s.sys().api();
    const holidays = await companyHolidays(api);
    const cals = new Map((await api.find("gab.calendar", {}, { take: 100 })).map((c) => [String(c.id), c]));
    // opakované vždy (rozvinou se), jednorázové jen kolem rozmezí (dlouhé akce do měsíce zpět)
    const rows = await api.find(
      "gab.event",
      { start: { lt: to }, OR: [{ repeat: { not: "none" } }, { start: { gte: new Date(from.getTime() - 31 * 86_400_000) } }] },
      { take: 5000 },
    );
    const out: CalItem[] = [];
    const live = rows.filter((r) => !r.cancelled);
    const events = await withSkips(api, live);
    for (const [i, r] of live.entries()) {
      const cal = cals.get(String(r.calendarId));
      for (const o of occurrences(events[i], from, to, holidays))
        out.push({
          id: String(r.id),
          title: String(r.title),
          start: o.start.toISOString(),
          end: o.end.toISOString(),
          allDay: !!r.allDay,
          location: (r.location as string) || null,
          color: String(cal?.color || "#0f6cbd"),
          calendar: String(cal?.name ?? ""),
          calendarId: String(r.calendarId ?? ""),
          repeat: (r.repeat ?? "none") !== "none",
        });
    }
    if (absenceOn(ctx)) out.push(...(await absenceItems(ctx, api, from, to, t)));
    out.push(...(await subjectDayItems(api, [...cals.values()], from, to, t)));
    return out.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title, "cs"));
  });
}

/** Svátky země firmy ve dnech [from, to] (YYYY-MM-DD → název) pro měsíční pohled. */
export async function holidayDays(ctx: Ctx, from: string, to: string): Promise<Record<string, string>> {
  if (!ctx.modules.has("gab") || !ctx.companyId) return {};
  const rules = await inTenant(ctx, (s) => companyHolidays(s.sys().api()));
  const out: Record<string, string> = {};
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) for (const [d, name] of holidaysInYear(rules, rules[0]?.country ?? "", y)) if (d >= from && d <= to) out[d] = name;
  return out;
}

/** Přehled: akce od dneška dva týdny dopředu, které ještě neskončily (+ pražský dnešek a zítřek pro popisky). */
export async function upcomingEvents(ctx: Ctx): Promise<{ items: CalItem[]; today: string; tomorrow: string } | null> {
  const now = new Date();
  const today = pragueDay(now);
  const [y, m, d] = today.split("-").map(Number);
  const items = await calendarItems(ctx, pragueToUtc(y, m, d), pragueToUtc(y, m, d + 15));
  if (!items) return null;
  return { items: items.filter((e) => e.kind !== "nameDay" && new Date(e.end).getTime() > now.getTime()), today, tomorrow: pragueDay(pragueToUtc(y, m, d + 1, 12)) };
}

/** „pátek 12. 12. 2026 9:00–10:30“ v pražském čase. */
export function whenText(e: { start: string; end?: string | null; allDay?: boolean }, lang = "cs"): string {
  const loc = lang === "en" ? "en-GB" : "cs-CZ";
  const start = new Date(e.start);
  const end = e.end ? new Date(e.end) : null;
  const day = (d: Date) => d.toLocaleDateString(loc, { timeZone: "Europe/Prague", weekday: "long", day: "numeric", month: "numeric", year: "numeric" });
  const time = (d: Date) => d.toLocaleTimeString(loc, { timeZone: "Europe/Prague", hour: "numeric", minute: "2-digit" });
  // celodenní akce (i ta, které čas nikdo nezadal, tedy půlnoc–půlnoc) jen daty, bez „0:00“
  const midnight = (d: Date) => d.toLocaleTimeString("cs-CZ", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" }) === "00:00";
  if (e.allDay || (midnight(start) && (!end || midnight(end)))) {
    const last = end && end.getTime() > start.getTime() ? new Date(end.getTime() - 1) : start;
    return pragueDay(last) !== pragueDay(start) ? `${day(start)} – ${day(last)}` : day(start);
  }
  if (!end) return `${day(start)} ${time(start)}`;
  return pragueDay(end) === pragueDay(start) ? `${day(start)} ${time(start)}–${time(end)}` : `${day(start)} ${time(start)} – ${day(end)} ${time(end)}`;
}

/**
 * Pozvánka: e-mail z pošty firmy každému pozvanému zvlášť (rozesílací seznam + adresy), v příloze .ics
 * a přílohy události (propozice, mapa). Pošle se jen účastníkům se stavem Neodesláno / Změna k odeslání
 * (změna akce po rozeslání je přepne sama, Poslat znovu ručně); odeslaným stav Odesláno.
 * Termín opakované akce „K potvrzení“ se napřed potvrdí.
 */
export async function sendEventInvite(ctx: Ctx, id: string, client?: PrismaClient): Promise<ActionOutcome | undefined> {
  if (!ctx.modules.has("int")) throw new UserError("@GAB:EventInviteNoMail");
  const t = await getT(ctx.lang ?? "cs", ctx.tenantId);
  const ev = await inTenant(ctx, (s) => s.sys().api().get("gab.event", id), client);
  if (!ev) throw new UserError("@SYS:NotFound");
  if (ev.state === "toConfirm") throw new UserError("@GAB:EventConfirmFirst");
  const { emails, invalid } = parseRecipients(String(ev.attendees ?? ""));
  if (invalid.length) throw new UserError("@SYS:ShareInvalid", { list: invalid.slice(0, 5).join(", ") });
  const ce = toCalEvent(ev);
  // pozvaní = účastníci akce s klíčem pro odpověď (adresy + členové seznamu se jménem a subjektem)
  const listed = ev.listId ? await listEmails(ctx, String(ev.listId)) : { emails: [] as string[] };
  let manual: string[] = [];
  let families = new Map<string, { name: string; token: string }[]>();
  // způsob komunikace bez e-mailu (WhatsApp, pošta): účastník na akci je, zpráva mu nejde
  let noMail: NoMailAttendees = { ids: new Set(), contacts: new Set(), names: [] };
  const tokens = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const members = ev.listId ? await api.find("gab.mailingListMember", { listId: ev.listId, unsubscribed: false }, { take: 100_000 }) : [];
      const byEmail = new Map(members.map((m) => [String(m.email ?? "").toLowerCase(), m]));
      // účastníci zadaní ručně (bez seznamu i adres): e-mail z řádku, jinak ze subjektu (subjekt nebo jeho kontakt)
      manual = await manualAttendeeEmails(api, id);
      families = await attendeeFamilies(api, id, (await noMailAttendees(api, await api.find("gab.eventAttendee", { eventId: id }, { take: 5000 }))).contacts);
      const all = [...new Set([...emails.map((e) => e.toLowerCase()), ...listed.emails, ...manual])];
      if (!all.length && !families.size && !(await api.find("gab.eventAttendee", { eventId: id }, { take: 1 })).length) throw new UserError("@GAB:EventNoInvitees");
      // kontaktní osoby dostanou zprávu, ale účastníky akce se tím nestávají (jen zastupují)
      manual = [...new Set([...manual, ...families.keys()])];
      const people = all.map((email) => ({
        email,
        name: (byEmail.get(email)?.name as string) || null,
        subjectId: (byEmail.get(email)?.subjectId as string) || null,
      }));
      const out = await inviteAttendees(api, id, people);
      const rows = await api.find("gab.eventAttendee", { eventId: id }, { take: 5000 });
      noMail = await noMailAttendees(api, rows);
      if (noMail.ids.size) {
        const byToken = new Map(rows.map((a) => [String(a.token), a]));
        for (const [email, token] of [...out]) {
          if (!noMail.ids.has(String(byToken.get(token)?.id))) continue;
          // na stejné adrese může být i někdo, kdo e-maily dostává (společná adresa manželů)
          const other = rows.find((a) => a.token && String(a.email ?? "").toLowerCase() === email && !noMail.ids.has(String(a.id)) && !(a.inviteStatus === "sent" && a.invitedAt));
          if (other) out.set(email, String(other.token));
          else out.delete(email);
        }
      }
      return out;
    },
    client,
  );
  if (!tokens.size && !families.size && noMail.names.length) throw new UserError("@GAB:CommInviteOnly", { names: nameList(noMail.names) });
  if (!tokens.size && !families.size) throw new UserError("@GAB:EventAllInvited");
  // řada + její upravené výskyty (samostatné události, řada je vynechá) v jedné příloze
  const [events, holidays] = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const kids = (await api.find("gab.event", { parentId: id }, { take: 1000 })).filter((k) => !k.cancelled);
      return [[...(await withSkips(api, [ev])), ...kids.map(toCalEvent)], await companyHolidays(api)] as const;
    },
    client,
  );
  const when = whenText(ce, ctx.lang);
  const p = { title: ce.title, when, place: ce.location ? `\n${t("@GAB:EventLocation")}: ${ce.location}` : "", description: ce.description ?? "" };
  const fill = (x: string) => x.replace(/\{(\w+)\}/g, (m, k: string) => (p as Record<string, string>)[k] ?? m);
  const mailId = await inTenant(
    ctx,
    async (s) =>
      String(
        (
          await s.sys().api().create("int.mail", {
            subject: fill(t("@GAB:EventInviteSubject")).slice(0, 250),
            body: fill(t("@GAB:EventInviteBody")).replace(/\n{3,}/g, "\n\n").trim(),
            // Komu = adresy z pole Další pozvaní (+ ruční účastníci, kolik se vejde celých); všechny jdou přes `extra`
            mailTo: joinMax([...new Set([...emails.map((e) => e.toLowerCase()), ...manual])].filter((e) => tokens.has(e) || families.has(e)), 500),
            listId: ev.listId ?? null,
            status: "draft",
            reference: ce.title.slice(0, 200),
            sourceObject: "gab.event",
            sourceId: id,
          } as RecordData)
        ).id,
      ),
    client,
  );
  await addFile({ ...ctx, perms: ADMIN }, "int.mail", mailId, { name: lang(ctx) === "en" ? "invitation.ics" : "pozvanka.ics", type: "text/calendar", data: Buffer.from(buildIcs([...events], { holidays })) }, client);
  // přílohy události (soubory) jdou s pozvánkou
  await inTenant(ctx, async (s) => void (await s.sys().api().copyAttachments?.("gab.event", id, "int.mail", mailId)), client);
  // každému jeho odkazy: odpověď Účast / Částečná účast / Neúčast a přidání do kalendáře
  const base = publicUrl();
  const google = googleCalendarLink(ce);
  // výdaje akce: tlačítko na stránku pozvánky s otevřeným zápisem výdaje (bez přihlášení, klíč účastníka v odkazu)
  const expenses = !!ev.expensePortal && ev.expensePortal !== "none";
  const bodyFor = (email: string) => {
    const token = tokens.get(email);
    const family = families.get(email) ?? [];
    // vlastní účast zástupce: jen když na té adrese je účastník, kterého sám nezastupuje
    // (zastoupení sdílejí adresu zmocněnce, takže klíč z ní může patřit některému z nich)
    const mine = new Set(family.map((f) => f.token));
    const ownToken = token && !mine.has(token) ? token : undefined;
    // kontaktní osoba, která sama účastníkem není: stránka pozvánky prvního, za koho odpovídá
    const own = ownToken ?? family[0]?.token;
    if (!own) return undefined;
    const u = `${base}${rsvpPath(ctx.tenantId, own)}`;
    // za koho odpovídá: v e-mailu jen seznam jmen, účast se zaškrtá na stránce pozvánky
    const names = family.map((f) => `• ${f.name}`).join("\n");
    return [
      // logo akce decentně v textu (obrázek ze stránky pozvánky), ne jako příloha
      ...(ev.logo ? [`![${ce.title.replace(/[[\]]/g, "")}](${u}/img/logo?v=${ev.logo})`] : []),
      fill(t("@GAB:EventInviteBody")).replace(/\n{3,}/g, "\n\n").trim(),
      // místo akce je v textu zprávy (šablona `{place}`), tohle k němu přidá navigaci
      ...(ce.location ? [`[${t("@GAB:AttNavigate")}](${navigateLink(ce.location)})`] : []),
      ...(ownToken ? [t("@GAB:AttAsk"), `[${t("@GAB:AttYes")}](${u}?r=yes) [${t("@GAB:AttPartial")}](${u}?r=partial) [${t("@GAB:AttNo")}](${u}?r=no)`] : []),
      ...(names ? [t(ownToken ? "@GAB:AttAskAlsoFor" : "@GAB:AttAskFor"), names, `[${t("@GAB:AttAnswerFor")}](${u})`] : []),
      t("@GAB:AttAddToCalendar"),
      `[${t("@GAB:AttIcs")}](${u}/ics) · [${t("@GAB:AttGoogle")}](${google})`,
      ...(expenses ? [t("@GAB:EventPortalAsk"), `[${t("@GAB:EventPortalOpen")}](${u}?vydaj=1)`] : []),
    ].join("\n\n");
  };
  // komu pozvánka odešla (i při částečném selhání): stav Odesláno, úkol Pošlete pozvánky hotový
  const done = async () =>
    inTenant(
      ctx,
      async (s) => {
        const api = s.sys().api();
        const sent = (await api.find("int.mail", { parentId: mailId, status: "sent" }, { take: 5000 })).map((m) => String(m.mailTo).toLowerCase());
        // zastoupení dostali pozvánku ve zprávě své kontaktní osoby → taky Odesláno
        const byContact = sent.flatMap((e) => (families.get(e) ?? []).map((f) => f.token));
        await markInvited(api, id, sent, byContact, noMail.ids);
        if (sent.length) {
          await api.update("gab.event", id, { invitedAt: new Date().toISOString() });
          await closeWorkItems(api, { sourceKey: `gab.event:${id}:invite` });
        }
      },
      client,
    );
  try {
    const r = await sendMailRecord(ctx, mailId, client, { separately: true, extra: manual, bodyFor, only: new Set([...tokens.keys(), ...families.keys()]) });
    await done();
    return noMail.names.length ? { ...r, message: [r?.message, t("@GAB:CommInviteSkipped", { names: nameList(noMail.names) })].filter(Boolean).join(" ") } : r;
  } catch (e) {
    await done();
    throw e;
  }
}

const lang = (ctx: Ctx) => ctx.lang ?? "cs";

/** Adresy oddělené „; “ jen celé do max znaků (zbytek nese `extra` odeslání). */
function joinMax(list: string[], max: number): string {
  let out = "";
  for (const e of list) {
    const next = out ? `${out}; ${e}` : e;
    if (next.length > max) break;
    out = next;
  }
  return out;
}

/**
 * E-maily účastníků přidaných na akci ručně. Řádku bez e-mailu se doplní adresa ze subjektu
 * (e-mail subjektu, jinak první e-mailový kontakt); kdo adresu nemá, pozvánku nedostane.
 */
async function manualAttendeeEmails(api: DataApi, eventId: string): Promise<string[]> {
  const rows = await api.find("gab.eventAttendee", { eventId }, { take: 5000 });
  // kdo má kontaktní osobu, tomu se adresa ze subjektu nedoplňuje: pozvánka jde přes ni
  // (jinak by se smazaný e-mail účastníka při každém rozeslání vracel)
  const missing = rows.filter((a) => !String(a.email ?? "").trim() && a.subjectId && !a.contactId);
  if (missing.length) {
    const ids = [...new Set(missing.map((a) => String(a.subjectId)))];
    const mail = new Map<string, string>();
    for (const c of await api.find("gab.contact", { subjectId: { in: ids }, kind: "email" }, { take: 5000 })) if (c.value && !mail.has(String(c.subjectId))) mail.set(String(c.subjectId), String(c.value));
    for (const s of await api.find("gab.subject", { id: { in: ids } }, { take: ids.length })) if (s.email) mail.set(String(s.id), String(s.email));
    for (const a of missing) {
      const email = mail.get(String(a.subjectId));
      if (!email) continue;
      await api.update("gab.eventAttendee", String(a.id), { email });
      a.email = email;
    }
  }
  return rows.map((a) => String(a.email ?? "").trim().toLowerCase()).filter(Boolean);
}

/**
 * Koho kdo zastupuje: e-mail kontaktní osoby → účastníci, za které odpovídá (každý se svým klíčem).
 *
 * Dítě bez vlastního e-mailu dostane pozvánku přes rodiče, a rodič má dostat **jednu** zprávu se
 * jmény všech svých dětí, ne zvlášť jednu za každé. Adresa rodiče se účastníkovi do pole E-mail
 * nezapisuje: podle e-mailu se účastníci párují, takže sourozenci se stejnou adresou by splynuli.
 * `noMail` = kontaktní osoby, kterým se e-mail neposílá.
 */
async function attendeeFamilies(api: DataApi, eventId: string, noMail: ReadonlySet<string>): Promise<Map<string, { name: string; token: string }[]>> {
  // jen ti, kdo pozvánku ještě nemají (stav Odesláno = už ji dostali ve zprávě kontaktní osoby)
  const rows = (await api.find("gab.eventAttendee", { eventId }, { take: 5000 })).filter((a) => a.contactId && !noMail.has(String(a.contactId)) && !(a.inviteStatus === "sent" && a.invitedAt));
  const out = new Map<string, { name: string; token: string }[]>();
  if (!rows.length) return out;
  const ids = [...new Set(rows.map((a) => String(a.contactId)))];
  const mail = new Map<string, string>();
  for (const c of await api.find("gab.contact", { subjectId: { in: ids }, kind: "email" }, { take: 5000 })) if (c.value && !mail.has(String(c.subjectId))) mail.set(String(c.subjectId), String(c.value).toLowerCase());
  for (const s of await api.find("gab.subject", { id: { in: ids } }, { take: ids.length })) if (s.email) mail.set(String(s.id), String(s.email).toLowerCase());
  for (const a of rows) {
    const email = mail.get(String(a.contactId));
    if (!email || !a.token) continue;
    const list = out.get(email) ?? [];
    list.push({ name: String(a.name ?? a.email ?? ""), token: String(a.token) });
    out.set(email, list);
  }
  return out;
}

/** Odkaz „přidat do Google kalendáře“ (první výskyt; opakování nese příloha .ics). */
export function googleCalendarLink(e: Pick<CalEvent, "title" | "start" | "end" | "allDay" | "location" | "description">): string {
  const s = new Date(e.start);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  let dates: string;
  if (e.allDay) {
    const from = pragueDay(s).replace(/-/g, "");
    const last = e.end ? new Date(e.end) : s;
    const [y, m, d] = pragueDay(last).split("-").map(Number);
    dates = `${from}/${new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, "")}`;
  } else dates = `${fmt(s)}/${fmt(e.end ? new Date(e.end) : new Date(s.getTime() + 3600_000))}`;
  const q = new URLSearchParams({ action: "TEMPLATE", text: e.title, dates, ...(e.location ? { location: e.location } : {}), ...(e.description ? { details: e.description.slice(0, 1000) } : {}) });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}
