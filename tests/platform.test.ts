/**
 * Správa platformy: kdo je správce platformy, přehled všech organizací s uživateli a servisní uživatel,
 * za kterého se pracuje v cizí organizaci.
 */
import { afterAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { provisionTenant } from "@/server/provision";
import { isPlatformAdmin, serviceUserFor, tenantOverview } from "@/server/platform";

const client = createPrisma();
const run = Date.now().toString(36);
const before = process.env.SHANON_PLATFORM_ADMINS;

afterAll(() => {
  if (before === undefined) delete process.env.SHANON_PLATFORM_ADMINS;
  else process.env.SHANON_PLATFORM_ADMINS = before;
});

describe("správa platformy", () => {
  it("právo má jen e-mail z prostředí", () => {
    process.env.SHANON_PLATFORM_ADMINS = " Sef@firma.cz, druhy@firma.cz ";
    expect(isPlatformAdmin("sef@firma.cz")).toBe(true);
    expect(isPlatformAdmin("SEF@FIRMA.CZ")).toBe(true);
    expect(isPlatformAdmin("druhy@firma.cz")).toBe(true);
    expect(isPlatformAdmin("cizi@firma.cz")).toBe(false);
    expect(isPlatformAdmin(null)).toBe(false);
    // bez proměnné funkce neexistuje
    delete process.env.SHANON_PLATFORM_ADMINS;
    expect(isPlatformAdmin("sef@firma.cz")).toBe(false);
  });

  it("přehled organizací a přepnutí do cizí organizace", async () => {
    const admin = `platform-${run}@test.local`;
    process.env.SHANON_PLATFORM_ADMINS = admin;
    const A = (await provisionTenant(client, { code: `t-pf-a-${run}`, name: `PF A ${run}`, adminEmail: admin, adminPassword: "heslo-12345", modules: ["ar"], company: { code: "A", name: "Alfa s.r.o." } })).ctx;
    const B = (await provisionTenant(client, { code: `t-pf-b-${run}`, name: `PF B ${run}`, adminEmail: `zakaznik-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar"], company: { code: "B", name: "Beta s.r.o." } })).ctx;

    const rows = await tenantOverview(A.tenantId, client);
    const a = rows.find((r) => r.id === A.tenantId)!;
    const b = rows.find((r) => r.id === B.tenantId)!;
    expect(a.own).toBe(true);
    expect(b.own).toBe(false);
    expect(b.companies.map((c) => c.code)).toContain("B");
    expect(b.users.map((u) => u.email)).toContain(`zakaznik-${run}@test.local`);

    // do vlastní organizace se přepínat nemá čím, cizí účet právo nemá
    expect(await serviceUserFor(A.tenantId, admin, "Šéf", A.tenantId, client)).toBeNull();
    expect(await serviceUserFor(B.tenantId, `zakaznik-${run}@test.local`, "Zákazník", A.tenantId, client)).toBeNull();

    // servisní uživatel cílové organizace: správce, nepoužitelné heslo, jméno se skutečným správcem
    const id = await serviceUserFor(B.tenantId, admin, "Šéf", A.tenantId, client);
    expect(id).toBeTruthy();
    const u = await client.sysUser.findUniqueOrThrow({ where: { id: id! }, select: { tenantId: true, role: true, name: true, email: true, active: true, passwordSetAt: true } });
    expect(u.tenantId).toBe(B.tenantId);
    expect(u.role).toBe("admin");
    expect(u.name).toContain("Šéf");
    expect(u.active).toBe(true);
    expect(u.passwordSetAt).toBeNull();

    // druhé přepnutí stejného správce účet nezaloží znovu, jen přepíše jméno
    const again = await serviceUserFor(B.tenantId, admin, "Jiný správce", A.tenantId, client);
    expect(again).toBe(id);
    expect((await client.sysUser.findUniqueOrThrow({ where: { id: id! }, select: { name: true } })).name).toContain("Jiný správce");

    // servisní účet se v přehledu uživatelů neukazuje (není to člověk zákazníka)
    const after = await tenantOverview(A.tenantId, client);
    expect(after.find((r) => r.id === B.tenantId)!.users.map((x) => x.email)).not.toContain(u.email);
  });
});
