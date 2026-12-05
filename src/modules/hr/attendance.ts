/**
 * Automatická docházka a žádosti: plán ze smlouvy (verze podmínek + svátky), výjimky ze schválených žádostí,
 * zůstatek dovolené a sick days, uzávěrka měsíce. Objekty v `employment.ts`.
 *
 * Plán vzniká jen u pracovního poměru (plný / zkrácený úvazek) a jen pro dny, které ještě žádný záznam nemají —
 * ruční záznamy a žádosti se nepřepisují. Změna podmínek (nová verze) přegeneruje plán od data platnosti v otevřených
 * měsících. Načítání je hromadné (vztahy, verze, existující dny, svátky) — žádný dotaz v cyklu přes dny.
 */
import { UserError, type DataApi, type EventContext, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { companyHolidays } from "@/modules/gab/holidays";
import { addDays, holidaysInYear } from "@/lib/holidays";
import { closeWorkItems, createWorkItem } from "@/modules/wf/work";
import { postingAccount } from "@/modules/gl/setup";

const PLANNED = new Set(["full", "part"]);
/** druhy, které nahradí plán dne (přesčas se přidává k práci) */
const today = () => new Date().toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** ISO den v týdnu 1 (pondělí) … 7 (neděle). */
export function weekday(date: string): number {
  const d = new Date(`${date}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Platná verze podmínek ke dni (verze seřazené podle data). */
export function termsAt(terms: RecordData[], date: string): RecordData | null {
  let out: RecordData | null = null;
  for (const t of terms) if (String(t.validFrom).slice(0, 10) <= date) out = t;
  return out;
}

export function dayHours(t: RecordData): number {
  const days = String(t.workDays ?? "").length;
  return days ? round2(Number(t.weeklyHours ?? 0) / days) : 0;
}

/** Konec směny ze začátku, hodin a přestávky ("08:00" + 8 h + 30 min = "16:30"). */
export function shiftEnd(start: string, hours: number, breakMin: number): string {
  const [h, m] = start.split(":").map(Number);
  const mins = Math.min(23 * 60 + 59, h * 60 + m + Math.round(hours * 60) + breakMin);
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

/** Plán dne podle smlouvy: práce, svátek, nebo nic (volný den, mimo vztah, dohoda). */
export function planDay(
  emp: RecordData,
  terms: RecordData[],
  date: string,
  holidays: Map<string, string>,
): { kind: "work" | "holiday"; hours: number; start: string | null; end: string | null; assetId: string | null } | null {
  if (date < String(emp.startDate).slice(0, 10) || (emp.endDate && date > String(emp.endDate).slice(0, 10))) return null;
  const t = termsAt(terms, date);
  // plán: pracovní poměr vždy, jinak jen s předvyplněním ve verzi podmínek (výpomoc, která chodí denně)
  if (!t || !(PLANNED.has(String(emp.kind)) || t.planned === true)) return null;
  if (!String(t.workDays ?? "").includes(String(weekday(date)))) return null;
  const hours = dayHours(t);
  if (!(hours > 0)) return null;
  const assetId = (t.assetId as string) ?? null;
  // svátek: pracovní poměr ho má jako placený den, spolupráce v něm nepracuje
  if (holidays.has(date)) return PLANNED.has(String(emp.kind)) ? { kind: "holiday", hours, start: null, end: null, assetId: null } : null;
  const start = (t.dayStart as string) || null;
  return { kind: "work", hours, start, end: start ? shiftEnd(start, hours, Number(t.breakMinutes ?? 0)) : null, assetId };
}

/** Svátky země firmy v rozmezí (modul Adresář vypnutý = bez svátků). */
async function holidaysIn(data: DataApi, from: string, to: string): Promise<Map<string, string>> {
  const rules = await companyHolidays(data).catch(() => []);
  const out = new Map<string, string>();
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) for (const [d, n] of holidaysInYear(rules, rules[0]?.country ?? "", y)) if (d >= from && d <= to) out.set(d, n);
  return out;
}

async function closedPeriods(data: DataApi): Promise<Set<string>> {
  return new Set((await data.find("hr.attendancePeriod", { status: "closed" }, { take: 1000 })).map((p) => String(p.period)));
}

async function assertOpen(data: DataApi, date: string, closed?: Set<string>) {
  if ((closed ?? (await closedPeriods(data))).has(date.slice(0, 7))) throw new UserError("@HR:PeriodClosed", { period: date.slice(0, 7) });
}

const endOfNextMonth = (date: string) => {
  const [y, m] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
};

/** Vygeneruje plán docházky vztahů v [from, to] pro dny bez záznamu. Vrací počet nových záznamů. */
export async function generateAttendance(data: DataApi, employments: RecordData[], from: string, to: string): Promise<number> {
  // pracovní poměr vždy, ostatní podle verze podmínek (planDay)
  const planned = employments;
  if (!planned.length || from > to) return 0;
  const ids = planned.map((e) => String(e.id));
  const [terms, existing, holidays, closed] = await Promise.all([
    data.find("hr.employmentTerms", { employmentId: { in: ids } }, { take: 10000, orderBy: { validFrom: "asc" } }),
    data.find("hr.attendance", { employmentId: { in: ids }, date: { gte: from, lte: to } }, { take: 200000 }),
    holidaysIn(data, from, to),
    closedPeriods(data),
  ]);
  const have = new Set(existing.map((a) => `${a.employmentId}|${String(a.date).slice(0, 10)}`));
  let n = 0;
  for (const e of planned) {
    const own = terms.filter((t) => t.employmentId === e.id);
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (have.has(`${e.id}|${d}`) || closed.has(d.slice(0, 7))) continue;
      const p = planDay(e, own, d, holidays);
      if (!p) continue;
      await data.create("hr.attendance", { employmentId: e.id, employeeId: e.employeeId, date: d, kind: p.kind, hours: p.hours, start: p.start, end: p.end, source: "plan", ...(p.assetId ? { assetId: p.assetId } : {}) });
      n++;
    }
  }
  return n;
}

/** Přegenerovat plán vztahu od data (otevřené měsíce): plánované dny pryč, znovu podle aktuálních podmínek. */
export async function regenerate(data: DataApi, emp: RecordData, from: string): Promise<number> {
  const start = from > String(emp.startDate).slice(0, 10) ? from : String(emp.startDate).slice(0, 10);
  const closed = await closedPeriods(data);
  for (const a of await data.find("hr.attendance", { employmentId: emp.id, source: "plan", date: { gte: start } }, { take: 100000 }))
    if (!closed.has(String(a.date).slice(0, 7))) await data.remove("hr.attendance", String(a.id));
  return generateAttendance(data, [emp], start, endOfNextMonth(today() > start ? today() : start));
}

/** Zůstatek dovolené a sick days vztahu v roce (hodiny; výchozí letošek, u budoucího nástupu rok nástupu). */
export async function recalcVacation(data: DataApi, emp: RecordData, year = Math.max(Number(today().slice(0, 4)), Number(String(emp.startDate).slice(0, 4)))): Promise<void> {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const [terms, rows] = await Promise.all([
    data.find("hr.employmentTerms", { employmentId: emp.id }, { take: 100, orderBy: { validFrom: "asc" } }),
    data.find("hr.attendance", { employmentId: emp.id, date: { gte: from, lte: to }, kind: { in: ["vacation", "sickDay"] } }, { take: 10000 }),
  ]);
  // nárok: týdny × týdenní doba, poměrně podle dnů trvání vztahu v roce (dohody bez nároku)
  let entitled = 0;
  if (PLANNED.has(String(emp.kind))) {
    const s = String(emp.startDate).slice(0, 10) > from ? String(emp.startDate).slice(0, 10) : from;
    const e = emp.endDate && String(emp.endDate).slice(0, 10) < to ? String(emp.endDate).slice(0, 10) : to;
    const yearDays = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
    for (let d = s; d <= e; d = addDays(d, 1)) {
      const t = termsAt(terms, d);
      if (t) entitled += (Number(t.vacationWeeks ?? 0) * Number(t.weeklyHours ?? 0)) / yearDays;
    }
    entitled = Math.round(entitled);
  }
  const used = round2(rows.filter((r) => r.kind === "vacation").reduce((s, r) => s + Number(r.hours ?? 0), 0));
  const sick = new Set(rows.filter((r) => r.kind === "sickDay").map((r) => String(r.date).slice(0, 10))).size;
  const carried = Number(emp.vacationCarried ?? 0);
  await data.update("hr.employment", String(emp.id), { vacationYear: year, vacationEntitled: entitled, vacationUsed: used, vacationLeft: round2(entitled + carried - used), sickDaysUsed: sick });
}

/** Dny žádosti (od–do včetně). */
function daysOf(r: RecordData): string[] {
  const out: string[] = [];
  const to = String(r.dateTo ?? r.dateFrom).slice(0, 10);
  for (let d = String(r.dateFrom).slice(0, 10); d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Schválená žádost → docházka: výjimka nahradí plán dne (část dne: zbytek zůstane prací), přesčas se přidá. */
async function applyRequest(data: DataApi, r: RecordData, emp: RecordData): Promise<number> {
  const days = daysOf(r);
  const [terms, holidays, closed, plans] = await Promise.all([
    data.find("hr.employmentTerms", { employmentId: emp.id }, { take: 100, orderBy: { validFrom: "asc" } }),
    holidaysIn(data, days[0], days[days.length - 1]),
    closedPeriods(data),
    data.find("hr.attendance", { employmentId: emp.id, source: "plan", date: { gte: days[0], lte: days[days.length - 1] } }, { take: 1000 }),
  ]);
  const want = r.hours !== null && r.hours !== undefined && r.hours !== "" ? Number(r.hours) : null;
  let total = 0;
  for (const d of days) {
    await assertOpen(data, d, closed);
    const plan = planDay(emp, terms, d, holidays);
    const base = { employmentId: emp.id, employeeId: emp.employeeId, date: d, source: "request", requestId: r.id, note: (r.note as string) ?? null };
    if (r.kind === "overtime") {
      if (want) await data.create("hr.attendance", { ...base, kind: "overtime", hours: want });
      total += want ?? 0;
      continue;
    }
    // dohody bez plánu: žádost = zadaná doba (hodiny), jinak nic
    if (!plan || plan.kind === "holiday") {
      if (!PLANNED.has(String(emp.kind)) && want) {
        await data.create("hr.attendance", { ...base, kind: r.kind, hours: want });
        total += want;
      }
      continue;
    }
    for (const p of plans.filter((x) => String(x.date).slice(0, 10) === d)) await data.remove("hr.attendance", String(p.id));
    const hours = want && want < plan.hours ? want : plan.hours;
    await data.create("hr.attendance", { ...base, kind: r.kind, hours });
    if (hours < plan.hours) await data.create("hr.attendance", { ...base, kind: "work", hours: round2(plan.hours - hours), note: null });
    total += hours;
  }
  return round2(total);
}

/** Storno: záznamy žádosti pryč, dny znovu podle plánu. */
async function revertRequest(data: DataApi, r: RecordData, emp: RecordData) {
  const closed = await closedPeriods(data);
  const rows = await data.find("hr.attendance", { requestId: r.id }, { take: 1000 });
  for (const a of rows) {
    await assertOpen(data, String(a.date).slice(0, 10), closed);
    await data.remove("hr.attendance", String(a.id));
  }
  const days = daysOf(r);
  await generateAttendance(data, [emp], days[0], days[days.length - 1]);
}

async function hrParams(data: DataApi): Promise<RecordData> {
  const [p] = await data.find("hr.parameters", {}, { take: 1 });
  return p ?? (await data.create("hr.parameters", { code: "HR" }));
}

/** Platný vztah zaměstnance ke dni (pracovní poměr má přednost před dohodou). */
async function employmentAt(data: DataApi, employeeId: unknown, date: string): Promise<RecordData | null> {
  const list = (await data.find("hr.employment", { employeeId }, { take: 50 })).filter((e) => String(e.startDate).slice(0, 10) <= date && (!e.endDate || String(e.endDate).slice(0, 10) >= date));
  return list.sort((a, b) => Number(PLANNED.has(String(b.kind))) - Number(PLANNED.has(String(a.kind))))[0] ?? null;
}

async function decide(ctx: EventContext, r: RecordData, status: "approved" | "rejected") {
  if (r.status !== "submitted") throw new UserError("@SYS:Locked");
  const patch: RecordData = { status, decidedBy: ctx.userId };
  const emp = r.employmentId ? await ctx.data.get("hr.employment", String(r.employmentId)) : null;
  if (status === "approved" && emp) patch.totalHours = await applyRequest(ctx.data, r, emp);
  await ctx.data.update("hr.request", String(r.id), patch);
  await closeWorkItems(ctx.data, { sourceKey: `hr.request:${r.id}` }, status === "approved" ? "done" : "cancelled", ctx.t(status === "approved" ? "@HR:RqApproved" : "@HR:RqRejected"), ctx.userId);
  if (emp && (r.kind === "vacation" || r.kind === "sickDay")) await recalcVacation(ctx.data, emp);
}

export const attendanceHandlers: Record<string, ObjectHandlers> = {
  "hr.employment": {
    beforeSave(_ctx, d): ValidationErrors | void {
      if (d.endDate && d.startDate && String(d.endDate) < String(d.startDate)) return { endDate: "@SYS:InvalidValue" };
    },
    async afterSave(ctx, e, isNew) {
      if (!isNew) return;
      // výchozí verze podmínek od nástupu (plný úvazek 40 h, zkrácený 20 h); dohody plán nemají
      if (PLANNED.has(String(e.kind)) && !(await ctx.data.find("hr.employmentTerms", { employmentId: e.id }, { take: 1 })).length)
        await ctx.data.create("hr.employmentTerms", { employmentId: e.id, validFrom: e.startDate, weeklyHours: e.kind === "part" ? 20 : 40, workDays: "12345", dayStart: "08:00", breakMinutes: 30, vacationWeeks: 4 });
      // spolupráce: verze bez dovolené, sazba za den; předvyplnění a sazbu doplní uživatel
      if (e.kind === "contractor" && !(await ctx.data.find("hr.employmentTerms", { employmentId: e.id }, { take: 1 })).length)
        await ctx.data.create("hr.employmentTerms", { employmentId: e.id, validFrom: e.startDate, weeklyHours: 40, workDays: "12345", dayStart: "07:00", breakMinutes: 30, vacationWeeks: 0, rateUnit: "day" });
      await recalcVacation(ctx.data, (await ctx.data.get("hr.employment", String(e.id)))!);
    },
    actions: {
      async generate(ctx, e) {
        const n = await regenerate(ctx.data, e, today().slice(0, 8) + "01");
        return { message: ctx.t("@HR:Generated", { n: String(n) }) };
      },
      async recalcVacation(ctx, e) {
        await recalcVacation(ctx.data, e);
      },
    },
  },
  "hr.employmentTerms": {
    beforeSave(_ctx, d): ValidationErrors | void {
      if (!(Number(d.weeklyHours) > 0 && Number(d.weeklyHours) <= 60)) return { weeklyHours: "@SYS:InvalidValue" };
      d.workDays = [...new Set(String(d.workDays ?? "").split(""))].sort().join("");
    },
    async afterSave(ctx, t) {
      const emp = await ctx.data.get("hr.employment", String(t.employmentId));
      if (!emp) return;
      // nová / změněná verze: plán od platnosti (u nástupu do minulosti jen aktuální a příští měsíc)
      const from = String(t.validFrom).slice(0, 10);
      const monthStart = today().slice(0, 8) + "01";
      await regenerate(ctx.data, emp, from > monthStart ? from : monthStart);
      await recalcVacation(ctx.data, emp);
    },
  },
  "hr.attendance": {
    async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
      await assertOpen(ctx.data, String(d.date).slice(0, 10));
      if (!(Number(d.hours) >= 0 && Number(d.hours) <= 24)) return { hours: "@SYS:InvalidValue" };
      const emp = await ctx.data.get("hr.employment", String(d.employmentId));
      if (emp) d.employeeId = emp.employeeId;
      if (isNew && !d.source) d.source = "manual";
    },
    async beforeDelete(ctx, a) {
      await assertOpen(ctx.data, String(a.date).slice(0, 10));
      // řádek výkazu ze dne jde s ním (vyfakturovaný zůstane); vazbu napřed zrušit, ať řádek nemaže tento den znovu
      for (const l of await ctx.data.find("hr.timesheetLine", { attendanceId: String(a.id) }, { take: 20 })) {
        await ctx.data.update("hr.timesheetLine", String(l.id), { attendanceId: null });
        if (l.status !== "invoiced") await ctx.data.remove("hr.timesheetLine", String(l.id));
      }
    },
  },
  /**
   * Výkaz spolupracovníka zapsaný v agendě Výkazy → den do docházky (kalendář se doplní zpětně podle výkazu);
   * změna hodin / popisu / místa se do dne propíše, smazaný řádek smaže svůj den.
   */
  "hr.timesheetLine": {
    async afterSave(ctx, l) {
      if (!l.employeeId || !(Number(l.hours ?? 0) > 0)) return;
      const v = { hours: l.hours, note: l.description ?? null, assetId: l.assetId ?? null };
      if (l.attendanceId) {
        const a = await ctx.data.get("hr.attendance", String(l.attendanceId));
        const date = String(l.date).slice(0, 10);
        if (a && (Number(a.hours) !== Number(v.hours) || (a.note ?? null) !== v.note || (a.assetId ?? null) !== v.assetId || String(a.date).slice(0, 10) !== date))
          await ctx.data.update("hr.attendance", String(a.id), { ...v, date });
        return;
      }
      const date = String(l.date).slice(0, 10);
      const emp = await workEmploymentAt(ctx.data, String(l.employeeId), date);
      if (emp?.kind !== "contractor") return;
      await assertOpen(ctx.data, date);
      // předvyplněný den nahradí skutečnost z výkazu
      for (const p of await ctx.data.find("hr.attendance", { employmentId: emp.id, date, kind: { in: ["work", "unpaid"] }, source: "plan" }, { take: 5 })) await ctx.data.remove("hr.attendance", String(p.id));
      const a = await ctx.data.create("hr.attendance", { employmentId: emp.id, employeeId: l.employeeId, date, kind: "work", source: "manual", ...v });
      await ctx.data.update("hr.timesheetLine", String(l.id), { attendanceId: a.id });
    },
    async afterDelete(ctx, l) {
      if (l.attendanceId && (await ctx.data.get("hr.attendance", String(l.attendanceId)))) await ctx.data.remove("hr.attendance", String(l.attendanceId));
    },
  },
  "hr.request": {
    async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
      if (!d.dateTo) d.dateTo = d.dateFrom;
      if (String(d.dateTo) < String(d.dateFrom)) return { dateTo: "@SYS:InvalidValue" };
      if (d.kind === "work" || d.kind === "holiday") return { kind: "@SYS:InvalidValue" };
      if (d.kind === "overtime" && !(Number(d.hours) > 0)) return { hours: "@SYS:Required" };
      if (!isNew) return;
      const from = String(d.dateFrom).slice(0, 10);
      const emp = d.employmentId ? await ctx.data.get("hr.employment", String(d.employmentId)) : await employmentAt(ctx.data, d.employeeId, from);
      if (!emp) return { dateFrom: "@HR:NoEmployment" };
      d.employmentId = emp.id;
      await assertOpen(ctx.data, from);
      const days = daysOf(d).length;
      // překryv s jinou platnou žádostí (přesčas se nepočítá)
      if (d.kind !== "overtime") {
        const other = (await ctx.data.find("hr.request", { employeeId: d.employeeId, status: { in: ["submitted", "approved"] }, dateFrom: { lte: String(d.dateTo) } }, { take: 200 })).filter(
          (o) => o.kind !== "overtime" && String(o.dateTo ?? o.dateFrom).slice(0, 10) >= from,
        );
        if (other.length) return { dateFrom: "@HR:RequestOverlap" };
      }
      const p = await hrParams(ctx.data);
      if (d.kind === "sickDay") {
        const limit = Number(p.sickDays ?? 0);
        if (!limit) return { kind: "@HR:SickDayOff" };
        if (Number(emp.sickDaysUsed ?? 0) + days > limit) return { dateFrom: "@HR:SickDayLimit" };
      }
      if (d.kind === "vacation" && emp.vacationLeft !== null && emp.vacationLeft !== undefined) {
        const need = d.hours ? Number(d.hours) * days : null;
        if (need !== null ? need > Number(emp.vacationLeft) : days * 8 > Number(emp.vacationLeft) + 8) ctx.data.warn?.("@HR:VacationShort", { left: String(emp.vacationLeft) });
      }
      d.approver = (emp.manager as string) || (p.approver as string) || null;
    },
    async afterSave(ctx, r, isNew) {
      if (!isNew || r.status !== "submitted") return;
      const p = await hrParams(ctx.data);
      if (r.kind === "sickDay" && p.sickDayAuto) return decide(ctx, r, "approved");
      const emp = await ctx.data.get("hr.employee", String(r.employeeId));
      const kind = ctx.t(`@HR:Ak${String(r.kind)[0].toUpperCase()}${String(r.kind).slice(1)}`);
      await createWorkItem(ctx.data, {
        title: ctx.t("@HR:RequestTask", { kind, name: String(emp?.name ?? ""), from: String(r.dateFrom).slice(0, 10), to: String(r.dateTo ?? r.dateFrom).slice(0, 10) }),
        kind: "approval",
        assignedTo: (r.approver as string) ?? null,
        description: (r.note as string) ?? null,
        ref: { object: "hr.request", id: String(r.id), title: String(r.requestNum) },
        sourceKey: `hr.request:${r.id}`,
      });
    },
    actions: {
      approve: (ctx, r) => decide(ctx, r, "approved"),
      reject: (ctx, r) => decide(ctx, r, "rejected"),
      /** storno: podaná kdykoli, schválená jen před čerpáním */
      async cancel(ctx, r) {
        const emp = r.employmentId ? await ctx.data.get("hr.employment", String(r.employmentId)) : null;
        if (r.status === "approved") {
          if (String(r.dateFrom).slice(0, 10) <= today()) throw new UserError("@HR:CancelPast");
          if (emp) await revertRequest(ctx.data, r, emp);
        }
        await ctx.data.update("hr.request", String(r.id), { status: "cancelled", decidedBy: ctx.userId });
        await closeWorkItems(ctx.data, { sourceKey: `hr.request:${r.id}` }, "cancelled", ctx.t("@HR:RqCancelled"), ctx.userId);
        if (emp) await recalcVacation(ctx.data, emp);
      },
    },
  },
  "hr.attendancePeriod": {
    actions: {
      /** uzávěrka: žádné nevyřízené žádosti v měsíci, plán doplněný až do konce měsíce */
      async close(ctx, p) {
        const period = String(p.period);
        const from = `${period}-01`;
        const to = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
        const pending = (await ctx.data.find("hr.request", { status: "submitted", dateFrom: { lte: to } }, { take: 1000 })).filter((r) => String(r.dateTo ?? r.dateFrom).slice(0, 10) >= from);
        if (pending.length) {
          await ctx.data.update("hr.attendancePeriod", String(p.id), { pending: pending.length });
          throw new UserError("@HR:PendingInPeriod", { n: String(pending.length) });
        }
        const emps = (await ctx.data.find("hr.employment", { startDate: { lte: to } }, { take: 10000 })).filter((e) => !e.endDate || String(e.endDate).slice(0, 10) >= from);
        await generateAttendance(ctx.data, emps, from, to);
        await ctx.data.update("hr.attendancePeriod", String(p.id), { status: "closed", closedBy: ctx.userId, closedAt: new Date().toISOString(), pending: 0 });
      },
      settle: (ctx, p) => settleContractors(ctx, p),
      async reopen(ctx, p) {
        await ctx.data.update("hr.attendancePeriod", String(p.id), { status: "open", closedBy: null, closedAt: null });
      },
    },
  },
};

/**
 * Vyúčtování spolupráce za uzavřený měsíc z pracovních výkazů: denní sazba × dny s výkazem, hodinová × hodiny výkazu
 * (sazba platné verze podmínek) → koncept přijatého dokladu na dodavatele pracovníka, řádek za kartu majetku a sazbu.
 * Den docházky bez výkazu se nezaplatí (upozornění). Opakování koncept přepíše (číslo dokladu VYK-<měsíc>-<osobní
 * číslo>), zaúčtovaný doklad nechá.
 */
async function settleContractors(ctx: EventContext, p: RecordData) {
  const data = ctx.data;
  const period = String(p.period);
  const from = `${period}-01`;
  const to = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const emps = (await data.find("hr.employment", { kind: "contractor", startDate: { lte: to } }, { take: 10000 })).filter((e) => !e.endDate || String(e.endDate).slice(0, 10) >= from);
  const ids = emps.map((e) => String(e.id));
  if (!ids.length) return { message: ctx.t("@HR:SettleDone", { n: "0" }) };
  const empIds = [...new Set(emps.map((e) => String(e.employeeId)))];
  const [terms, rows, manual, employees, assets, p0] = await Promise.all([
    data.find("hr.employmentTerms", { employmentId: { in: ids } }, { take: 10000, orderBy: { validFrom: "asc" } }),
    data.find("hr.timesheetLine", { employeeId: { in: empIds }, date: { gte: from, lte: to } }, { take: 100000 }),
    data.find("hr.attendance", { employmentId: { in: ids }, date: { gte: from, lte: to }, kind: "work", source: "manual" }, { take: 100000 }),
    data.find("hr.employee", { id: { in: empIds } }, { take: 10000 }),
    ctx.modules?.has("fa") === false ? Promise.resolve([] as RecordData[]) : data.find("fa.asset", {}, { take: 10000 }).catch(() => [] as RecordData[]),
    data.find("tax.taxCode", { code: "P0" }, { take: 1 }),
  ]);
  const empOf = new Map(employees.map((x) => [String(x.id), x]));
  const assetName = new Map(assets.map((a) => [String(a.id), String(a.name)]));
  const cost = await postingAccount(data, "518");
  const warnings: string[] = [];
  let n = 0;
  for (const e of emps) {
    const own = terms.filter((t) => t.employmentId === e.id);
    // řádky: karta × sazba × jednotka
    const groups = new Map<string, { assetId: string | null; accountId: string | null; rate: number; unit: string; qty: number }>();
    const inRange = (d: string) => d >= String(e.startDate).slice(0, 10) && (!e.endDate || d <= String(e.endDate).slice(0, 10));
    const mine = rows.filter((x) => x.employeeId === e.employeeId && Number(x.hours ?? 0) > 0 && inRange(String(x.date).slice(0, 10)));
    // denní sazba: den s výkazem = 1 den, kratší než pracovní den poměrně (víc řádků dne se sečte, nejvýš 1 den)
    const dayTotal = new Map<string, number>();
    for (const r of mine) dayTotal.set(String(r.date).slice(0, 10), (dayTotal.get(String(r.date).slice(0, 10)) ?? 0) + Number(r.hours));
    const missing = manual.filter((a) => a.employmentId === e.id && Number(a.hours ?? 0) > 0 && !dayTotal.has(String(a.date).slice(0, 10))).length;
    if (missing) warnings.push(ctx.t("@HR:SettleNoLines", { name: String(empOf.get(String(e.employeeId))?.name ?? ""), n: String(missing) }));
    for (const r of mine) {
      const date = String(r.date).slice(0, 10);
      const t = termsAt(own, date);
      if (!t || !(Number(t.payRate) > 0)) continue;
      const unit = String(t.rateUnit ?? "day");
      const total = dayTotal.get(date)!;
      const qty = unit === "hour" ? Number(r.hours) : Number(r.hours) / Math.max(dayHours(t) || total, total);
      const assetId = (r.assetId as string) ?? (t.assetId as string) ?? null;
      const accountId = (t.accountId as string) ?? cost;
      const k = `${assetId}|${t.payRate}|${unit}|${accountId}`;
      const g = groups.get(k) ?? { assetId, accountId, rate: Number(t.payRate), unit, qty: 0 };
      g.qty += qty;
      groups.set(k, g);
    }
    if (!groups.size) continue;
    const emp = empOf.get(String(e.employeeId));
    if (!emp?.vendorId) {
      warnings.push(ctx.t("@HR:SettleNoVendor", { name: String(emp?.name ?? emp?.personalNum ?? "") }));
      continue;
    }
    const externalNum = `VYK-${period}-${emp.personalNum}`;
    const [inv0] = await data.find("ap.invoice", { vendorId: emp.vendorId, externalNum }, { take: 1 });
    if (inv0 && inv0.status !== "draft") {
      warnings.push(ctx.t("@HR:SettlePosted", { num: externalNum }));
      continue;
    }
    const inv =
      inv0 ??
      (await data.create("ap.invoice", { vendorId: emp.vendorId, externalNum, docType: "invoice", invoiceDate: to, taxDate: to, dueDate: to, description: ctx.t("@HR:SettleTitle", { period }) }));
    for (const l of await data.find("ap.invoiceLine", { invoiceId: inv.id }, { take: 1000 })) await data.remove("ap.invoiceLine", String(l.id));
    for (const g of groups.values()) {
      const qty = Math.round(g.qty * 100) / 100;
      await data.create("ap.invoiceLine", {
        invoiceId: inv.id,
        description: ctx.t("@HR:SettleLine", { period, asset: g.assetId && assetName.has(g.assetId) ? ` · ${assetName.get(g.assetId)}` : "", qty: String(qty), unit: ctx.t(g.unit === "hour" ? "@HR:UnitHours" : "@HR:UnitDays"), rate: String(g.rate) }),
        qty: String(qty),
        unitPrice: String(g.rate),
        ...(g.accountId ? { expenseAccountId: g.accountId } : {}),
        ...(p0[0] ? { taxCodeId: p0[0].id } : {}),
        ...(g.assetId ? { faAssetId: g.assetId, faUse: "acquisition" } : {}),
      });
    }
    n++;
  }
  await data.update("hr.attendancePeriod", String(p.id), { settledAt: new Date().toISOString() });
  return { message: [ctx.t("@HR:SettleDone", { n: String(n) }), ...warnings].join(" ") };
}

/** Den práce pracovníka (Portál): co nabídnout a co už je zapsané v měsíci. */
export interface WorkDayInfo {
  /** hodiny dne podle platné verze podmínek (předvyplnění) */
  dayHours: number;
  rateUnit: "day" | "hour" | null;
  /** obvyklý příchod a přestávka z podmínek */
  dayStart: string | null;
  breakMinutes: number;
  /** karty majetku z podmínek (kde se pracuje) */
  assetIds: string[];
  /** práce v měsíci */
  days: { date: string; hours: number; assetId: string | null; note: string | null }[];
  /** všechny záznamy měsíce (kalendář): práce, svátky, nepřítomnost; `planned` = předvyplněno, nepotvrzeno */
  calendar: { date: string; kind: string; hours: number; start: string | null; end: string | null; assetId: string | null; note: string | null; planned: boolean }[];
}

/** Platný vztah ke dni: spolupráce / pracovní poměr, jinak první platný. */
async function workEmploymentAt(data: DataApi, employeeId: string, date: string): Promise<RecordData | null> {
  const emps = (await data.find("hr.employment", { employeeId, startDate: { lte: date } }, { take: 20 })).filter((e) => !e.endDate || String(e.endDate).slice(0, 10) >= date);
  return emps.find((e) => e.kind === "contractor") ?? emps[0] ?? null;
}

/** Přehled práce zaměstnance za měsíc (RRRR-MM) — null = nemá platný vztah. */
export async function workDayInfo(data: DataApi, employeeId: string, month: string): Promise<WorkDayInfo | null> {
  const from = `${month}-01`;
  const to = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const emp = (await workEmploymentAt(data, employeeId, today < to ? today : to)) ?? (await workEmploymentAt(data, employeeId, today));
  if (!emp) return null;
  const [terms, rows] = await Promise.all([
    data.find("hr.employmentTerms", { employmentId: emp.id }, { take: 100, orderBy: { validFrom: "asc" } }),
    data.find("hr.attendance", { employmentId: emp.id, date: { gte: from, lte: to } }, { take: 300, orderBy: { date: "asc" } }),
  ]);
  const t = termsAt(terms, today) ?? terms[terms.length - 1] ?? null;
  const day = (r: RecordData) => String(r.date).slice(0, 10);
  return {
    dayHours: t ? dayHours(t) : 8,
    rateUnit: t && Number(t.payRate) > 0 ? (t.rateUnit === "hour" ? "hour" : "day") : null,
    dayStart: (t?.dayStart as string) || null,
    breakMinutes: Number(t?.breakMinutes ?? 0),
    assetIds: [...new Set(terms.map((x) => x.assetId).filter(Boolean).map(String))],
    days: rows.filter((r) => r.kind === "work" || r.kind === "overtime").map((r) => ({ date: day(r), hours: Number(r.hours ?? 0), assetId: (r.assetId as string) ?? null, note: (r.note as string) ?? null })),
    calendar: rows.map((r) => ({
      date: day(r),
      kind: String(r.kind),
      hours: Number(r.hours ?? 0),
      start: (r.start as string) || null,
      end: (r.end as string) || null,
      assetId: (r.assetId as string) ?? null,
      note: (r.note as string) ?? null,
      planned: r.source === "plan",
    })),
  };
}

const minutesOf = (hm: string | null | undefined) => (hm && /^\d{2}:\d{2}$/.test(hm) ? Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5)) : null);

/** Hodiny z příchodu a odchodu (bez přestávky z podmínek; odchod po půlnoci neumíme). */
export function hoursBetween(start: string, end: string, breakMin = 0): number | null {
  const a = minutesOf(start);
  const b = minutesOf(end);
  if (a === null || b === null || b <= a) return null;
  const m = b - a - (b - a > 360 ? breakMin : 0);
  return round2(Math.max(m, 0) / 60);
}

/**
 * Zápis dne práce pracovníkem (Portál): nahradí práci i nepřítomnost zapsanou v ten den (i předvyplněnou).
 * 0 hodin = ten den nepracoval (zůstane den „volno“ s 0 h, aby ho plán znovu nepředvyplnil).
 * Uzavřený měsíc nejde. Vrací záznam práce (null u 0 h).
 */
export async function recordWorkDay(
  data: DataApi,
  employeeId: string,
  w: { date: string; hours: number; assetId: string | null; note: string | null; start?: string | null; end?: string | null },
): Promise<RecordData | null> {
  await assertOpen(data, w.date);
  const emp = await workEmploymentAt(data, employeeId, w.date);
  if (!emp) throw new UserError("@HR:NoEmployment");
  if (!(w.hours >= 0 && w.hours <= 24)) throw new UserError("@SYS:InvalidValue");
  // spolupráce se platí z výkazu: den práce bez popisu nejde
  const contractor = emp.kind === "contractor";
  if (contractor && w.hours > 0 && !w.note?.trim()) throw new UserError("@HR:WorkNoteRequired");
  const same = await data.find("hr.attendance", { employmentId: emp.id, date: w.date, kind: { in: ["work", "unpaid"] } }, { take: 20 });
  const work = same.filter((r) => r.kind === "work");
  for (const r of [...same.filter((r) => r.kind === "unpaid"), ...work.slice(w.hours > 0 ? 1 : 0)]) await data.remove("hr.attendance", String(r.id));
  if (!(w.hours > 0)) {
    await data.create("hr.attendance", { employmentId: emp.id, employeeId, date: w.date, kind: "unpaid", hours: 0, source: "manual", note: w.note });
    return null;
  }
  const values = { hours: w.hours, assetId: w.assetId, note: w.note, source: "manual", start: w.start ?? null, end: w.end ?? null };
  const rec = work[0] ? await data.update("hr.attendance", String(work[0].id), values) : await data.create("hr.attendance", { employmentId: emp.id, employeeId, date: w.date, kind: "work", ...values });
  if (contractor) await workLine(data, rec);
  return rec;
}

/** Řádek výkazu ke dni práce spolupracovníka (vlastní práce, nefakturovatelná, dokud ji někdo nepřiřadí ke kontraktu). */
async function workLine(data: DataApi, a: RecordData): Promise<void> {
  const [line] = await data.find("hr.timesheetLine", { attendanceId: String(a.id) }, { take: 1 });
  const v = { date: a.date, employeeId: a.employeeId, hours: a.hours, description: a.note, assetId: a.assetId ?? null };
  if (!line) await data.create("hr.timesheetLine", { ...v, attendanceId: a.id });
  else if (line.status !== "invoiced") await data.update("hr.timesheetLine", String(line.id), v);
}

/**
 * Nepřítomnost spolupracovníka (Portál, bez schvalování — spolupráce nemá dovolenou): v dnech od–do
 * (nejvýš 62) práce pryč a místo ní „volno“ s 0 h. Dny bez plánu i bez práce se přeskočí. Vrací počet dnů.
 */
export async function recordAbsence(data: DataApi, employeeId: string, a: { from: string; to: string; note: string | null }): Promise<number> {
  const to = a.to && a.to >= a.from ? a.to : a.from;
  const emp = await workEmploymentAt(data, employeeId, a.from);
  if (!emp) throw new UserError("@HR:NoEmployment");
  const [terms, holidays, closed, rows] = await Promise.all([
    data.find("hr.employmentTerms", { employmentId: emp.id }, { take: 100, orderBy: { validFrom: "asc" } }),
    holidaysIn(data, a.from, to),
    closedPeriods(data),
    data.find("hr.attendance", { employmentId: emp.id, date: { gte: a.from, lte: to }, kind: { in: ["work", "unpaid"] } }, { take: 1000 }),
  ]);
  let n = 0;
  for (let d = a.from, i = 0; d <= to && i < 62; d = addDays(d, 1), i++) {
    const own = rows.filter((r) => String(r.date).slice(0, 10) === d);
    const plan = planDay(emp, terms, d, holidays);
    if (!own.some((r) => r.kind === "work") && plan?.kind !== "work") continue;
    await assertOpen(data, d, closed);
    for (const r of own) await data.remove("hr.attendance", String(r.id));
    await data.create("hr.attendance", { employmentId: emp.id, employeeId, date: d, kind: "unpaid", hours: 0, source: "manual", note: a.note });
    n++;
  }
  return n;
}

/** Úloha: plán docházky na aktuální a příští měsíc pro platné vztahy (dny bez záznamu). */
export async function attendanceJob(ctx: EventContext): Promise<string> {
  const from = today().slice(0, 8) + "01";
  const to = endOfNextMonth(from);
  const emps = (await ctx.data.find("hr.employment", { startDate: { lte: to } }, { take: 10000 })).filter((e) => !e.endDate || String(e.endDate).slice(0, 10) >= from);
  const n = await generateAttendance(ctx.data, emps, from, to);
  return ctx.t("@HR:Generated", { n: String(n) });
}
