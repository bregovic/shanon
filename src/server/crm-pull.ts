/**
 * Stažení kontaktů z CRM do adresáře (dávka `int.crmPull`, mimo transakci — volá síť).
 * Napojení druhu API s ovladačem Attio a směrem IN (nebo IN/OUT) určuje objekt, klíčový atribut (HX App ID), jen záznamy s klíčem a atribut času změny;
 * `crmSyncedAt` = kurzor (začátek posledního úspěšného běhu). Do CRM se nic nezapisuje.
 *
 * Podmínky (`int.crmFilter`) se přidají k filtru na serveru CRM. Mapování atributů (`crmMapId` → Mapování importu
 * s cílem gab.subject) převede atributy na pole adresáře stejně jako import souboru; bez něj jméno, e-mail, telefon.
 *
 * Párování na kartu adresáře (`gab.subject`): záznam CRM (`crmRecordId`) → klíč (`crmKey`) → jediná karta se stejným
 * e-mailem, která ještě klíč nemá. Víc kandidátů = přeskočit (nehádat). Nová osoba se založí jako odběratel (`crmCreate`).
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type RecordData } from "@/core/module";
import { attioFlat, attioPerson, attioQuery, type AttioRecord } from "@/modules/int/attio";
import { writeLog } from "@/modules/int/drivers";
import { revealSecret } from "./secrets";
import { getObject, inTenant, type Ctx } from "./data";
import { applyImportMap, cellValue, mapColumns, type ImportMapRule } from "./import";

const BATCH = 200;

export async function pullCrmContacts(ctx: Ctx, client?: PrismaClient): Promise<string> {
  const conns = await inTenant(ctx, (s) => s.sys().api().find("int.connection", { kind: "api", driver: "attio", active: true, direction: { in: ["in", "both"] } }, { take: 10 }), client);
  const t = (label: string, params?: Record<string, string>) => inTenant(ctx, async (s) => s.sys().eventCtx("int.connection").t(label, params), client);
  if (!conns.length) return t("@INT:CrmNoConnection");
  const out: string[] = [];
  for (const conn of conns) out.push(`${conn.code}: ${await pullOne(ctx, conn, client).catch(async (e) => {
    const msg = e instanceof UserError ? await t(e.label, e.params) : String(e);
    await inTenant(ctx, (s) => writeLog(s.sys().api(), conn, "crm.pull", "error", { message: msg }), client).catch(() => undefined);
    throw new Error(msg);
  })}`);
  return out.join("\n");
}

async function pullOne(ctx: Ctx, conn: RecordData, client?: PrismaClient): Promise<string> {
  const token = revealSecret(conn.apiKey);
  if (!token) throw new UserError("@INT:CrmNoKey");
  const keyAttr = conn.crmKeyAttr ? String(conn.crmKeyAttr) : null;
  const changedAttr = conn.crmChangedAttr ? String(conn.crmChangedAttr) : null;
  const since = conn.crmSyncedAt ? new Date(String(conn.crmSyncedAt)) : null;
  const started = new Date();
  const { conditions, rules } = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const conditions = (await api.find("int.crmFilter", { connectionId: String(conn.id) }, { take: 100 })).map((c) => ({ attribute: String(c.attribute), op: String(c.op), value: c.value == null ? null : String(c.value) }));
      const rules = conn.crmMapId ? (await api.find("int.importMapLine", { mapId: String(conn.crmMapId) }, { take: 500 })).map((r) => ({ kind: String(r.kind), source: r.source == null ? null : String(r.source), field: String(r.field), target: r.target == null ? null : String(r.target) })) : [];
      return { conditions, rules };
    },
    client,
  );
  const records = await attioQuery(token, { object: String(conn.crmObject || "people"), keyAttr, onlyWithKey: conn.crmOnlyWithKey !== false, changedAttr, since, conditions });
  const people = crmPeople(records, keyAttr, rules).filter((p) => conn.crmOnlyWithKey === false || !!p.key);

  const n = { created: 0, updated: 0, same: 0, skipped: 0 };
  for (let i = 0; i < people.length; i += BATCH) {
    const chunk = people.slice(i, i + BATCH);
    await inTenant(
      ctx,
      async (s) => {
        const api = s.sys().api();
        // hromadně: kandidáti podle záznamu, klíče a e-mailu (žádné čtení za osobu)
        const ids = chunk.map((p) => p.recordId);
        const keys = chunk.map((p) => p.key).filter((k): k is string => !!k);
        const emails = chunk.map((p) => p.email).filter((e): e is string => !!e);
        const found = [
          ...(await api.find("gab.subject", { crmRecordId: { in: ids } }, { take: 5000 })),
          ...(keys.length ? await api.find("gab.subject", { crmKey: { in: keys } }, { take: 5000 }) : []),
          ...(emails.length ? await api.find("gab.subject", { email: { in: emails } }, { take: 5000 }) : []),
        ];
        const byRecord = new Map(found.filter((x) => x.crmRecordId).map((x) => [String(x.crmRecordId), x]));
        const byKey = new Map(found.filter((x) => x.crmKey).map((x) => [String(x.crmKey), x]));
        const byEmail = new Map<string, RecordData[]>();
        for (const x of found)
          if (x.email && !x.crmKey) {
            const e = String(x.email).toLowerCase();
            const list = byEmail.get(e) ?? [];
            if (!list.some((y) => y.id === x.id)) list.push(x);
            byEmail.set(e, list);
          }
        for (const p of chunk) {
          const byMail = p.email ? (byEmail.get(p.email) ?? []) : [];
          const hit = byRecord.get(p.recordId) ?? (p.key ? byKey.get(p.key) : undefined) ?? (byMail.length === 1 ? byMail[0] : undefined);
          if (!hit && byMail.length > 1) {
            n.skipped++;
            continue;
          }
          if (!hit) {
            if (conn.crmCreate === false) {
              n.skipped++;
              continue;
            }
            await api.create("gab.subject", { type: "person", ...p.values, crmKey: p.key, crmRecordId: p.recordId, isCustomer: true });
            n.created++;
            continue;
          }
          const patch: RecordData = {};
          // prázdná hodnota z CRM údaj v adresáři nemaže
          for (const [f, v] of Object.entries(p.values)) if (v != null && v !== "" && String(v) !== String(hit[f] ?? "")) patch[f] = v;
          if (p.key && p.key !== hit.crmKey) patch.crmKey = p.key;
          if (p.recordId !== hit.crmRecordId) patch.crmRecordId = p.recordId;
          if (Object.keys(patch).length) {
            await api.update("gab.subject", String(hit.id), patch);
            n.updated++;
          } else n.same++;
        }
      },
      client,
    );
  }

  const msg = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const text = s.sys().eventCtx("int.connection").t("@INT:CrmPulled", { count: String(people.length), created: String(n.created), updated: String(n.updated), same: String(n.same), skipped: String(n.skipped) });
      // kurzor = začátek běhu (změny během stahování vezme příští běh)
      await api.update("int.connection", String(conn.id), { crmSyncedAt: started, lastResult: text.slice(0, 250) });
      await writeLog(api, conn, "crm.pull", "ok", { message: text });
      return text;
    },
    client,
  );
  return msg;
}

/** osoba z CRM: id záznamu, klíč, e-mail pro párování a hodnoty polí adresáře */
type CrmRow = { recordId: string; key: string | null; email: string | null; values: RecordData };

