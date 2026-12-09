/**
 * Dokumenty (DMS): výchozí složky a typy příloh, strom (cesta, úroveň, limit úrovní, přejmenování), vlastní dokument
 * se souborem, metadata podle typu (kontrola, text pro hledání), přílohy dokladů v DMS (pravidlo s podmínkou, typ
 * přílohy oběma směry, smazání přílohy u dokladu = dokument zmizí, dávka dožene import).
 */
import { afterAll, describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { deleteRecord, inTenant, listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { addFile, deleteDocuRef, listDocuRefs, setDocuRefType, setImage } from "@/server/docuref";
import { syncFiles } from "@/modules/dms/sync";

const client = createPrisma();
const run = Date.now().toString(36);
afterAll(() => client.$disconnect());

describe("dokumenty (DMS)", () => {
  it("složky, vlastní dokument s metadaty, přílohy faktur a darů", async () => {
    const T = (await provisionTenant(client, { code: `t-dms-${run}`, name: "Dms", adminEmail: `dms-${run}@test.local`, adminPassword: "heslo-12345", modules: ["ar", "ap", "dms"], company: { code: "D", name: "D" } })).ctx;
    const rows = async (o: string, filters?: Record<string, string>) => (await listRecords(T, o, { pageSize: 500, filters }, client)).rows;

    // výchozí nastavení: typy příloh v Organizaci, úrovně a složky s pravidly
    const types = await rows("org.attachmentType");
    expect(types.map((t) => t.code)).toEqual(expect.arrayContaining(["FAKTURA", "SMLOUVA", "ZDRAVI", "DAR"]));
    const folders = await rows("dms.folder");
    const byPath = new Map(folders.map((f) => [String(f.path), f]));
    expect([...byPath.keys()]).toEqual(expect.arrayContaining(["SMLOUVY", "ZDRAVI", "FAKTURY", "FAKTURY.VYDANE", "FAKTURY.PRIJATE", "DARY"]));
    expect(byPath.get("FAKTURY.PRIJATE")?.level).toBe(2);
    expect(byPath.get("FAKTURY.PRIJATE")?.levelName).toBe("Podkategorie");

    // strom: podsložka, limit 3 úrovní, přejmenování kódu přepočte cestu podsložek
    const najem = await saveRecord(T, "dms.folder", null, { parentId: byPath.get("SMLOUVY")!.id, code: "NAJEM", name: "Nájem" }, undefined, client);
    const byt = await saveRecord(T, "dms.folder", null, { parentId: najem.id, code: "BYT", name: "Byt" }, undefined, client);
    expect(byt.path).toBe("SMLOUVY.NAJEM.BYT");
    await expect(saveRecord(T, "dms.folder", null, { parentId: byt.id, code: "X", name: "Příliš hluboko" }, undefined, client)).rejects.toThrow();
    await expect(saveRecord(T, "dms.folder", String(najem.id), { parentId: byt.id }, Number(najem.version), client)).rejects.toThrow();
    const smlouvy = byPath.get("SMLOUVY")!;
    await saveRecord(T, "dms.folder", String(smlouvy.id), { code: "SML" }, Number(smlouvy.version), client);
    expect((await rows("dms.folder", { name: "Byt" }))[0].path).toBe("SML.NAJEM.BYT");

    // vlastní dokument: typ ze složky, řádky metadat podle typu, soubor v poli (název, velikost, kdo, kdy)
    const doc = await saveRecord(T, "dms.document", null, { name: "Nájemní smlouva", folderId: byt.id }, undefined, client);
    const smlouva = types.find((t) => t.code === "SMLOUVA")!;
    expect(doc.typeId).toBe(smlouva.id);
    expect(doc.docNum).toMatch(/^DMS/);
    const values = await rows("dms.documentValue", { documentId: String(doc.docNum) });
    expect(values.length).toBe(4);
    await setImage(T, "dms.document", String(doc.id), "fileId", { name: "najem.pdf", type: "application/pdf", data: Buffer.from("%PDF-1.4 najem") }, client);
    let d = (await rows("dms.document", { docNum: String(doc.docNum) }))[0];
    expect([d.fileName, d.mime, d.size, d.addedBy]).toEqual(["najem.pdf", "application/pdf", 14, T.userId]);

    // metadata: kontrola podle druhu údaje, text pro hledání
    const fields = new Map((await rows("org.attachmentTypeField", { typeId: "SMLOUVA" })).map((f) => [String(f.code), f]));
    const val = (code: string) => values.find((v) => v.fieldId === fields.get(code)!.id)!;
    await expect(saveRecord(T, "dms.documentValue", String(val("DO").id), { value: "zítra" }, Number(val("DO").version), client)).rejects.toThrow();
    await saveRecord(T, "dms.documentValue", String(val("DO").id), { value: "31.12.2027" }, Number(val("DO").version), client);
    await saveRecord(T, "dms.documentValue", String(val("STRANA").id), { value: "Jan Novák" }, Number(val("STRANA").version), client);
    d = (await rows("dms.document", { docNum: String(doc.docNum) }))[0];
    expect(d.metaText).toBe("Smluvní strana: Jan Novák · Platnost do: 31.12.2027");
    expect((await rows("dms.document", { metaText: "*novák*" })).map((x) => x.id)).toEqual([doc.id]);
    // strom filtruje složku i podsložky
    expect((await rows("dms.document", { folderId: "SML, SML.*" })).map((x) => x.id)).toEqual([doc.id]);

    // přílohy dokladů: sken přijaté faktury → Přijaté faktury, dar → Poskytnuté dary (pravidlo s podmínkou má přednost)
    const vs = await saveRecord(T, "gab.subject", null, { name: "Dodavatel" }, undefined, client);
    const vendor = await saveRecord(T, "ap.vendor", null, { subjectId: vs.id, groupId: (await rows("ap.group"))[0].id }, undefined, client);
    const inv = await saveRecord(T, "ap.invoice", null, { vendorId: vendor.id, invoiceDate: "2026-11-15", externalNum: "DF-1" }, undefined, client);
    const gift = await saveRecord(T, "ap.invoice", null, { vendorId: vendor.id, invoiceDate: "2026-11-16", externalNum: "DAR-1", docType: "donation" }, undefined, client);
    const scan = await addFile(T, "ap.invoice", String(inv.id), { name: "sken.pdf", type: "application/pdf", data: Buffer.from("%PDF sken") }, client);
    await addFile(T, "ap.invoice", String(gift.id), { name: "darovaci.pdf", type: "application/pdf", data: Buffer.from("%PDF dar") }, client);
    const linked = await rows("dms.document", { linked: "ano" });
    const folderOf = (name: string) => linked.find((x) => x.fileName === name)?._titles as Record<string, string> | undefined;
    expect(folderOf("sken.pdf")?.folderId).toContain("FAKTURY.PRIJATE");
    expect(folderOf("darovaci.pdf")?.folderId).toContain("DARY");
    const scanDoc = linked.find((x) => x.fileName === "sken.pdf")!;
    expect(scanDoc.sourceObject).toBe("ap.invoice");
    expect(scanDoc.typeId).toBe(types.find((t) => t.code === "FAKTURA")!.id);
    // údaje z faktury: protistrana, metadata podle kódu (PARTNER, CISLO), text Údaje dokladu i ve sloupci Metadata
    expect(scanDoc.counterparty).toContain("Dodavatel");
    expect(String(scanDoc.sourceInfo)).toContain("DF-1");
    expect(String(scanDoc.metaText)).toContain("DF-1");
    const scanVals = async () => new Map((await rows("dms.documentValue", { documentId: String(scanDoc.docNum) })).map((v) => [String((v._titles as Record<string, string>).fieldId), v]));
    let sv = await scanVals();
    expect(sv.get("Číslo dokladu")?.value).toBe("DF-1");
    expect(sv.get("Odběratel / dodavatel")?.value).toContain("Dodavatel");
    expect((await rows("dms.document", { counterparty: "*dodavatel*", linked: "ano" })).length).toBe(2);
    // ručně změněná hodnota zůstane, ostatní se po změně faktury obnoví (dávka)
    const partnerRow = sv.get("Odběratel / dodavatel")!;
    await saveRecord(T, "dms.documentValue", String(partnerRow.id), { value: "Pojišťovna ručně" }, Number(partnerRow.version), client);
    const invRec = (await rows("ap.invoice", { externalNum: "DF-1" }))[0];
    await saveRecord(T, "ap.invoice", String(inv.id), { externalNum: "DF-1B" }, Number(invRec.version), client);
    await inTenant(T, (s) => syncFiles(s.sys().api()), client);
    sv = await scanVals();
    expect(sv.get("Číslo dokladu")?.value).toBe("DF-1B");
    expect(sv.get("Odběratel / dodavatel")?.value).toBe("Pojišťovna ručně");
    expect(String((await rows("dms.document", { fileName: "sken.pdf" }))[0].metaText)).toContain("DF-1B");
    // pole agend jsou nastavitelná: výchozí sada pro faktury, smlouvy a pokladní doklady
    expect((await rows("dms.sourceField")).map((x) => x.sourceObject)).toEqual(expect.arrayContaining(["ap.invoice", "ar.invoice", "ar.agreement", "cash.voucher"]));

    // smazat jde jen u dokladu
    await expect(deleteRecord(T, "dms.document", String(scanDoc.id), client)).rejects.toThrow();

    // typ oběma směry: v DMS → druh přílohy u dokladu; u dokladu → typ v DMS
    const scanNow = (await rows("dms.document", { fileName: "sken.pdf" }))[0];
    await saveRecord(T, "dms.document", String(scanDoc.id), { typeId: types.find((t) => t.code === "SKEN")!.id }, Number(scanNow.version), client);
    expect((await listDocuRefs(T, "ap.invoice", String(inv.id), client)).find((x) => x.id === scan)?.docType).toBe("SKEN");
    await setDocuRefType(T, scan, "FAKTURA", client);
    expect((await rows("dms.document", { fileName: "sken.pdf" }))[0].typeId).toBe(types.find((t) => t.code === "FAKTURA")!.id);

    // smazání přílohy u dokladu = dokument zmizí
    await deleteDocuRef(T, scan, client);
    expect(await rows("dms.document", { fileName: "sken.pdf" })).toEqual([]);

    // hromadná cesta mimo nahrání (import, zalistování) → dožene dávka
    await addFile(T, "ap.invoice", String(inv.id), { name: "druhy.pdf", type: "application/pdf", data: Buffer.from("%PDF 2") }, client);
    // kopie příloh při zalistování jde mimo okamžitou evidenci (dar dostane kopii souboru faktury)
    await inTenant(T, (s) => s.sys().api().copyAttachments!("ap.invoice", String(inv.id), "ap.invoice", String(gift.id)), client);
    expect((await rows("dms.document", { fileName: "druhy.pdf" })).length).toBe(1);
    const r = await inTenant(T, (s) => syncFiles(s.sys().api()), client);
    expect(r.created).toBe(1);
    const copies = await rows("dms.document", { fileName: "druhy.pdf" });
    expect(copies.map((x) => (x._titles as Record<string, string>).folderId.split(" ")[0]).sort()).toEqual(["DARY", "FAKTURY.PRIJATE"]);
    // druhý běh nic nezakládá
    expect((await inTenant(T, (s) => syncFiles(s.sys().api()), client)).created).toBe(0);

    // složka s dokumenty nejde smazat
    await expect(deleteRecord(T, "dms.folder", String(byt.id), client)).rejects.toThrow();
  }, 120000);
});
