/**
 * Rozšíření Dary (etapa 1) podle přejímacích testů zadání: pravidla VS (typ dárce, účel daru, protiúčet, směr),
 * dárce podle účtu protistrany / nová karta, doplnění řádku deníku, opakovaný běh, ruční hodnota, jiná firma.
 */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { getRecord, inTenant, listRecords, runAction, saveRecord, type Ctx } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { gpcHeader, gpcLine } from "@/modules/bank/gpc";
import { importStatementsBulk } from "@/server/bank-import";
import { setCompanyExtension } from "@/server/company-modules";
import { companyExtensions, companyModules } from "@/server/modules";
import { accountIdentity, donorName } from "@/extensions/dary/process";
import type { AppSession } from "@/server/auth";

const client = createPrisma();
const run = Date.now().toString(36);
const c = (v: string) => BigInt(Math.round(Number(v) * 100));

describe("Dary – jméno a účet", () => {
  it("velká písmena, mezery, právní forma; účet s předčíslím, kódem banky i IBAN", () => {
    expect(donorName("  TICHY   PAVEL ")).toBe("Tichy Pavel");
    expect(donorName("ČUPR FRANTIŠEK")).toBe("Čupr František");
    expect(donorName("ALFA TRADE S.R.O.")).toBe("Alfa Trade s.r.o.");
    expect(donorName("Bc. Jakub Šváb")).toBe("Bc. Jakub Šváb");
    expect(donorName("Konečný,  Petr")).toBe("Konečný, Petr");
    expect(donorName("TICHY PAVEL", false)).toBe("TICHY PAVEL");
    const a = accountIdentity("131-4433000207/0100");
    expect(a).toEqual({ digits: "1314433000207", bank: "0100" });
    expect(accountIdentity("CZ6201000001314433000207")).toEqual(a);
    expect(accountIdentity("0000008436263561")).toEqual({ digits: "8436263561", bank: "" });
    expect(accountIdentity("nesmysl")).toBeNull();
  });
});

