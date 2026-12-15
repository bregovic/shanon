/**
 * Účastník akce a adresář: účastníka jde zadat volným jménem a subjekt se k němu při uložení
 * najde, nebo založí. Hlídá se hlavně to, co se pokazit smí nejhůř — že se vazba nehádá
 * a že náhled před uložením nic nezakládá.
 *
 * Lokálně: npm run db:local, pak npx prisma migrate deploy && npx tsx scripts/rls.ts.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, previewRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";

const client = createPrisma();
const run = Date.now().toString(36);

let T: Ctx;
let eventId: string;

/** Uloží účastníka a vrátí uložený záznam. */
const saveAttendee = (d: Record<string, unknown>) => inTenant(T, (s) => s.save("gab.eventAttendee", null, { eventId, ...d }), client);

const subject = (id: unknown) => inTenant(T, (s) => s.get("gab.subject", String(id)), client);

const countSubjects = (where: Record<string, unknown>) => inTenant(T, async (s) => (await s.api().find("gab.subject", where, { take: 50 })).length, client);

beforeAll(async () => {
  const p = await provisionTenant(client, {
    code: `t-eas-${run}`,
    name: "Tenant účastníci",
    adminEmail: `admin-eas-${run}@test.local`,
    adminPassword: "heslo-12345",
    modules: ["gab"],
    company: { code: "A", name: "Firma A" },
  });
  T = p.ctx;
  eventId = String((await inTenant(T, (s) => s.save("gab.event", null, { title: "Zájezd do Tater", start: "2026-07-01T08:00:00.000Z" }), client)).id);
  // založení organizace a výchozího nastavení modulu se do výchozích 10 s hooku nevejde
}, 60_000);

describe("účastník akce → adresář", () => {
  it("volné jméno bez shody: subjekt se založí a účastník je na něj napojený", async () => {
    const a = await saveAttendee({ name: "Bohumil Zvěřina" });
    expect(a.subjectId).toBeTruthy();
    const s = await subject(a.subjectId);
    expect(s?.name).toBe("Bohumil Zvěřina");
    expect(s?.type).toBe("person");
  });

  it("shoda podle e-mailu: napojí se na existující subjekt a nový nevznikne", async () => {
    const existing = await inTenant(T, (s) => s.save("gab.subject", null, { name: "Květa Dlouhá", type: "person", email: "kveta@test.local" }), client);
    // jméno se liší, e-mail sedí — rozhoduje e-mail
    const a = await saveAttendee({ name: "Květoslava D.", email: "Kveta@Test.local" });
    expect(a.subjectId).toBe(existing.id);
    expect(await countSubjects({ email: "kveta@test.local" })).toBe(1);
  });

  it("dvě stejná jména v adresáři: vazba se nehádá a účastník zůstane nenapojený", async () => {
    for (const n of ["první", "druhý"]) await inTenant(T, (s) => s.save("gab.subject", null, { name: "Jan Novák", type: "person", notes: n }), client);
    const a = await saveAttendee({ name: "Jan Novák" });
    expect(a.subjectId).toBeNull();
    // ani třetí stejný subjekt nevznikl
    expect(await countSubjects({ name: "Jan Novák" })).toBe(2);
  });

  it("náhled před uložením subjekt nezakládá", async () => {
    const before = await countSubjects({ name: "Náhledová Osoba" });
    const p = await previewRecord(T, "gab.eventAttendee", null, { eventId, name: "Náhledová Osoba" }, client);
    expect(p.subjectId ?? null).toBeNull();
    expect(await countSubjects({ name: "Náhledová Osoba" })).toBe(before);
  });
});
