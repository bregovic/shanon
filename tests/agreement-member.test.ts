/**
 * Přihláška do oddílu z portálu: plátce = zákonný zástupce, člen = dítě. Dítě už v adresáři (import oddílu) se najde
 * podle jména a data narození, nebo podle e-mailu rodiče v kontaktech; nové se založí. Smlouva nese Člena.
 */
import { afterAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";

const client = createPrisma();
const run = Date.now().toString(36);
afterAll(() => client.$disconnect());

describe("přihláška: zástupce a dítě z adresáře", () => {
  it("najde dítě podle data narození i podle e-mailu rodiče, jinak založí", async () => {
    const { agreementPortalSubmit } = await import("@/server/agreement-portal");
    const T = (await provisionTenant(client, { code: `t-agm-${run}`, name: "AGM", adminEmail: `agm-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar", "bank", "inv", "int"], company: { code: "O", name: "Oddíl" } })).ctx;
    const g = (await listRecords(T, "inv.itemGroup", {}, client)).rows[0];
    const u = (await listRecords(T, "inv.unit", {}, client)).rows[0];
    const tarif = await saveRecord(T, "inv.item", null, { itemNum: "ODDIL", name: "Oddíl na rok", groupId: g.id, unitId: u.id, salesPrice: "1500", priceInclTax: true, agreementMonths: 12 }, undefined, client);
    await saveRecord(T, "bank.account", null, { code: "KB", name: "Účet", accountNum: "123456789/0100", isDefault: true }, undefined, client).catch(() => null);
    const fm = await saveRecord(T, "int.form", null, { code: "ODDIL", name: "Přihláška do oddílu" }, undefined, client);
    const fields: [string, string, string, string][] = [
      ["jmeno", "Jméno", "text", "subject.firstName"],
      ["prijmeni", "Příjmení", "text", "subject.lastName"],
      ["email", "E-mail", "email", "subject.email"],
      ["telefon", "Telefon", "phone", "subject.phone"],
      ["diteJmeno", "Jméno dítěte", "text", "member.firstName"],
      ["ditePrijmeni", "Příjmení dítěte", "text", "member.lastName"],
      ["diteNarozeni", "Datum narození", "date", "member.birthDate"],
    ];
    for (const [i, [key, label, kind, mapping]] of fields.entries()) await saveRecord(T, "int.formField", null, { formId: fm.id, sequence: i + 1, key, label, kind, mapping, required: true }, undefined, client);
    const p = await saveRecord(T, "int.portal", null, { name: "Přihláška", purpose: "agreement", title: "Přihláška", formId: fm.id, ipHourLimit: 50 }, undefined, client);

    // adresář z importu: Ema s datem narození, Ota bez data jen s e-mailem rodiče v kontaktech
    const ema = await saveRecord(T, "gab.subject", null, { name: "Ema Malá", type: "person", birthDate: "2015-03-10" }, undefined, client);
    const ota = await saveRecord(T, "gab.subject", null, { name: "Ota Veselý", type: "person" }, undefined, client);
    await saveRecord(T, "gab.contact", null, { subjectId: ota.id, kind: "email", value: "vesela@example.test" }, undefined, client);

    let ip = 1;
    const send = async (a: Record<string, string>) => {
      const r = (await agreementPortalSubmit(T.tenantId, String(p.token), { tariffId: String(tarif.id), firstName: "", lastName: "", email: "", phone: "", street: "", city: "", zipCode: "", startDate: "", consent: true, answers: a }, `10.7.0.${ip++}`, client))!;
      expect(r).toMatchObject({ ok: true });
      return (await listRecords(T, "ar.agreement", { filter: { agreementNum: r.agreementNum } }, client)).rows[0];
    };
    const a1 = await send({ jmeno: "Jana", prijmeni: "Malá", email: "Mala@Example.test", telefon: "777 111 222", diteJmeno: "Ema", ditePrijmeni: "Malá", diteNarozeni: "2015-03-10" });
    expect(a1.memberId).toBe(ema.id);
    const emaC = (await listRecords(T, "gab.contact", { filter: { subjectId: String(ema.id) } }, client)).rows;
    expect(emaC.map((c) => [c.kind, c.value, c.description]).sort()).toEqual([
      ["email", "mala@example.test", "Zákonný zástupce: Jana Malá"],
      ["mobile", "777 111 222", "Zákonný zástupce: Jana Malá"],
    ]);

    const a2 = await send({ jmeno: "Petr", prijmeni: "Veselý", email: "vesela@example.test", telefon: "777 333 444", diteJmeno: "Ota", ditePrijmeni: "Veselý", diteNarozeni: "2016-06-01" });
    expect(a2.memberId).toBe(ota.id);
    expect(String((await getRecord(T, "gab.subject", String(ota.id), client))!.birthDate).slice(0, 10)).toBe("2016-06-01");

    // stejné jméno, jiné datum narození = jiné dítě → nový záznam
    const a3 = await send({ jmeno: "Jana", prijmeni: "Malá", email: "mala@example.test", telefon: "777 111 222", diteJmeno: "Ema", ditePrijmeni: "Malá", diteNarozeni: "2019-01-01" });
    expect(a3.memberId).not.toBe(ema.id);
    expect((await listRecords(T, "gab.subject", { filter: { name: "Ema Malá" } }, client)).rows).toHaveLength(2);
    // plátce Jana se podruhé nezaložil
    expect((await listRecords(T, "gab.subject", { filter: { name: "Jana Malá" } }, client)).rows).toHaveLength(1);
  }, 120_000);
});
