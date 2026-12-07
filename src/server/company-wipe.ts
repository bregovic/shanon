/**
 * Vyčištění dat firmy podle druhů dat (jen testovací server) — Správa systému → Firmy → Další ▾.
 *
 * Nastavení zůstane v aktuálním stavu, transakce se smažou, kmenová data jen založená od zvoleného data
 * (`src/core/data-kind.ts`, přepis po organizaci v `sys.dataPolicy`). Vazby:
 * - záznam s `follow` (řádky, hodnota dimenze partnera) se smaže se záznamem, na který odkazuje;
 * - na mazaný záznam povinně odkazuje ponechaný záznam (zaměstnanec → subjekt) → mazaný zůstane;
 * - nepovinný odkaz ponechaného záznamu se vynuluje.
 * Náhled (`dryRun`) jen spočítá, co se smaže, a zapíše počty do Druhů dat. Smazání: přílohy a soubory,
 * záznamy v kolech se savepointy, číselné řady prázdných objektů od 1, zápis do `sys_audit`.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type ActionOutcome } from "@/core/module";
import { cleanupOfKind, dataKinds, type DataCleanup, type DataKind } from "@/core/data-kind";
import type { ObjectDef } from "@/core/object";
import { fillLabel, resolveLabel } from "@/core/labels";
import { isTestServer } from "@/lib/server-mode";
import { labelTable, registry } from "@/registry";
import { prisma, withTenant } from "./db";
import type { Ctx } from "./data";
import { storageFor } from "./storage";

type Q = { $executeRawUnsafe(sql: string, ...v: unknown[]): Promise<number>; $queryRawUnsafe<T>(sql: string, ...v: unknown[]): Promise<T> };
type Fk = { tbl: string; col: string; ref: string; nullable: boolean };

const col = (field: string) => field.replace(/[A-Z]/g, (m) => "_" + m.toLowerCase());
/** dotaz, jehož chyba (chybějící sloupec, práva) nesmí shodit transakci */
async function safe<T>(q: Q, fn: () => Promise<T>, fallback: T): Promise<T> {
  await q.$executeRawUnsafe("SAVEPOINT wipe_safe");
  try {
    const r = await fn();
    await q.$executeRawUnsafe("RELEASE SAVEPOINT wipe_safe");
    return r;
  } catch {
    await q.$executeRawUnsafe("ROLLBACK TO SAVEPOINT wipe_safe");
    return fallback;
  }
}
const clean = (t: string) => t.replace(/^"|"$/g, "").replace(/^public\./, "");

export interface WipePlan {
  /** objekt → počet záznamů ke smazání */
  remove: Map<string, number>;
  /** objekt → počet záznamů ponechaných kvůli vazbě */
  kept: Map<string, number>;
  rows: number;
}

/** Pravidla čištění objektů firmy: kód + přepis organizace (`sys_data_policy`). */
async function policies(q: Q, objects: ObjectDef[]) {
  const base = dataKinds([...registry.objects.values()]);
  const over = await safe(q, () => q.$queryRawUnsafe<{ object_id: string; kind: DataKind | null; cleanup: DataCleanup | null }[]>("SELECT object_id, kind, cleanup FROM sys_data_policy"), []);
  const byObj = new Map(over.map((r) => [r.object_id, r]));
  return new Map(
    objects.map((o) => {
      const b = base.get(o.id)!;
      const r = byObj.get(o.id);
      const kind = r?.kind ?? b.kind;
      const cleanup: DataCleanup = r?.cleanup ?? (r?.kind && r.kind !== b.kind ? (kind === "trans" ? "delete" : b.follow.length ? "follow" : cleanupOfKind(kind)) : b.cleanup);
      return [o.id, { kind, cleanup, follow: b.follow }];
    }),
  );
}

