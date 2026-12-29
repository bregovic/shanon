/**
 * Daňový doklad k platbě (pohledávky i závazky): vzniká při úhradě zálohy — s daní zaúčtovaný a v přiznání,
 * v nulové sazbě (přenesená daňová povinnost) jen evidovaný jako potvrzení platby; dá se vystavit i ručně.
 */
import { afterAll, describe, expect, it } from "vitest";
import { glBalance } from "./gl-helpers";
import { createPrisma } from "@/server/db";
import { getRecord, inTenant, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";

const client = createPrisma();
const run = Date.now().toString(36);
afterAll(() => client.$disconnect());

/** úhrada zálohy přes výpis (banka spáruje podle VS a vystaví daňový doklad k platbě) */
async function payAdvance(T: Ctx, bankId: string, advanceId: string, n: number, date: string) {
  const adv = (await getRecord(T, "ar.advance", advanceId, client))!;
  const st = await saveRecord(T, "bank.statement", null, { bankAccountId: bankId, statementNum: String(n), date, openingBalance: "0" }, undefined, client);
  await saveRecord(T, "bank.statementLine", null, { statementId: st.id, lineNum: 1, date, amount: adv.amount, vs: adv.vs }, undefined, client);
  await runAction(T, "bank.statement", String(st.id), "match", client);
  await runAction(T, "bank.statement", String(st.id), "post", client);
}

describe("daňový doklad k platbě", () => {
  it("z úhrady zálohy, s daní i v přenesené daňové povinnosti, a ručně", async () => {
    const T = (await provisionTenant(client, {
      code: `t-td-${run}`,
      name: "TaxDoc",
      adminEmail: `td-${run}@test.local`,
      adminPassword: "heslo-12345",
      modules: ["ar", "ap", "gl", "tax", "bank"],
      company: { code: "T", name: "Doklad s.r.o." },
    })).ctx;
    const acc = async (num: string) => String((await listRecords(T, "gl.account", { filter: { accountNum: num } }, client)).rows[0]?.id ?? "");
    const bal = async (num: string) => glBalance(await listRecords(T, "gl.trans", { filter: { accountId: await acc(num) }, totals: true }, client));
    const one = async (obj: string, filter: Record<string, unknown>) => (await listRecords(T, obj, { filter }, client)).rows[0];
    const subj = await saveRecord(T, "gab.subject", null, { name: "Stavba s.r.o.", regNo: "25596641" }, undefined, client);
    const group = await one("ar.group", {});
    const cust = await saveRecord(T, "ar.customer", null, { subjectId: subj.id, groupId: group.id }, undefined, client);
    const bank = await saveRecord(T, "bank.account", null, { code: "KB", name: "Účet", accountNum: "123456789/0100", glAccountId: await acc("221000") }, undefined, client);
    const v21 = await one("tax.taxCode", { code: "V21" });
    const vpdp = await one("tax.taxCode", { code: "VPDP" });

    // 1) záloha v běžném režimu: po úhradě vznikne zaúčtovaný daňový doklad a daňová transakce
    const a1 = await saveRecord(T, "ar.advance", null, { customerId: cust.id, issueDate: "2026-03-01", vs: "3010001", taxCodeId: v21.id, description: "Záloha na dílo", amount: "1210" }, undefined, client);
    await payAdvance(T, String(bank.id), String(a1.id), 1, "2026-03-05");
    const d1 = await one("ar.taxDoc", { advanceId: String(a1.id) });
    expect(d1).toBeTruthy();
    expect([d1.taxDocNum, d1.amount, d1.taxBase, d1.taxAmount, d1.status]).toEqual([expect.stringMatching(/^DZ26\d{5}$/), "1210.00", "1000.00", "210.00", "posted"]);
    expect([d1.taxDate, d1.vs, String(d1.customerId)]).toEqual(["2026-03-05", "3010001", String(cust.id)]);
    expect(d1.voucherId).toBeTruthy();
    // daň na výstupu z přijaté platby (324 / 343) a transakce DPH patří dokladu
    expect([await bal("324000"), await bal("343000")]).toEqual(["-1000.00", "-210.00"]);
    const t1 = (await listRecords(T, "tax.trans", { filter: { sourceId: String(d1.id) } }, client)).rows;
    expect(t1.map((t) => [t.base, t.tax, t.documentNum])).toEqual([["1000.00", "210.00", d1.taxDocNum]]);
    // číslo dokladu se ukáže i na záloze
    expect((await getRecord(T, "ar.advance", String(a1.id), client))!.taxDocNum).toBe(d1.taxDocNum);

    // 2) přenesená daňová povinnost: doklad jen eviduje platbu – bez daně, bez zaúčtování a bez přiznání
    const a2 = await saveRecord(T, "ar.advance", null, { customerId: cust.id, issueDate: "2026-04-01", vs: "4010002", taxCodeId: vpdp.id, description: "Záloha na stavební práce", amount: "50000" }, undefined, client);
    await payAdvance(T, String(bank.id), String(a2.id), 2, "2026-04-04");
    const d2 = await one("ar.taxDoc", { advanceId: String(a2.id) });
    expect([d2.amount, d2.taxBase, d2.taxAmount, d2.status, d2.voucherId]).toEqual(["50000.00", "50000.00", "0.00", "recorded", null]);
    expect((await listRecords(T, "tax.trans", { filter: { sourceId: String(d2.id) } }, client)).total).toBe(0);
    // daň na výstupu se platbou v přenesené povinnosti nezměnila
    expect(await bal("343000")).toBe("-210.00");

    // 3) ručně vystavený doklad k téže záloze: částku a daň dopočítá z kódu, Zaúčtovat ho pošle do přiznání
    const a3 = await saveRecord(T, "ar.advance", null, { customerId: cust.id, issueDate: "2026-05-01", vs: "5010003", taxCodeId: v21.id, amount: "2420" }, undefined, client);
    const d3 = await saveRecord(T, "ar.taxDoc", null, { customerId: cust.id, advanceId: a3.id, issueDate: "2026-05-10", taxDate: "2026-05-09", amount: "2420" }, undefined, client);
    expect([d3.taxDocNum, String(d3.customerId), d3.vs, d3.taxBase, d3.taxAmount, d3.status]).toEqual([expect.stringMatching(/^DZ26\d{5}$/), String(cust.id), "5010003", "2000.00", "420.00", "draft"]);
    await runAction(T, "ar.taxDoc", String(d3.id), "post", client);
    const d3p = (await getRecord(T, "ar.taxDoc", String(d3.id), client))!;
    expect([d3p.status, !!d3p.voucherId]).toEqual(["posted", true]);
    expect(await bal("343000")).toBe("-630.00");
    // zaúčtovaný doklad je zamčený
    await expect(runAction(T, "ar.taxDoc", String(d3.id), "post", client)).rejects.toMatchObject({ label: "@SYS:Locked" });

    // 4) tisk: daňový doklad k přijaté platbě; v přenesené povinnosti bez rekapitulace DPH
    const { taxDocPrintable } = await import("@/modules/prt/printables");
    const p1 = await inTenant(T, (x) => taxDocPrintable.dataset(x.sys().api(), T.companyId, String(d1.id)), client);
    expect([(p1.doc as Record<string, unknown>).title, (p1.doc as Record<string, unknown>).number]).toEqual(["DAŇOVÝ DOKLAD", d1.taxDocNum]);
    expect(p1.vat).toEqual([{ rate: "21", base: "1000.00", tax: "210.00", gross: "1210.00" }]);
    const p2 = await inTenant(T, (x) => taxDocPrintable.dataset(x.sys().api(), T.companyId, String(d2.id)), client);
    expect(p2.vat).toEqual([]);
    expect(String((p2.doc as Record<string, unknown>).description)).toContain("daň odvede zákazník");

    // 5) doklad existuje i v závazcích (přijatý od dodavatele); firma ze starší verze jeho číselnou řadu nemá → založí se sama
    await client.sysNumberSeq.deleteMany({ where: { tenantId: T.tenantId, code: "APADVT" } });
    const vg = await one("ap.group", {});
    const vend = await saveRecord(T, "ap.vendor", null, { subjectId: subj.id, groupId: vg.id }, undefined, client);
    const p21 = await one("tax.taxCode", { code: "P21" });
    const av = await saveRecord(T, "ap.advance", null, { vendorId: vend.id, issueDate: "2026-06-01", vs: "6010004", taxCodeId: p21.id, amount: "1210" }, undefined, client);
    const dv = await saveRecord(T, "ap.taxDoc", null, { vendorId: vend.id, advanceId: av.id, externalNum: "DD-2026-17", issueDate: "2026-06-02", taxDate: "2026-06-01", amount: "1210" }, undefined, client);
    expect([dv.taxDocNum, dv.externalNum, dv.taxBase, dv.taxAmount, dv.status]).toEqual([expect.stringMatching(/^DZD26\d{5}$/), "DD-2026-17", "1000.00", "210.00", "draft"]);
    await runAction(T, "ap.taxDoc", String(dv.id), "post", client);
    // odpočet daně na vstupu z poskytnuté zálohy: 343 MD / 314 D (daň se vyčlení z účtu poskytnutých záloh)
    expect([await bal("314000"), await bal("343000")]).toEqual(["-210.00", "-420.00"]);
  });
});
