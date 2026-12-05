/** Adresář → Vytvořit zaměstnance / dodavatele (i hromadně): osobní číslo, jméno, portál vypnutý, „už existuje“. */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { listRecords, runAction, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";

describe("adresář: založení zaměstnance a partnerů", () => {
  it("zaměstnanec s osobním číslem z řady, dodavatel podle příznaku, opakovaně chyba", async () => {
    const client = createPrisma();
    const run = Date.now().toString(36);
    const T = (await provisionTenant(client, { code: `t-semp-${run}`, name: "S", adminEmail: `semp-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gab", "hr", "ap"], company: { code: "S", name: "Spolek" } })).ctx;
    await saveRecord(T, "hr.employee", null, { personalNum: "0041", firstName: "Starý", lastName: "Člen" }, undefined, client);
    const s = await saveRecord(T, "gab.subject", null, { name: "Jana Marie Nová", type: "person", email: "jana@spolek.cz" }, undefined, client);
    await runAction(T, "gab.subject", String(s.id), "createEmployee", client);
    const [e] = (await listRecords(T, "hr.employee", { filter: { subjectId: String(s.id) } }, client)).rows;
    // osobní číslo z řady HREMPNUM (ručně zadané 0041 zůstalo, řada se mu vyhne až při shodě)
    expect([e.personalNum, e.firstName, e.lastName, e.email, e.portalAccess]).toEqual(["0001", "Jana Marie", "Nová", "jana@spolek.cz", false]);
    // ručně založený bez čísla dostane další z řady, stejně jako ze žádosti o přístup
    expect((await saveRecord(T, "hr.employee", null, { firstName: "Petr", lastName: "Ruční" }, undefined, client)).personalNum).toBe("0002");
    await expect(runAction(T, "gab.subject", String(s.id), "createEmployee", client)).rejects.toMatchObject({ label: "@HR:EmployeeExists" });

    await runAction(T, "gab.subject", String(s.id), "createVendor", client);
    expect((await listRecords(T, "ap.vendor", { filter: { subjectId: String(s.id) } }, client)).rows).toHaveLength(1);
    await expect(runAction(T, "gab.subject", String(s.id), "createVendor", client)).rejects.toMatchObject({ label: "@GAB:PartnerExists" });
  });
});
