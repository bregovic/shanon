/**
 * Využití aplikace: přihlášení, aktivní čas po 2 minutách (víc oken se nezapočítá dvakrát), transakce z historie
 * změn, přehled za období jen pro tenanta.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { pragueDay, recordActivity, recordLogin, usageReport } from "@/server/usage";

const client = createPrisma();
const run = Date.now().toString(36);

describe("využití aplikace", () => {
  it("přihlášení, aktivní minuty, transakce", async () => {
    const T = (await provisionTenant(client, { code: `t-us-${run}`, name: "US", adminEmail: `us-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar"], company: { code: "U", name: "U" } })).ctx;
    const day = pragueDay();
    await recordLogin(T.userId, T.tenantId);
    await recordLogin(T.userId, T.tenantId);
    // signál hned po přihlášení (méně než 100 s) ani z dalšího okna se nezapočítá
    await recordActivity(T.userId, T.tenantId);
    await recordActivity(T.userId, T.tenantId);
    let [r] = await usageReport(T.tenantId, day, day);
    expect([r.logins, r.activeMinutes, r.days]).toEqual([2, 0, 1]);
    // po 2 minutách další signál započítá
    await client.$executeRaw`UPDATE "sys_usage_day" SET "last_seen_at" = now() - interval '3 minutes' WHERE "user_id" = ${T.userId}::uuid`;
    await recordActivity(T.userId, T.tenantId);
    await client.$executeRaw`UPDATE "sys_usage_day" SET "last_seen_at" = now() - interval '3 minutes' WHERE "user_id" = ${T.userId}::uuid`;
    await recordActivity(T.userId, T.tenantId);
    // transakce = uložené změny záznamů uživatele
    await saveRecord(T, "gab.subject", null, { name: "Odběratel A" }, undefined, client);
    await saveRecord(T, "gab.subject", null, { name: "Odběratel B" }, undefined, client);
    [r] = await usageReport(T.tenantId, day, day);
    expect([r.logins, r.activeMinutes, r.transactions >= 2, r.lastSeenAt !== null]).toEqual([2, 4, true, true]);
    // jiné období: nic
    const [old] = await usageReport(T.tenantId, "2020-01-01", "2020-01-31");
    expect([old.logins, old.activeMinutes, old.transactions]).toEqual([0, 0, 0]);
  });
});