async function plan(q: Q, companyId: string, since: string | null) {
  const objects = [...registry.objects.values()].filter((o) => o.scope === "company");
  const byTable = new Map(objects.map((o) => [o.table, o]));
  const rules = await policies(q, objects);
  const fks = (
    await q.$queryRawUnsafe<Fk[]>(
      `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col, c.confrelid::regclass::text AS ref, NOT a.attnotnull AS nullable
         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1`,
    )
  )
    .map((f) => ({ ...f, tbl: clean(f.tbl), ref: clean(f.ref) }))
    .filter((f) => f.col !== "company_id" && byTable.has(f.ref));
  const allTables = new Set([...registry.objects.values()].map((o) => o.table));

  const ids = async (sql: string, ...v: unknown[]) => (await q.$queryRawUnsafe<{ id: string }[]>(sql, ...v)).map((r) => r.id);
  // základ: transakce celé, kmenová data od data (bez data nic)
  const baseSets = new Map<string, string[]>();
  for (const o of objects) {
    const r = rules.get(o.id)!;
    if (r.cleanup === "delete") baseSets.set(o.table, await ids(`SELECT id::text AS id FROM "${o.table}" WHERE company_id = $1::uuid`, companyId));
    else if (r.cleanup === "since" && since)
      baseSets.set(
        o.table,
        await ids(`SELECT id::text AS id FROM "${o.table}" WHERE company_id = $1::uuid AND created_at >= (($2::date)::timestamp AT TIME ZONE 'Europe/Prague') AT TIME ZONE 'UTC'`, companyId, since),
      );
  }

  const protectedIds = new Map<string, Set<string>>();
  let del = new Map<string, Set<string>>();
  for (let round = 0; round < 20; round++) {
    del = new Map();
    for (const [t, list] of baseSets) {
      const p = protectedIds.get(t);
      const s = new Set(p ? list.filter((x) => !p.has(x)) : list);
      if (s.size) del.set(t, s);
    }
    // následovníci (řádky, hodnota dimenze partnera) — dokud přibývají
    for (let changed = true, i = 0; changed && i < 20; i++) {
      changed = false;
      for (const o of objects) {
        const r = rules.get(o.id)!;
        if (r.cleanup !== "follow") continue;
        for (const f of r.follow) {
          const ref = o.fields[f]?.edt.refObject;
          const refTable = ref ? registry.objects.get(ref)?.table : undefined;
          const gone = refTable ? del.get(refTable) : undefined;
          if (!gone?.size) continue;
          const have = del.get(o.table) ?? new Set<string>();
          const p = protectedIds.get(o.table);
          for (const id of await ids(`SELECT id::text AS id FROM "${o.table}" WHERE company_id = $1::uuid AND "${col(f)}" = ANY($2::uuid[])`, companyId, [...gone]))
            if (!have.has(id) && !p?.has(id)) {
              have.add(id);
              changed = true;
            }
          if (have.size) del.set(o.table, have);
        }
      }
    }
    // povinný odkaz z ponechaného záznamu → odkazovaný zůstane
    let grew = false;
    for (const fk of fks) {
      if (fk.nullable) continue;
      const gone = del.get(fk.ref);
      if (!gone?.size) continue;
      const own = del.get(fk.tbl);
      const sql = allTables.has(fk.tbl)
        ? `SELECT DISTINCT "${fk.col}"::text AS id FROM "${fk.tbl}" WHERE "${fk.col}" = ANY($1::uuid[]) AND NOT (id = ANY($2::uuid[]))`
        : `SELECT DISTINCT "${fk.col}"::text AS id FROM "${fk.tbl}" WHERE "${fk.col}" = ANY($1::uuid[])`;
      const hit = await safe(q, () => q.$queryRawUnsafe<{ id: string }[]>(sql, [...gone], ...(allTables.has(fk.tbl) ? [[...(own ?? [])]] : [])), []);
      for (const { id } of hit) {
        const p = protectedIds.get(fk.ref) ?? new Set<string>();
        if (!p.has(id)) {
          p.add(id);
          protectedIds.set(fk.ref, p);
          grew = true;
        }
      }
    }
    if (!grew) break;
  }
  return { objects, byTable, fks, del, protectedIds };
}

