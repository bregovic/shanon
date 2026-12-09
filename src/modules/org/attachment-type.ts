/**
 * Typy příloh organizace (Faktura, Smlouva, Zdravotní dokument…) a jejich metadata (údaje, které se u dokumentu
 * daného typu evidují: smluvní strana, platnost do…). Typ se volí u přílohy kteréhokoli záznamu (DocuRef `docType`
 * = kód typu) i u dokumentu v DMS; podle metadat se v DMS hledá.
 */
import { Edts, defineEnum, enumEdt, refEdt } from "@/core/edt";
import type { DataApi } from "@/core/module";
import { defineObject } from "@/core/object";

export const MetaKind = defineEnum({
  id: "OrgMetaKind",
  label: "@ORG:MetaKind",
  values: [
    { value: "text", label: "@ORG:MetaText" },
    { value: "number", label: "@ORG:MetaNumber" },
    { value: "date", label: "@ORG:MetaDate" },
    { value: "bool", label: "@ORG:MetaBool" },
  ],
});

export const attachmentType = defineObject({
  id: "org.attachmentType",
  table: "org_attachment_type",
  label: "@ORG:AttachmentType",
  labelPlural: "@ORG:AttachmentTypes",
  scope: "company",
  shareable: true,
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    description: { edt: Edts.Description },
    sortOrder: { edt: Edts.SortOrder },
    blocked: { edt: Edts.NoYes, label: "@GL:Blocked" },
  },
  titleField: "code",
  list: ["code", "name", "description", "sortOrder", "blocked"],
  form: [{ label: "@SYS:General", fields: ["code", "name", "description", "sortOrder", "blocked"] }],
  unique: [["code"]],
  defaultSort: { field: "sortOrder", dir: "asc" },
  lines: [{ object: "org.attachmentTypeField", field: "typeId", label: "@ORG:MetaFields", inline: true, columns: ["sortOrder", "code", "name", "kind", "mandatory"] }],
});

export const attachmentTypeField = defineObject({
  id: "org.attachmentTypeField",
  table: "org_attachment_type_field",
  label: "@ORG:MetaField",
  labelPlural: "@ORG:MetaFields",
  scope: "company",
  shareable: true,
  fields: {
    typeId: { edt: refEdt("org.attachmentType", "@ORG:AttachmentType"), mandatory: true },
    sortOrder: { edt: Edts.SortOrder },
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    kind: { edt: enumEdt(MetaKind), mandatory: true, default: "text" },
    mandatory: { edt: Edts.NoYes, label: "@ORG:MetaMandatory" },
  },
  titleField: "name",
  list: ["typeId", "sortOrder", "code", "name", "kind", "mandatory"],
  form: [{ label: "@SYS:General", fields: ["typeId", "sortOrder", "code", "name", "kind", "mandatory"] }],
  unique: [["typeId", "code"]],
  defaultSort: { field: "sortOrder", dir: "asc" },
});

/** Kódy typů příloh firmy (platné hodnoty `docType` přílohy). */
export async function attachmentTypeCodes(data: DataApi): Promise<Set<string>> {
  try {
    return new Set((await data.find("org.attachmentType", { blocked: false })).map((t) => String(t.code)));
  } catch {
    return new Set(); // modul Organizace není zapnutý
  }
}

/** Výchozí typy příloh a jejich metadata (jen chybějící typy; úpravy organizace zůstanou). */
const DEFAULT_TYPES: { code: string; name: string; fields: [string, string, "text" | "number" | "date" | "bool"][] }[] = [
  { code: "FAKTURA", name: "Faktura", fields: [["CISLO", "Číslo dokladu", "text"], ["PARTNER", "Odběratel / dodavatel", "text"], ["CASTKA", "Částka", "number"], ["SPLATNOST", "Splatnost", "date"]] },
  { code: "SMLOUVA", name: "Smlouva", fields: [["CISLO", "Číslo smlouvy", "text"], ["STRANA", "Smluvní strana", "text"], ["OD", "Platnost od", "date"], ["DO", "Platnost do", "date"]] },
  { code: "DAR", name: "Darovací smlouva", fields: [["OBDAROVANY", "Dárce / obdarovaný", "text"], ["CASTKA", "Částka", "number"], ["DATUM", "Datum daru", "date"]] },
  { code: "ZDRAVI", name: "Zdravotní dokument", fields: [["OSOBA", "Osoba", "text"], ["LEKAR", "Lékař / zařízení", "text"], ["DATUM", "Datum vyšetření", "date"]] },
  { code: "SKEN", name: "Sken dokladu", fields: [] },
  { code: "OSTATNI", name: "Ostatní", fields: [] },
];

export async function attachmentTypeSetup(data: DataApi) {
  if (!data.companyId) return;
  const have = new Set((await data.find("org.attachmentType", {})).map((t) => String(t.code)));
  let order = 10;
  for (const t of DEFAULT_TYPES) {
    order += 10;
    if (have.has(t.code)) continue;
    const made = await data.create("org.attachmentType", { code: t.code, name: t.name, sortOrder: order });
    let n = 0;
    for (const [code, name, kind] of t.fields) await data.create("org.attachmentTypeField", { typeId: made.id, sortOrder: (n += 10), code, name, kind });
  }
}

export const attachmentTypeLabels = {
  cs: {
    AttachmentType: "Typ přílohy",
    AttachmentTypes: "Typy příloh",
    MetaField: "Údaj dokumentu",
    MetaFields: "Metadata",
    MetaKind: "Druh údaje",
    MetaText: "Text",
    MetaNumber: "Číslo",
    MetaDate: "Datum",
    MetaBool: "Ano / ne",
    MetaMandatory: "Povinný",
    AttachmentSetup: "Přílohy a dokumenty",
  },
  en: {
    AttachmentType: "Attachment type",
    AttachmentTypes: "Attachment types",
    MetaField: "Document detail",
    MetaFields: "Metadata",
    MetaKind: "Detail type",
    MetaText: "Text",
    MetaNumber: "Number",
    MetaDate: "Date",
    MetaBool: "Yes / no",
    MetaMandatory: "Mandatory",
    AttachmentSetup: "Attachments and documents",
  },
};
