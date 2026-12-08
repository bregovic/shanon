/**
 * Protokol pošty: každé odeslání se zapíše, neodeslaná zpráva upozorní odesílatele, stav doručení z Resendu
 * (odmítnutá → upozornění), firma vidí jen svou poštu, záznamy starší než rok se smažou.
 */
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createPrisma } from "@/server/db";
import { inTenant, listRecords } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { logMail, refreshMailDelivery } from "@/server/mail-log";

const client = createPrisma();
const run = Date.now().toString(36);
afterAll(() => delete process.env.RESEND_API_KEY);

describe("protokol pošty", () => {
  it("zápis, upozornění, doručení, viditelnost po firmách, mazání po roce", async () => {
    const A = (await provisionTenant(client, { code: `t-ml-${run}`, name: "ML", adminEmail: `ml-${run}@test.local`, adminPassword: "heslo-12345", modules: [], company: { code: "M", name: "Firma M" } })).ctx;
    const info = { tenantId: A.tenantId, companyId: A.companyId, userId: A.userId, kind: "userInvite" };
    const sentId = randomUUID();
    const bounceId = randomUUID();
    await logMail(info, { channel: "system", to: ["a@test.local"], subject: "Pozvánka A", status: "sent", providerId: sentId }, client);
    await logMail(info, { channel: "system", to: ["b@test.local"], subject: "Pozvánka B", status: "sent", providerId: bounceId }, client);
    await logMail(info, { channel: "system", to: ["c@test.local"], subject: "Pozvánka C", status: "failed", error: "Resend 422: invalid" }, client);
    await logMail({ ...info, companyId: null }, { channel: "system", to: ["d@test.local"], subject: "Bez firmy", status: "notConfigured" }, client);

    const rows = (await listRecords(A, "sys.mailLog", { pageSize: 50 }, client)).rows;
    expect(rows.map((r) => r.subject).sort()).toEqual(["Bez firmy", "Pozvánka A", "Pozvánka B", "Pozvánka C"]);
    expect(rows.find((r) => r.subject === "Pozvánka A")?.delivery).toBe("pending");
    expect(rows.find((r) => r.subject === "Pozvánka C")?.delivery ?? null).toBeNull();

    // neodeslaná zpráva → upozornění odesílateli
    const notes = await inTenant(A, (s) => s.sys().api().find("sys.notification", { userId: A.userId }, { take: 20 }), client);
    expect(notes.some((n) => n.title === "@SYS:NotifyMailFailed")).toBe(true);

    // správce jiné firmy nevidí nic, správce firmy M jen poštu firmy M (bez „Bez firmy“)
    const other = { ...A, companyId: randomUUID(), perms: { admin: false, companyAdmin: true, levels: {} } };
    expect((await listRecords(other, "sys.mailLog", { pageSize: 50 }, client)).rows).toHaveLength(0);
    const mine = { ...A, perms: { admin: false, companyAdmin: true, levels: {} } };
    expect((await listRecords(mine, "sys.mailLog", { pageSize: 50 }, client)).rows).toHaveLength(3);

    // starý záznam (před rokem) se smaže
    const oldRow = rows.find((r) => r.subject === "Bez firmy")!;
    await inTenant(A, (s) => s.sys().api().update("sys.mailLog", String(oldRow.id), { sentAt: new Date(Date.now() - 400 * 86_400_000).toISOString() }), client);

    // Resend: A doručeno, B odmítnuto
    process.env.RESEND_API_KEY = "re_test";
    const fake = (async () =>
      new Response(
        JSON.stringify({
          has_more: false,
          data: [
            { id: sentId, created_at: new Date().toISOString(), last_event: "delivered" },
            { id: bounceId, created_at: new Date().toISOString(), last_event: "bounced" },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    expect(await refreshMailDelivery(client, fake)).toBeGreaterThanOrEqual(2);
    const after = (await listRecords(A, "sys.mailLog", { pageSize: 50 }, client)).rows;
    expect(after.find((r) => r.subject === "Pozvánka A")?.delivery).toBe("delivered");
    expect(after.find((r) => r.subject === "Pozvánka B")?.delivery).toBe("bounced");
    expect(after.some((r) => r.subject === "Bez firmy")).toBe(false);
    const notes2 = await inTenant(A, (s) => s.sys().api().find("sys.notification", { userId: A.userId }, { take: 20 }), client);
    expect(notes2.some((n) => n.title === "@SYS:NotifyMailBounced")).toBe(true);
  });
});