describe("Dary – zpracování bankovního deníku", () => {
  it("přejímací situace zadání", async () => {
    const P = (await provisionTenant(client, { code: `t-dar-${run}`, name: "DAR", adminEmail: `dar-${run}@test.local`, adminPassword: "heslo-12345", modules: ["gl", "bank", "ar", "gab"], company: { code: "N", name: "Nadace" } })).ctx;
    const b = String((await inTenant(P, (s) => s.save("sys.company", null, { code: "B", name: "Jiná firma" }), client)).id);
    expect(await setCompanyExtension(P, P.companyId!, "dary", true, "cs", client)).toBe(true);
    const ctxOf = async (companyId: string): Promise<Ctx> => ({ ...P, companyId, ...(await companyExtensions(P.tenantId, companyId, await companyModules(P.tenantId, companyId, ["gl", "bank", "ar", "gab"], client), client)) });
    const T = await ctxOf(P.companyId!);
    expect(T.extensions.has("dary")).toBe(true);
    const save = (o: string, d: Record<string, unknown>, id: string | null = null) => saveRecord(T, o, id, d, undefined, client);
    const rows = async (o: string, filter: Record<string, unknown> = {}) => (await listRecords(T, o, { filter, pageSize: 500 }, client)).rows;

    // účty, dimenze účelu daru, dárce z adresáře
    const acc: Record<string, string> = {};
    for (const n of ["911000", "911011", "911022", "518000", "549000"]) {
      const [have] = await rows("gl.account", { accountNum: n });
      acc[n] = String((have ?? (await save("gl.account", { accountNum: n, name: `Účet ${n}`, type: n.startsWith("9") ? "equity" : "expense" }))).id);
    }
    const [gl221] = await rows("gl.account", { accountNum: "221000" });
    const bank = await save("bank.account", { code: "BU", name: "Běžný", accountNum: "123456789/0100", glAccountId: gl221.id });
    const dims = await rows("gl.dimension");
    const free = [1, 2, 3, 4, 5, 6].filter((n) => !dims.some((d) => Number(d.position) === n));
    const par = dims.find((d) => d.source === "subject") ?? (await save("gl.dimension", { code: "PAR", name: "Partner", position: free.shift(), source: "subject" }));
    const dar = await save("gl.dimension", { code: "DAR", name: "Účel daru", position: free.shift() });
    for (const v of ["00", "01", "02", "03", "04"]) await save("gl.dimensionValue", { dimensionId: dar.id, code: v, name: `Účel ${v}` });
    const known = await save("gab.subject", { name: "Známá Dárkyně", type: "person" });
    await save("gab.bankAccount", { subjectId: known.id, accountNum: "5555/0300" });
    const knownCust = await save("ar.customer", { subjectId: known.id });

    await save("xdar.parameters", { purposeDimensionId: dar.id, incomingAccountId: acc["911000"] });
    const rule = (code: string, d: Record<string, unknown>) => save("xdar.rule", { code, name: code, source: "vs", start: 1, ...d });
    await rule("PO-IN", { length: 1, value: "4", direction: "in", partnerType: "organization", accountId: acc["911022"] });
    await rule("FO-IN", { length: 1, value: "5", direction: "in", partnerType: "person", accountId: acc["911011"] });
    await rule("PO-OUT", { length: 1, value: "7", direction: "out", partnerType: "organization", accountId: acc["518000"] });
    await rule("FO-OUT", { length: 1, value: "9", direction: "out", partnerType: "person", accountId: acc["549000"] });
    await rule("UCEL", { start: 2, length: 2, dimensionId: dar.id });

    // výpis: nová PO, známá FO, výdaje, DAR 00, neznámý DAR, krátký VS, nesoulad směru, bez VS
    const L = [
      { amount: "1000", vs: "402123", counter: "1111", bank: "0800", name: "ALFA TRADE S.R.O." },
      { amount: "500", vs: "501123", counter: "5555", bank: "0300", name: "ZNAMA DARKYNE" },
      { amount: "-300", vs: "703123", counter: "7777", bank: "0100", name: "Beta z.s." },
      { amount: "-200", vs: "904123", counter: "9999", bank: "2010", name: "NOVÁK JAN" },
      { amount: "100", vs: "500888", counter: "2222", bank: "0600", name: "Petr Malý" },
      { amount: "100", vs: "599888", counter: "3333", bank: "0600", name: "Eva Nová" },
      { amount: "100", vs: "51", counter: "4444", bank: "0600", name: "Jan Krátký" },
      { amount: "-100", vs: "401000", counter: "1111", bank: "0800", name: "ALFA TRADE S.R.O." },
      { amount: "250", vs: "", counter: "6666", bank: "5500", name: "Bez Symbolu" },
    ];
    const cents = L.map((l) => c(l.amount));
    const credit = cents.filter((x) => x > BigInt(0)).reduce((a, x) => a + x, BigInt(0));
    const debit = -cents.filter((x) => x < BigInt(0)).reduce((a, x) => a + x, BigInt(0));
    const body = [gpcHeader({ account: "123456789", name: "Nadace", num: "1", date: "2026-12-01", opening: BigInt(0), closing: credit - debit, debit, credit }), ...L.map((l, i) => gpcLine({ counter: l.counter, bank: l.bank, cents: cents[i], vs: l.vs, date: "2026-12-01", message: l.name }))].join("\r\n");
    const session = { ctx: T, lang: "cs", companies: [{ id: T.companyId!, code: "N", name: "Nadace" }], superUser: true, adminCompanyIds: [T.companyId!] } as unknown as AppSession;
    await importStatementsBulk(session, { name: "vypis.gpc", data: Buffer.from(body) });
    const [st] = await rows("bank.statement", { bankAccountId: bank.id });
    await runAction(T, "bank.statement", String(st.id), "createJournal", client);
    const journalId = String((await getRecord(T, "bank.statement", String(st.id), client))!.journalId);

    const out = await runAction(T, "gl.journal", journalId, "xdarProcess", client);
    expect(out && out.message).toContain("Zpracováno 9 plateb");
    const pays = async () => new Map((await rows("xdar.payment", { journalId })).map((p) => [String(p.vs ?? ""), p]));
    const lines = async () => new Map((await rows("gl.journalLine", { journalId })).map((l) => [String(l.vs ?? ""), l]));
    let p = await pays();
    let jl = await lines();
    const parF = `dim${par.position}`;
    const darF = `dim${dar.position}`;

    // 402123: nová PO s účtem, PARTNER, DAR 02, 911022
    const po = p.get("402123")!;
    expect([po.status, po.partnerType, po.purpose, po.accountId, po.newCustomer]).toEqual(["ok", "organization", "02", acc["911022"], true]);
    const poCust = (await getRecord(T, "ar.customer", String(po.customerId), client))!;
    const poSubj = (await getRecord(T, "gab.subject", String(poCust.subjectId), client))!;
    expect([poSubj.name, poSubj.type]).toEqual(["Alfa Trade s.r.o.", "organization"]);
    expect((await rows("gab.bankAccount", { subjectId: poSubj.id })).map((a) => a.accountNum)).toEqual(["1111/0800"]);
    expect([jl.get("402123")!.accountId, jl.get("402123")![darF], jl.get("402123")![parF]]).toEqual([acc["911022"], "02", poCust[parF]]);
    expect(poCust[parF]).toBeTruthy();

    // 501123: známá FO (párování výpisu ji dalo na saldo odběratele) → její karta, 911011 na HK, DAR 01
    const fo = p.get("501123")!;
    expect([fo.status, fo.customerId, fo.purpose, fo.newCustomer]).toEqual(["ok", knownCust.id, "01", false]);
    expect([jl.get("501123")!.accountType, jl.get("501123")!.accountId, jl.get("501123")!.customerId]).toEqual(["ledger", acc["911011"], null]);

    // výdaje: PO / DAR 03 a FO / DAR 04 s nastavenými protiúčty
    expect([p.get("703123")!.status, p.get("703123")!.partnerType, p.get("703123")!.purpose, jl.get("703123")!.accountId]).toEqual(["ok", "organization", "03", acc["518000"]]);
    expect([p.get("904123")!.status, p.get("904123")!.partnerType, p.get("904123")!.purpose, jl.get("904123")!.accountId]).toEqual(["ok", "person", "04", acc["549000"]]);
    const jan = (await getRecord(T, "ar.customer", String(p.get("904123")!.customerId), client))!;
    expect((await getRecord(T, "gab.subject", String(jan.subjectId), client))!.name).toBe("Novák Jan");

    // 500888 = DAR 00 v pořádku; 599888, 51 a nesoulad směru ke kontrole; bez VS ke kontrole, účet neroztříděných
    expect(p.get("500888")!.status).toBe("ok");
    expect([p.get("599888")!.status, p.get("599888")!.message]).toEqual(["check", "Neznámý kód 99 dimenze DAR"]);
    expect([p.get("51")!.status, p.get("51")!.message]).toEqual(["check", "Chybí účel daru (DAR)"]);
    expect(p.get("401000")!.status).toBe("check");
    expect(String(p.get("401000")!.message)).toContain("Kód 4 platí pro příchozí platby");
    // stejný účet jako 402123 → stejná karta
    expect(p.get("401000")!.customerId).toBe(po.customerId);
    expect([p.get("")!.status, jl.get("")!.accountId]).toEqual(["check", acc["911000"]]);

    // ruční hodnota se nepřepíše; opakovaný běh bez nových karet a plateb
    await save("gl.journalLine", { accountId: acc["911000"] }, String(jl.get("500888")!.id));
    const customers = (await rows("ar.customer")).length;
    await runAction(T, "gl.journal", journalId, "xdarProcess", client);
    p = await pays();
    jl = await lines();
    expect(p.size).toBe(9);
    expect((await rows("ar.customer")).length).toBe(customers);
    expect(jl.get("500888")!.accountId).toBe(acc["911000"]);
    expect([p.get("500888")!.status, p.get("500888")!.message]).toEqual(["check", "Ručně zadané protiúčet (911000) se nepřepsalo na 911011"]);
    expect(p.get("402123")!.status).toBe("ok");

    // nezařazené dary zaúčtovat bez kontroly: bez VS a s VS mimo schéma → Nezařazeno (911000), výdej dál ke kontrole
    const [par0] = await rows("xdar.parameters");
    await save("xdar.parameters", { postUnsorted: true }, String(par0.id));
    await runAction(T, "gl.journal", journalId, "xdarProcess", client);
    p = await pays();
    jl = await lines();
    expect([p.get("")!.status, jl.get("")!.accountId, p.get("")!.message]).toEqual(["unsorted", acc["911000"], "Chybí účel daru (DAR)"]);
    expect([p.get("599888")!.status, p.get("51")!.status, p.get("401000")!.status, p.get("500888")!.status]).toEqual(["unsorted", "unsorted", "check", "check"]);

    // jiná firma: rozšíření nemá — akce ani platby darů tam nejsou
    const B = await ctxOf(b);
    expect(B.extensions.has("dary")).toBe(false);
    await expect(listRecords(B, "xdar.payment", {}, client)).rejects.toThrow();
    await expect(runAction(B, "gl.journal", journalId, "xdarProcess", client)).rejects.toThrow();

    // ---- etapa 2: žádosti o dar (import z webového formuláře, párování, ruční připojení) ----
    const H = "ID žádosti;Datum a čas žádosti;Doklad;Typ dárce;Jméno;Příjmení;Název firmy nebo organizace;IČO;Ulice a číslo popisné;Obec;PSČ;E-mail;Částka;Měna;Četnost;Variabilní symbol;Číslo účtu odesílatele;Datum daru;Jméno na webu";
    const csv = (lines: string[]) => ({ name: "zadosti.csv", data: Buffer.from([H, ...lines].join("\r\n")) });
    const ROWS = [
      // A1: PO, VS i účet sedí na platbu 402123
      "A1;2026-11-28 10:00;potvrzení o daru;právnická osoba;;;ALFA TRADE S.R.O.;12345678;Hlavní 1;Praha;11000;;1000;CZK;jednorázově;402123;1111/0800;;ano",
      // A2: známá FO jen podle VS
      "A2;2026-11-28 11:00;potvrzení o daru;fyzická osoba;Známá;Dárkyně;;;Polní 2;Brno;60200;;500;CZK;jednorázově;501123;;;ne",
      // A3: VS ukazuje na 500888, účet na platbu 501123 → ke kontrole
      "A3;2026-11-28 12:00;potvrzení o daru;fyzická osoba;Petr;Malý;;;;Ostrava;;;100;CZK;jednorázově;500888;5555/0300;;ne",
      // A4: souhrnná (měsíčně) — platby přijdou až po importu
      "A4;2026-11-29 09:00;potvrzení o daru;fyzická osoba;Eva;Měsíční;;;;Plzeň;;;1000;CZK;měsíčně;1100000376;;;ano",
      // chyby: bez jména, duplicitní ID
      "A5;2026-11-29 10:00;potvrzení o daru;fyzická osoba;;;;;;;;;100;CZK;jednorázově;123;;;ne",
      "A1;2026-11-28 10:00;potvrzení o daru;právnická osoba;;;ALFA TRADE S.R.O.;12345678;Hlavní 1;Praha;11000;;1000;CZK;jednorázově;402123;1111/0800;;ano",
    ];
    const batch = await save("xdar.importBatch", {});
    const loaded = await runAction(T, "xdar.importBatch", String(batch.id), "load", client, csv(ROWS));
    expect(loaded && loaded.message).toBe("Nové 4, beze změny 0, změněné 0, chybné 2.");
    const il = await rows("xdar.importLine", { batchId: batch.id });
    expect(il.find((l) => l.rowNum === 6)!.message).toBe("chybí jméno nebo název dárce");
    expect(il.find((l) => l.rowNum === 7)!.message).toBe("stejná žádost už je na řádku 2");
    expect((await runAction(T, "xdar.importBatch", String(batch.id), "apply", client))!.message).toBe("Založeno 4 žádostí, aktualizováno 0.");
    const req = async () => new Map((await rows("xdar.request")).map((r) => [String(r.externalId), r]));
    let R = await req();
    expect([R.get("A1")!.donorName, R.get("A1")!.personType, R.get("A1")!.periodFrom, R.get("A4")!.kind, R.get("A1")!.showOnWeb]).toEqual(["Alfa Trade s.r.o.", "organization", "2026-11-21", "summary", true]);

    // opakovaný import: shodné přeskočí, změnu ukáže a zapíše jen s potvrzením
    const batch2 = await save("xdar.importBatch", {});
    await runAction(T, "xdar.importBatch", String(batch2.id), "load", client, csv([ROWS[0], ROWS[1].replace("Polní 2", "Polní 22")]));
    const il2 = await rows("xdar.importLine", { batchId: batch2.id });
    expect(il2.map((l) => l.status)).toEqual(["same", "changed"]);
    expect(il2[1].message).toBe("Ulice: Polní 2 → Polní 22");
    await runAction(T, "xdar.importBatch", String(batch2.id), "apply", client);
    expect((await req()).get("A2")!.street).toBe("Polní 2");
    const batch3 = await save("xdar.importBatch", {});
    await runAction(T, "xdar.importBatch", String(batch3.id), "load", client, csv([ROWS[1].replace("Polní 2", "Polní 22")]));
    const [ch] = await rows("xdar.importLine", { batchId: batch3.id });
    await save("xdar.importLine", { apply: true }, String(ch.id));
    await runAction(T, "xdar.importBatch", String(batch3.id), "apply", client);
    expect((await req()).get("A2")!.street).toBe("Polní 22");

    // párování: A1 a A2 spárované, A3 ke kontrole (VS ↔ účet), A4 čeká (platby ještě nejsou)
    for (const r of (await req()).values()) await runAction(T, "xdar.request", String(r.id), "match", client);
    R = await req();
    expect([R.get("A1")!.status, R.get("A1")!.matchedAmount, R.get("A1")!.customerId]).toEqual(["matched", "1000.00", po.customerId]);
    expect([R.get("A2")!.status, R.get("A2")!.customerId]).toEqual(["matched", knownCust.id]);
    expect(R.get("A3")!.status).toBe("review");
    expect(String(R.get("A3")!.message)).toContain("VS ukazuje na platbu 2026-12-01 100.00, účet na 2026-12-01 500.00");
    expect(R.get("A4")!.status).toBe("waiting");
    // karta dárce doplněná z žádosti (adresa, IČO)
    const alfa = (await getRecord(T, "gab.subject", String(poCust.subjectId), client))!;
    expect(alfa.regNo).toBe("12345678");
    expect((await rows("gab.address", { subjectId: alfa.id })).map((a) => a.city)).toEqual(["Praha"]);

    // VS z webového formuláře (110…): účel 00, obecné pravidlo 2.–3. znaku se už nepoužije
    await rule("WEB", { length: 3, value: "110", direction: "in", dimensionId: dar.id, dimValue: "00", stop: true, priority: 1 });
    // banka až po importu: dvě platby měsíčního dárce → souhrnná žádost 1 500 Kč
    const L2 = [
      { amount: "1000", vs: "1100000376", counter: "8888", bank: "0100", name: "EVA MESICNI" },
      { amount: "500", vs: "1100000376", counter: "8888", bank: "0100", name: "EVA MESICNI" },
    ];
    const c2 = L2.map((l) => c(l.amount));
    const sum2 = c2.reduce((a2, x) => a2 + x, BigInt(0));
    const body2 = [gpcHeader({ account: "123456789", name: "Nadace", num: "2", date: "2026-12-02", opening: credit - debit, closing: credit - debit + sum2, debit: BigInt(0), credit: sum2 }), ...L2.map((l, i) => gpcLine({ counter: l.counter, bank: l.bank, cents: c2[i], vs: l.vs, date: "2026-12-02", message: l.name }))].join("\r\n");
    await importStatementsBulk(session, { name: "vypis2.gpc", data: Buffer.from(body2) });
    const st2 = (await rows("bank.statement", { bankAccountId: bank.id })).find((x) => x.statementNum === "002")!;
    await runAction(T, "bank.statement", String(st2.id), "createJournal", client);
    await runAction(T, "gl.journal", String((await getRecord(T, "bank.statement", String(st2.id), client))!.journalId), "xdarProcess", client);
    const web = (await rows("xdar.payment", { vs: "1100000376" })).map((x) => [x.status, x.purpose]);
    expect(web).toEqual([["ok", "00"], ["ok", "00"]]);
    await runAction(T, "xdar.request", String(R.get("A4")!.id), "match", client);
    const a4 = (await req()).get("A4")!;
    expect([a4.status, a4.matchedAmount]).toEqual(["matched", "1500.00"]);
    expect((await rows("xdar.requestPayment", { requestId: a4.id })).map((l) => l.amount).sort()).toEqual(["1000.00", "500.00"]);
    // opakované párování nic nezdvojí
    await runAction(T, "xdar.request", String(a4.id), "match", client);
    expect((await rows("xdar.requestPayment", { requestId: a4.id })).length).toBe(2);

    // ruční připojení k žádosti ke kontrole: kdo a kdy; platba jiné žádosti nejde
    const a3 = R.get("A3")!;
    const pay500888 = p.get("500888")!;
    await save("xdar.requestPayment", { requestId: a3.id, paymentId: pay500888.id, reason: "Ověřeno telefonem" });
    const [man] = await rows("xdar.requestPayment", { requestId: a3.id });
    expect([man.manual, man.amount, man.reason, !!man.linkedAt]).toEqual([true, "100.00", "Ověřeno telefonem", true]);
    expect((await req()).get("A3")!.status).toBe("matched");
    await expect(save("xdar.requestPayment", { requestId: R.get("A2")!.id, paymentId: pay500888.id })).rejects.toThrow();
    // storno uvolní platby
    await runAction(T, "xdar.request", String(a3.id), "cancel", client);
    expect([(await req()).get("A3")!.status, (await rows("xdar.requestPayment", { requestId: a3.id })).length]).toEqual(["cancelled", 0]);
  });
});
