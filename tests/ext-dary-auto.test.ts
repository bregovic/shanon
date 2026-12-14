/**
 * Dary – automatické zpracování po importu výpisu (deník banky, příchozí podle pravidel darů, odchozí poplatek podle
 * předkontace banky, nerozpoznané bez účtu) a Zaúčtovat a přenést (projde zaúčtuje, chybné řádky do nového deníku).
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { deleteRecord, getRecord, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { gpcHeader, gpcLine } from "@/modules/bank/gpc";
import { importStatementsBulk } from "@/server/bank-import";
import { setCompanyExtension } from "@/server/company-modules";
import { companyExtensions, companyModules } from "@/server/modules";
import type { AppSession } from "@/server/auth";

const client = createPrisma();
const run = Date.now().toString(36);
const MODS = ["gl", "bank", "ar", "gab", "prt", "int"];

describe("Dary – automatické zpracování a Zaúčtovat a přenést", () => {
  it("import výpisu → deník zpracovaný; zaúčtovat vyrovnané, nerozpoznané přenést", async () => {
    const P = (await provisionTenant(client, { code: `t-dara-${run}`, name: "DARA", adminEmail: `dara-${run}@test.local`, adminPassword: "heslo-12345", modules: MODS, company: { code: "N", name: "Nadace" } })).ctx;
    expect(await setCompanyExtension(P, P.companyId!, "dary", true, "cs", client)).toBe(true);
    const T: Ctx = { ...P, ...(await companyExtensions(P.tenantId, P.companyId!, await companyModules(P.tenantId, P.companyId!, MODS, client), client)) };
    const save = (o: string, d: Record<string, unknown>, id: string | null = null) => saveRecord(T, o, id, d, undefined, client);
    const rows = async (o: string, filter: Record<string, unknown> = {}) => (await listRecords(T, o, { filter, pageSize: 500 }, client)).rows;

    const acc = String((await save("gl.account", { accountNum: "911011", name: "Dary FO", type: "equity" })).id);
    const [gl221] = await rows("gl.account", { accountNum: "221000" });
    const [gl568] = await rows("gl.account", { accountNum: "568000" });
    const bank = await save("bank.account", { code: "BU", name: "Běžný", accountNum: "123456789/0100", glAccountId: gl221.id });
    await save("xdar.parameters", { incomingAccountId: acc, autoProcess: true });
    await save("xdar.rule", { code: "FO-IN", name: "FO", source: "vs", start: 1, length: 1, value: "5", direction: "in", partnerType: "person", accountId: acc });

    // dar (VS 5…), poplatek banky (předkontace POPL z výchozího nastavení), neznámý výdaj bez VS
    const L = [
      { cents: BigInt(50000), vs: "501123", counter: "5555", bank: "0300", msg: "NOVAK JAN" },
      { cents: BigInt(-3000), vs: "", counter: "", bank: "", msg: "Poplatek za vedení účtu" },
      { cents: BigInt(-12000), vs: "", counter: "7777", bank: "0100", msg: "Neznámá platba" },
    ];
    const credit = BigInt(50000);
    const debit = BigInt(15000);
    const body = [gpcHeader({ account: "123456789", name: "Nadace", num: "1", date: "2026-12-01", opening: BigInt(0), closing: credit - debit, debit, credit }), ...L.map((l) => gpcLine({ counter: l.counter, bank: l.bank, cents: l.cents, vs: l.vs, date: "2026-12-01", message: l.msg }))].join("\r\n");
    const session = { ctx: T, lang: "cs", companies: [{ id: T.companyId!, code: "N", name: "Nadace" }], superUser: true, adminCompanyIds: [T.companyId!] } as unknown as AppSession;
    await importStatementsBulk(session, { name: "vypis.gpc", data: Buffer.from(body) });

    // deník vznikl sám a je zpracovaný
    const [st] = await rows("bank.statement", { bankAccountId: bank.id });
    const journalId = String(st.journalId);
    expect(st.journalId).toBeTruthy();
    const jl = await rows("gl.journalLine", { journalId });
    const byAmount = (d: string | null, c: string | null) => jl.find((l) => (d ? Number(l.debit) === Number(d) : Number(l.credit) === Number(c)))!;
    expect(byAmount(null, "500").accountId).toBe(acc);
    expect(byAmount("30", null).accountId).toBe(gl568.id);
    expect(byAmount("120", null).accountId).toBeNull();
    const pays = await rows("xdar.payment", { journalId });
    // poplatek není dar (žádná platba darů), dar v pořádku, neznámý výdaj ke kontrole
    expect(pays.map((p) => [Number(p.amount), p.status]).sort()).toEqual([
      [-120, "check"],
      [500, "ok"],
    ]);

    // Zaúčtovat a přenést: dar a poplatek zaúčtované, neznámý řádek v novém deníku
    const out = await runAction(T, "gl.journal", journalId, "postTransfer", client);
    expect(out && out.message).toMatch(/Zaúčtováno dokladů: 2.*\(1\)/);
    expect((await getRecord(T, "gl.journal", journalId, client))!.status).toBe("posted");
    const next = String(out && out.open?.id);
    const moved = await rows("gl.journalLine", { journalId: next });
    expect(moved.map((l) => [Number(l.debit), l.lineNum])).toEqual([[120, 1]]);
    expect(String((await getRecord(T, "bank.statement", String(st.id), client))!.journalId)).toBe(next);
    expect(String((await getRecord(T, "bank.statementLine", String(moved[0].statementLineId), client))!.journalId)).toBe(next);
    expect((await rows("xdar.payment", { journalId: next })).map((p) => Number(p.amount))).toEqual([-120]);

    // smazaný deník = zmizí i jeho platby darů; platbu jde smazat i ručně
    await deleteRecord(T, "gl.journal", next, client);
    expect(await rows("xdar.payment", { journalId: next })).toEqual([]);
    const [dar] = await rows("xdar.payment", { journalId });
    await deleteRecord(T, "xdar.payment", String(dar.id), client);
    expect(await rows("xdar.payment", { journalId })).toEqual([]);

    // všechno projde = jen zaúčtovat; nic k zaúčtování = hláška
    const ok = await save("gl.journal", { date: "2026-12-01", description: "Vyrovnaný" });
    await save("gl.journalLine", { journalId: ok.id, accountType: "ledger", accountId: gl568.id, debit: "10" });
    await save("gl.journalLine", { journalId: ok.id, accountType: "ledger", accountId: acc, credit: "10" });
    await expect(runAction(T, "gl.journal", String(ok.id), "postTransfer", client)).resolves.toMatchObject({ message: expect.stringMatching(/Všechny doklady prošly/) });
    const empty = await save("gl.journal", { date: "2026-12-01", description: "Prázdný" });
    await save("gl.journalLine", { journalId: empty.id, accountType: "ledger", debit: "10" });
    await expect(runAction(T, "gl.journal", String(empty.id), "postTransfer", client)).rejects.toMatchObject({ label: "@GL:TransferNothing" });
  }, 180_000);
});
