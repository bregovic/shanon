/**
 * Stažení kontaktů z CRM do adresáře (dávka `int.crmPull`, mimo transakci — volá síť).
 * Napojení druhu „crm“ firmy určuje objekt, klíčový atribut (HX App ID), jen záznamy s klíčem a atribut času změny;
 * `crmSyncedAt` = kurzor (začátek posledního úspěšného běhu). Do CRM se nic nezapisuje.
 *
 * Párování na kartu adresáře (`gab.subject`): záznam CRM (`crmRecordId`) → klíč (`crmKey`) → jediná karta se stejným
 * e-mailem, která ještě klíč nemá. Víc kandidátů = přeskočit (nehádat). Nová osoba se založí jako odběratel (`crmCreate`).
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type RecordData } from "@/core/module";
import { attioPerson, attioQuery, type CrmPerson } from "@/modules/int/attio";
import { writeLog } from "@/modules/int/drivers";
import { revealSecret } from "./secrets";
import { inTenant, type Ctx } from "./data";

const BATCH = 200;

export async function pullCrmContacts(ctx: Ctx, client?: PrismaClient): Promise<string> {
  const conns = await inTenant(ctx, (s) => s.sys().api().find("int.connection", { kind: "crm", active: true }, { take: 10 }), client);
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
  const records = await attioQuery(token, { object: String(conn.crmObject || "people"), keyAttr, onlyWithKey: conn.crmOnlyWithKey !== false, changedAttr, since });
  const people = records.map((r) => attioPerson(r, keyAttr)).filter((p): p is CrmPerson => !!p && (conn.crmOnlyWithKey === false || !!p.key));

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
            await api.create("gab.subject", { name: p.name, type: "person", email: p.email, phone: p.phone, crmKey: p.key, crmRecordId: p.recordId, isCustomer: true });
            n.created++;
            continue;
          }
          const patch: RecordData = {};
          if (p.name && p.name !== hit.name) patch.name = p.name;
          if (p.email && p.email !== String(hit.email ?? "").toLowerCase()) patch.email = p.email;
          if (p.phone && p.phone !== hit.phone) patch.phone = p.phone;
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
