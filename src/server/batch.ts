/**
 * Dávkové úlohy (obdoba AX batch): úlohy definují moduly (`ModuleDef.jobs`),
 * firma má záznamy `sys.batchJob` s opakováním; každý běh do `sys.batchRun`.
 *
 * Plánovač (`startScheduler`, z `src/instrumentation.ts`) jednou za minutu
 * projde tenanty a spustí úlohy, jejichž čas nastal. Úloha běží v transakci
 * jako systémová operace firmy; chyba se zapíše do historie a úloha běží dál
 * podle plánu. Zmeškané běhy se nedohánějí — další termín je vždy v budoucnu.
 * Denní a delší úloha se po chybě zkusí znovu (`RETRY_MINUTES`), upozornění přijde až po posledním pokusu.
 */
import { notify } from "@/modules/sys/notify";
import type { EventContext, JobDef, RecordData } from "@/core/module";
import { moduleOf } from "@/core/object";
import { ADMIN } from "@/core/security";
import { modules } from "@/registry";
import { inTenant, type Ctx } from "./data";
import { prisma, withTenant } from "./db";
import { companyExtensions, companyModules } from "./modules";
import type { PrismaClient } from "@/generated/prisma/client";

export const jobDefs = (): Map<string, JobDef> => new Map(modules.flatMap((m) => (m.jobs ?? []).map((j) => [j.id, j] as const)));

const TZ = "Europe/Prague";

/** Posun pražského času o UTC (minuty) v daném okamžiku. */
function pragueOffset(d: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return Math.round((local - Math.floor(d.getTime() / 60000) * 60000) / 60000);
}