const labelOf = (ctx: Ctx, o: ObjectDef) => fillLabel(resolveLabel(labelTable, o.labelPlural ?? o.label, ctx.lang ?? "cs"), {});

function summary(ctx: Ctx, byTable: Map<string, ObjectDef>, m: Map<string, Set<string>>) {
  return [...m]
    .filter(([, s]) => s.size)
    .sort((a, b) => b[1].size - a[1].size)
    .map(([t, s]) => `${labelOf(ctx, byTable.get(t)!)} ${s.size}`)
    .join(", ");
}

export async function wipeCompany(ctx: Ctx, companyId: string, since: string | null, dryRun: boolean, client: PrismaClient = prisma): Promise<{ message: string; rows: number }> {
  if (!isTestServer()) throw new UserError("@SYS:TestServerOnly");
  const files: { storage: string; key: string }[] = [];
  let message = "";
  let rows = 0;
  await client.$transaction(
    async (tx) => {
      const q = tx as unknown as Q;
      await q.$executeRawUnsafe("SET LOCAL ROLE shanon_app");
      await q.$queryRawUnsafe("SELECT set_config('app.tenant_id', $1, true)", ctx.tenantId);
      const [company] = await q.$queryRawUnsafe<{ id: string; code: string; virtual: boolean }[]>(
        "SELECT id, code, virtual FROM sys_company WHERE id = $1::uuid AND tenant_id = $2::uuid",
        companyId,
        ctx.tenantId,
      );
      if (!company) throw new UserError("@SYS:NotFound");
      if (company.virtual) throw new UserError("@SYS:DeleteCompanyVirtual");
      const { objects, byTable, fks, del, protectedIds } = await plan(q, companyId, since);
      rows = [...del.values()].reduce((n, s) => n + s.size, 0);
      const t = (ref: string, params: Record<string, string | number>) => fillLabel(resolveLabel(labelTable, ref, ctx.lang ?? "cs"), Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])));
      const keptText = summary(ctx, byTable, protectedIds);

      if (dryRun) {
        // počty záznamů firmy do Druhů dat (poslední použití = poslední změna)
        for (const o of objects) {
          const [c] = await safe(q, () => q.$queryRawUnsafe<{ n: number; last: Date | null }[]>(`SELECT count(*)::int AS n, max(updated_at) AS last FROM "${o.table}" WHERE company_id = $1::uuid`, companyId), [{ n: 0, last: null }]);
          await safe(
            q,
            () =>
              q.$executeRawUnsafe(
                "UPDATE sys_data_policy SET row_count = $2, last_used = $3, to_delete = $4, counted_in = $5 WHERE object_id = $1",
                o.id,
                c.n,
                c.last,
                del.get(o.table)?.size ?? 0,
                company.code,
              ),
            0,
          );
        }
        message = t(rows ? "@SYS:WipePreviewResult" : "@SYS:WipeNothing", { rows, list: summary(ctx, byTable, del), kept: keptText || "–" });
        return;
      }

      // přílohy mazaných záznamů
      for (const o of objects) {
        const s = del.get(o.table);
        if (!s?.size) continue;
        const refs = await q.$queryRawUnsafe<{ storage: string | null; storage_key: string | null }[]>(
          "DELETE FROM sys_docuref WHERE tenant_id = $1::uuid AND object_id = $2 AND record_id = ANY($3::uuid[]) RETURNING storage, storage_key",
          ctx.tenantId,
          o.id,
          [...s],
        );
        for (const r of refs) if (r.storage_key) files.push({ storage: r.storage ?? "db", key: r.storage_key });
      }
      // nepovinné odkazy na mazané záznamy vynulovat (i mezi mazanými — výpis ↔ deník)
      const objTables = new Set([...registry.objects.values()].map((o) => o.table));
      for (const fk of fks) {
        const gone = del.get(fk.ref);
        if (!fk.nullable || !gone?.size || !objTables.has(fk.tbl)) continue;
        await q.$executeRawUnsafe(`UPDATE "${fk.tbl}" SET "${fk.col}" = NULL WHERE "${fk.col}" = ANY($1::uuid[])`, [...gone]);
      }
      // mazat v kolech (pořadí podle vazeb)
      let left = [...del.keys()];
      for (let round = 0; left.length && round < 50; round++) {
        const next: string[] = [];
        for (const tbl of left) {
          await q.$executeRawUnsafe("SAVEPOINT wipe_company");
          try {
            await q.$executeRawUnsafe(`DELETE FROM "${tbl}" WHERE company_id = $1::uuid AND id = ANY($2::uuid[])`, companyId, [...del.get(tbl)!]);
            await q.$executeRawUnsafe("RELEASE SAVEPOINT wipe_company");
          } catch {
            await q.$executeRawUnsafe("ROLLBACK TO SAVEPOINT wipe_company");
            next.push(tbl);
          }
        }
        if (next.length === left.length) throw new UserError("@SYS:DeleteCompanyBlocked", { tables: next.slice(0, 5).join(", ") });
        left = next;
      }
      // číselné řady objektů, ve kterých nic nezůstalo, od začátku
      let seqs = 0;
      for (const o of objects) {
        if (!del.get(o.table)?.size) continue;
        const [c] = await q.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${o.table}" WHERE company_id = $1::uuid`, companyId);
        if (c.n) continue;
        await q.$executeRawUnsafe(
          "DELETE FROM sys_number_seq_free WHERE seq_id IN (SELECT id FROM sys_number_seq WHERE company_id = $1::uuid AND used_for = $2)",
          companyId,
          o.id,
        );
        seqs += await q.$executeRawUnsafe("UPDATE sys_number_seq SET next_number = 1 WHERE company_id = $1::uuid AND used_for = $2 AND next_number <> 1", companyId, o.id);
      }
      const dbKeys = files.filter((f) => f.storage === "db").map((f) => f.key);
      if (dbKeys.length) await q.$executeRawUnsafe("DELETE FROM sys_file_blob WHERE tenant_id = $1::uuid AND id::text = ANY($2::text[])", ctx.tenantId, dbKeys);
      await q.$executeRawUnsafe("RESET ROLE");
      await q.$executeRawUnsafe(
        `INSERT INTO sys_audit (id, tenant_id, object_id, record_id, action, user_id, changes, created_at)
         VALUES (gen_random_uuid(), $1::uuid, 'sys.company', $2::uuid, 'wipe', $3::uuid, $4::jsonb, now())`,
        ctx.tenantId,
        companyId,
        ctx.userId,
        JSON.stringify({ code: company.code, since, deletedRows: rows, files: files.length, seqs }),
      );
      message = t("@SYS:WipeDone", { rows, list: summary(ctx, byTable, del), kept: keptText || "–", seqs });
    },
    { timeout: 300_000, maxWait: 20_000 },
  );
  for (const f of files.filter((x) => x.storage !== "db")) {
    try {
      await withTenant(ctx.tenantId, (tx) => storageFor(f.storage).remove(tx, ctx.tenantId, f.key), client);
    } catch {
      // nedostupné úložiště: soubor zůstane neodkazovaný
    }
  }
  return { message, rows };
}

/** Akce firmy: Náhled vyčištění / Vyčistit data (datum = od kdy založená kmenová data smazat). */
export async function wipeCompanyAction(ctx: Ctx, companyId: string, input: Record<string, unknown> | undefined, dryRun: boolean, client?: PrismaClient): Promise<ActionOutcome> {
  const since = String(input?.since ?? "").trim();
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new UserError("@SYS:FixErrors", {}, { since: "@SYS:InvalidValue" });
  const r = await wipeCompany(ctx, companyId, since || null, dryRun, client);
  return { message: r.message };
}
