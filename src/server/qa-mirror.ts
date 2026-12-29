/**
 * Zrcadlo námětů a požadavků (dávka `qa.mirror`, mimo transakci – volá síť). Evidence se vede na PRODu; TEST si
 * ji každé 2 minuty stáhne přes REST API PRODu (stejná id, příznak `mirrored` = zamčeno, upravuje se na PRODu) a nové
 * náměty založené na TESTu (`pushPending`) pošle na PROD — tam dostanou číslo a vrátí se jako kopie.
 *
 * Nastavení jen na TESTu: `SHANON_QA_MIRROR_URL` (adresa PRODu), `SHANON_QA_MIRROR_KEY` (klíč API PRODu s rozsahem
 * qa), `SHANON_QA_MIRROR_TENANT_ID` (organizace na TESTu, do které se kopíruje). Smazání na PRODu se nepřenáší.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import type { RecordData } from "@/core/module";
import { prisma } from "./db";
import { inTenant, type Ctx } from "./data";

/** pořadí kvůli odkazům (požadavek → oblast, release; námět → požadavek) */
const OBJECTS = ["qa.feature", "qa.release", "qa.issue", "qa.issueItem", "qa.comment", "qa.feedback"] as const;
/** číslo záznamu: místní (nezrcadlený) záznam se stejným číslem dostane příponu -T */
const NUMBER: Record<string, string> = { "qa.feature": "code", "qa.release": "releaseNum", "qa.issue": "issueNum", "qa.feedback": "feedbackNum" };
/** pole, která se nepřenáší: uživatelé jsou v každém prostředí jiní, scénáře se nekopírují, vývoj řídí PROD */
const BLANK: Record<string, RecordData> = {
  "qa.issue": { scenarioId: null, devRequest: null, devRequestedAt: null, devDispatchedAt: null },
  "qa.feedback": { authorUserId: null, assignedUserId: null, pushPending: false },
};
/** co se z námětu TESTu posílá na PROD */
const PUSH_FIELDS = ["kind", "title", "text", "page", "author"] as const;

export function mirrorConfigured(tenantId: string): boolean {
  return !!process.env.SHANON_QA_MIRROR_URL && !!process.env.SHANON_QA_MIRROR_KEY && process.env.SHANON_QA_MIRROR_TENANT_ID === tenantId;
}

type Fetch = typeof fetch;

async function api(path: string, init: RequestInit = {}, f: Fetch = fetch): Promise<unknown> {
  const base = process.env.SHANON_QA_MIRROR_URL!.replace(/\/+$/, "");
  const res = await f(`${base}/api/v1/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.SHANON_QA_MIRROR_KEY}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(`PROD ${path}: HTTP ${res.status} ${body.error ?? ""}`.trim());
  return body;
}

async function pullAll(objectId: string, f: Fetch): Promise<RecordData[]> {
  const out: RecordData[] = [];
  for (let page = 1; page < 100; page++) {
    // první stránka bez `page`: starší API bere `page` jako filtr pole námětu (stránka aplikace)
    const r = (await api(`${objectId}?pageSize=200&sort=id${page > 1 ? `&page=${page}` : ""}`, {}, f)) as { rows: RecordData[]; total: number };
    // PROD se právě nasazuje: místo dat přijde stránka brány
    if (!Array.isArray(r.rows)) throw new Error(`PROD ${objectId}: neplatná odpověď`);
    out.push(...r.rows);
    if (r.rows.length < 200 || out.length >= r.total) break;
  }
  return out;
}

export async function mirrorQa(ctx: Ctx, client: PrismaClient = prisma, f: Fetch = fetch): Promise<string> {
  if (!mirrorConfigured(ctx.tenantId)) return "";
  const log: string[] = [];

  // 1) nové náměty z TESTu → PROD; místní záznam nahradí kopie z PRODu (číslo z PRODu)
  const pending = await inTenant(ctx, (s) => s.sys().api().find("qa.feedback", { pushPending: true }, { take: 50 }), client);
  for (const fb of pending) {
    const body: RecordData = Object.fromEntries(PUSH_FIELDS.map((k) => [k, fb[k] ?? null]));
    const created = (await api("qa.feedback", { method: "POST", body: JSON.stringify(body) }, f)) as RecordData;
    await inTenant(
      ctx,
      async (s) => {
        await s.sys().api().remove("qa.feedback", String(fb.id));
        await s.sys().mirrorUpsert("qa.feedback", [{ ...created, issueId: null, releaseId: null, featureId: null }], { mirrored: true, ...BLANK["qa.feedback"] });
      },
      client,
    );
    log.push(`${String(fb.feedbackNum)} → PROD ${String(created.feedbackNum)}`);
  }

  // 2) PROD → TEST (vše; objem je malý)
  const data: Record<string, RecordData[]> = {};
  for (const o of OBJECTS) data[o] = await pullAll(o, f);
  const ids = (o: string) => new Set(data[o].map((r) => String(r.id)));
  const known = { feature: ids("qa.feature"), release: ids("qa.release"), issue: ids("qa.issue") };
  const ref = (set: Set<string>, v: unknown) => (v && set.has(String(v)) ? v : null);
  const counts = { new: 0, changed: 0 };
  await inTenant(
    ctx,
    async (s) => {
      const sys = s.sys();
      for (const o of OBJECTS) {
        const numField = NUMBER[o];
        let rows = data[o];
        if (o === "qa.issueItem" || o === "qa.comment") rows = rows.filter((r) => known.issue.has(String(r.issueId)));
        // místní (nezrcadlený) záznam se stejným číslem jako na PRODu: číslo s příponou -T
        if (numField && rows.length) {
          const byNum = new Map(rows.map((r) => [String(r[numField]), String(r.id)]));
          const local = await sys.api().find(o, { [numField]: { in: [...byNum.keys()] } }, { take: 1000 });
          for (const c of local) if (!c.mirrored && byNum.get(String(c[numField])) !== c.id) await sys.api().update(o, String(c.id), { [numField]: `${String(c[numField])}-T` });
        }
        const fix = (r: RecordData, parent: boolean): RecordData => {
          const row: RecordData = { ...r };
          if ("featureId" in row) row.featureId = ref(known.feature, row.featureId);
          if ("releaseId" in row) row.releaseId = ref(known.release, row.releaseId);
          if (o === "qa.feedback") row.issueId = ref(known.issue, row.issueId);
          if (o === "qa.issue") row.parentId = parent ? ref(known.issue, row.parentId) : null;
          return row;
        };
        const extra = { mirrored: true, ...(BLANK[o] ?? {}) };
        // nové požadavky nejdřív bez nadřízeného (může přijít později v seznamu), pak všechny s ním
        if (o === "qa.issue") {
          const have = new Set((await sys.api().find(o, { id: { in: rows.map((r) => String(r.id)) } }, { take: 10000 })).map((r) => String(r.id)));
          const added = rows.filter((r) => !have.has(String(r.id)));
          if (added.length) await sys.mirrorUpsert(o, added.map((r) => fix(r, false)), extra);
        }
        const res = await sys.mirrorUpsert(o, rows.map((r) => fix(r, true)), extra);
        counts.new += res.new;
        counts.changed += res.changed;
      }
    },
    client,
  );
  if (counts.new || counts.changed) log.push(`z PRODu: ${counts.new} nových, ${counts.changed} změněných`);
  return log.join("; ");
}