/** Nejbližší okamžik „HH:MM pražského času“ po `now`. */
export function nextPragueTime(at: string, now = new Date()): Date {
  const [h, m] = at.split(":").map(Number);
  for (let add = 0; add < 3; add++) {
    const day = new Date(now.getTime() + add * 86400000);
    const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(day); // YYYY-MM-DD
    const guess = new Date(`${ymd}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
    const t = new Date(guess.getTime() - pragueOffset(guess) * 60000);
    if (t > now) return t;
  }
  return new Date(now.getTime() + 86400000);
}

/**
 * Další termín po `from` podle opakování; dny, týdny a měsíce drží pražský
 * čas (letní/zimní čas). Vrací null u jednorázové úlohy.
 */
export function nextRun(from: Date, recurrence: string, every: number, now = new Date()): Date | null {
  const n = Math.max(1, Math.floor(every || 1));
  if (recurrence === "once") return null;
  let t = new Date(from);
  for (let i = 0; i < 100000 && t <= now; i++) {
    if (recurrence === "minutes") t = new Date(t.getTime() + n * 60000);
    else if (recurrence === "hours") t = new Date(t.getTime() + n * 3600000);
    else {
      // kalendářně v pražském čase
      const off = pragueOffset(t);
      const local = new Date(t.getTime() + off * 60000);
      if (recurrence === "days") local.setUTCDate(local.getUTCDate() + n);
      else if (recurrence === "weeks") local.setUTCDate(local.getUTCDate() + 7 * n);
      else local.setUTCMonth(local.getUTCMonth() + n);
      const guess = new Date(local.getTime() - off * 60000);
      t = new Date(guess.getTime() - (pragueOffset(guess) - off) * 60000);
    }
  }
  return t;
}

/**
 * Spustí úlohu v rámci dané operace (akce „Spustit nyní“ i plánovač).
 * Chybu nezahodí: zapíše ji do historie a úlohy, další termín zůstane.
 */
export async function executeJob(ctx: EventContext, job: RecordData, now = new Date()): Promise<RecordData> {
  const def = jobDefs().get(String(job.jobClass));
  const started = Date.now();
  let status = "ok";
  let message = "";
  try {
    if (!def) throw new Error(ctx.t("@SYS:BatchUnknownClass"));
    message = (await def.run(ctx)) ?? ctx.t("@SYS:BatchDone");
  } catch (e) {
    status = "error";
    message = errorText(ctx, e);
  }
  return recordRun(ctx, job, started, status, message, now);
}

/** text chyby dávky; u chyby polí i která pole (jinak jen „Opravte zvýrazněná pole“ bez vodítka) */
export const errorText = (ctx: Pick<EventContext, "t">, e: unknown) => {
  const ref = (e as { label?: string }).label;
  if (!ref) return e instanceof Error ? e.message : String(e);
  const fields = Object.entries((e as { fields?: Record<string, string> }).fields ?? {});
  const text = ctx.t(ref, (e as { params?: Record<string, string> }).params);
  return fields.length ? `${text} ${fields.map(([k, v]) => `${k}: ${ctx.t(v)}`).join("; ")}` : text;
};

/** Náhradní pokusy po chybě denní a delší úlohy: krátký výpadek cizí služby (ČNB, registr DPH) nesmí stát celý den. */
export const RETRY_MINUTES = [15, 60, 180];

/** Zápis běhu do historie a další termín úlohy. */
export async function recordRun(ctx: EventContext, job: RecordData, started: number, status: string, message: string, now = new Date()): Promise<RecordData> {
  const failed = status === "error";
  const planned = !!job.nextRunAt && job.recurrence !== "once";
  const frequent = job.recurrence === "minutes" || job.recurrence === "hours";
  // řádný termín začíná počítat pokusy od nuly
  const tries = planned && new Date(String(job.nextRunAt)) > now ? Number(job.retryCount) || 0 : 0;
  const retry = failed && planned && !frequent && job.active !== false && tries < RETRY_MINUTES.length ? new Date(now.getTime() + RETRY_MINUTES[tries] * 60_000) : null;
  // chyba dávky do zvonečku (stejná úloha nejvýš jednou za 24 h): až když nepomohly náhradní pokusy,
  // u časté úlohy až druhá chyba po sobě (za pár minut běží znovu sama)
  if (failed && !retry && !(planned && frequent && job.status !== "error"))
    await notify(ctx.data, { kind: "error", title: "@SYS:NotifyBatchFailed", params: { job: String(job.name ?? job.code) }, message, href: `/sys/batchJob?focus=${job.id}`, key: `batch:${job.id}` });
  const next = job.nextRunAt ? nextRun(new Date(String(job.nextRunAt)), String(job.recurrence), Number(job.every), now) : null;
  await ctx.data.create("sys.batchRun", { jobId: job.id, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, status, message: message.slice(0, 255) });
  return ctx.data.update("sys.batchJob", String(job.id), {
    status,
    lastRunAt: new Date(started).toISOString(),
    lastMessage: message.slice(0, 255),
    // jednorázová úloha po běhu skončí; jinak další termín
    nextRunAt: next ? next.toISOString() : null,
    retryAt: retry ? retry.toISOString() : null,
    retryCount: retry ? tries + 1 : 0,
    active: next ? job.active : false,
  });
}

/** Projde všechny tenanty a spustí úlohy, jejichž čas nastal. Vrací počet spuštěných. */
export async function runDueJobs(now = new Date(), client: PrismaClient = prisma): Promise<number> {
  let count = 0;
  for (const t of await client.sysTenant.findMany({ include: { modules: true, users: { where: { role: "admin" }, take: 1 } } })) {
    const tenantModules = t.modules.map((m) => m.moduleId);
    const byCompany = new Map<string, { modules: Set<string>; extensions: Set<string> }>();
    const due = await withTenant(
      t.id,
      // úlohy jen skutečných firem (ne nosných firem virtuálních společností)
      (tx) => tx.sysBatchJob.findMany({ where: { tenantId: t.id, active: true, OR: [{ nextRunAt: { lte: now } }, { retryAt: { lte: now } }], company: { virtual: false } }, orderBy: { nextRunAt: "asc" }, take: 50 }),
      client,
    );
    for (const job of due) {
      // moduly firmy úlohy (agenda firmy)
      if (!byCompany.has(job.companyId)) byCompany.set(job.companyId, await companyExtensions(t.id, job.companyId, await companyModules(t.id, job.companyId, tenantModules, client), client));
      const { modules: enabled, extensions } = byCompany.get(job.companyId)!;
      const ctx: Ctx = {
        tenantId: t.id,
        companyId: job.companyId,
        userId: job.createdBy ?? t.users[0]?.id ?? t.id,
        userName: "Batch",
        role: "admin",
        perms: ADMIN,
        modules: enabled,
        extensions,
        lang: "cs",
      };
      const outside = jobDefs().get(job.jobClass)?.outside;
      await inTenant(
        ctx,
        async (s) => {
          const sys = s.sys();
          const rec = await sys.api().get("sys.batchJob", job.id);
          if (!rec) return;
          if (!enabled.has(moduleOf(String(rec.jobClass)))) {
            // modul vypnutý: úlohu pozastavit s vysvětlením
            await sys.api().update("sys.batchJob", job.id, { active: false, status: "error", lastMessage: sys.eventCtx("sys.batchJob").t("@SYS:BatchModuleOff") });
            return;
          }
          if (!outside) await executeJob(sys.eventCtx("sys.batchJob"), rec, now);
        },
        client,
      ).catch((e) => console.error(`[batch] ${t.code}/${job.code}:`, e));
      if (outside && enabled.has(moduleOf(job.jobClass))) await executeOutsideJob(ctx, job.id, now, client).catch((e) => console.error(`[batch] ${t.code}/${job.code}:`, e));
      count++;
    }
  }
  return count;
}

/** Úloha mimo transakci (síť): práce po krocích, pak zápis běhu. */
export async function executeOutsideJob(ctx: Ctx, jobId: string, now = new Date(), client: PrismaClient = prisma): Promise<void> {
  const job = await inTenant(ctx, (s) => s.sys().api().get("sys.batchJob", jobId), client);
  if (!job) return;
  const started = Date.now();
  const { runOutsideJob } = await import("./outside");
  let status = "ok";
  let message = "";
  try {
    message = await runOutsideJob(ctx, String(job.jobClass), client);
  } catch (e) {
    status = "error";
    message = await inTenant(ctx, async (s) => errorText(s.sys().eventCtx("sys.batchJob"), e), client);
  }
  await inTenant(ctx, async (s) => void (await recordRun(s.sys().eventCtx("sys.batchJob"), job, started, status, message, now)), client);
}

let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;

/** Spustí plánovač v procesu serveru (jednou za minutu, běhy se nepřekrývají). */
export function startScheduler(intervalMs = 60_000) {
  if (timer) return;
  let mailCheckAt = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await runDueJobs();
      // Protokol pošty: stav doručení u poskytovatele a mazání záznamů starších než rok (každých 15 minut)
      if (Date.now() - mailCheckAt >= 15 * 60_000) {
        mailCheckAt = Date.now();
        const { refreshMailDelivery } = await import("./mail-log");
        await refreshMailDelivery().catch((e) => console.error("[mail-log]", e));
      }
    } catch (e) {
      console.error("[batch]", e);
    } finally {
      busy = false;
    }
  };
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  setTimeout(tick, 20_000).unref?.();
}