/** záznamy → hodnoty polí adresáře: mapováním atributů (jako import), bez něj jméno, e-mail, telefon */
export function crmPeople(records: AttioRecord[], keyAttr: string | null, rules: ImportMapRule[]): CrmRow[] {
  const ids = records.map((r) => r.id?.record_id ?? "");
  if (!rules.length)
    return records
      .map((r) => attioPerson(r, keyAttr))
      .filter((p) => !!p)
      .map((p) => ({ recordId: p!.recordId, key: p!.key, email: p!.email, values: { name: p!.name, email: p!.email, phone: p!.phone } }));
  const def = getObject("gab.subject");
  const flat = records.map(attioFlat);
  const headers = [...new Set(flat.flatMap((f) => Object.keys(f)))];
  const table = applyImportMap("gab.subject", { headers, rows: flat.map((f) => headers.map((h) => f[h] ?? "")) }, rules, "cs");
  // jen pole z pravidel (atribut, který se náhodou jmenuje jako pole, se sám nepřevezme)
  const wanted = new Set(rules.map((r) => mapColumns(def, [r.field], "cs")[0].field).filter(Boolean));
  const cols = table.headers.map((h, i) => [h, i] as const).filter(([h]) => wanted.has(h));
  return flat
    .map((f, k) => {
      const values: RecordData = {};
      for (const [field, i] of cols) {
        const fd = def.fields[field];
        const raw = String(table.rows[k][i] ?? "").trim();
        if (!fd || !raw) continue;
        const [v, err] = cellValue(fd, raw, "cs");
        if (!err) values[field] = field === "email" ? String(v).toLowerCase() : v;
      }
      if (!values.name) values.name = f["name.full_name"] || f["name"] || f["email_addresses"] || ids[k];
      const key = (values.crmKey as string | undefined) ?? (keyAttr ? (f[keyAttr] ?? null) : null);
      delete values.crmKey;
      return { recordId: ids[k], key: key ? String(key) : null, email: values.email ? String(values.email) : null, values };
    })
    .filter((p) => !!p.recordId);
}
