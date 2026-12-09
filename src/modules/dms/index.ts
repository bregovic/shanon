/**
 * Dokumenty (DMS): složky ve stromu s vlastními úrovněmi, dokumenty se souborem, typem přílohy organizace
 * a metadaty podle typu. Do DMS se samy zaevidují i přílohy agend (sken přijaté faktury, vystavená faktura…),
 * které míří do složky s pravidlem (agenda + podmínka) — soubor zůstává u dokladu, DMS na něj jen odkazuje.
 * Logika v handlers.ts (složky, dokumenty) a sync.ts (evidence příloh agend).
 */
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { defineModule } from "@/core/module";
import { defineObject } from "@/core/object";
import { dmsSetup, syncFiles } from "./sync";

const Str = (id: string, label: string, maxLength: number) => defineEdt({ id, kind: "string", label, maxLength, transform: "trim" });
const FolderCode = defineEdt({ id: "DmsFolderCode", kind: "string", label: "@SYS:Code", maxLength: 20, pattern: /^[A-Za-z0-9_-]+$/, patternMessage: "@DMS:FolderCodeHelp", transform: "upper" });
const FolderPath = Str("DmsFolderPath", "@DMS:Path", 200);
const FileName = Str("DmsFileName", "@DMS:FileName", 255);
const Mime = Str("DmsMime", "@DMS:Mime", 120);
const FileRef = Str("DmsFileRef", "@DMS:File", 36);
const SourceId = Str("DmsSourceId", "@DMS:SourceId", 36);
const SourceTitle = Str("DmsSourceTitle", "@DMS:Source", 200);
const Condition = Str("DmsCondition", "@DMS:SourceCondition", 500);
const MetaValue = Str("DmsMetaValue", "@DMS:Value", 255);
const MetaText = Str("DmsMetaText", "@DMS:Metadata", 2000);

/** Agendy, jejichž přílohy jdou do složky (hodnoty doplní registr: všechny objekty kromě systémových). */
export const DmsSourceObject = defineEnum({ id: "DmsSourceObject", label: "@DMS:SourceObject", values: [] });

/**
 * Pole agendy (hodnoty = názvy polí všech objektů, nabídka podle zvolené agendy — `DMS_FIELDS` doplní registr).
 * Popisek = popisek pole prvního objektu s tímto názvem.
 */
export const DmsSourceField = defineEnum({ id: "DmsSourceField", label: "@DMS:SourceField", values: [] });
export const DMS_FIELDS: Record<string, string[]> = {};

/** Kam jde hodnota pole dokladu: jen do údajů dokladu (hledání), do metadat podle kódu, do sloupce Protistrana. */
export const DmsTarget = defineEnum({
  id: "DmsTarget",
  label: "@DMS:Target",
  values: [
    { value: "info", label: "@DMS:TargetInfo" },
    { value: "meta", label: "@DMS:TargetMeta" },
    { value: "counterparty", label: "@DMS:TargetCounterparty" },
  ],
});

/**
 * Zajímavá pole agend: co se z dokladu (faktura, smlouva, pokladní doklad…) přenese k jeho přílohám v DMS —
 * protistrana (pojišťovna), číslo, částka, splatnost. Údaje se obnoví i po změně dokladu (dávka).
 */
export const sourceField = defineObject({
  id: "dms.sourceField",
  table: "dms_source_field",
  label: "@DMS:SourceFieldRow",
  labelPlural: "@DMS:SourceFields",
  scope: "company",
  shareable: true,
  fields: {
    sourceObject: { edt: enumEdt(DmsSourceObject), mandatory: true },
    field: { edt: enumEdt(DmsSourceField), mandatory: true, optionsBy: { field: "sourceObject", values: DMS_FIELDS } },
    target: { edt: enumEdt(DmsTarget), mandatory: true, default: "info" },
    metaCode: { edt: Edts.Code, label: "@DMS:MetaCode", help: "@DMS:MetaCodeHelp", visibleWhen: { field: "target", in: ["meta"] } },
    sortOrder: { edt: Edts.SortOrder },
    blocked: { edt: Edts.NoYes, label: "@GL:Blocked" },
  },
  titleField: "field",
  list: ["sourceObject", "sortOrder", "field", "target", "metaCode", "blocked"],
  form: [{ label: "@SYS:General", fields: ["sourceObject", "field", "target", "metaCode", "sortOrder", "blocked"] }],
  unique: [["sourceObject", "field", "target"]],
  defaultSort: { field: "sourceObject", dir: "asc" },
});

/** Úrovně složek (1 = kategorie, 2 = podkategorie…); počet úrovní = nejhlubší povolená složka. */
export const folderLevel = defineObject({
  id: "dms.folderLevel",
  table: "dms_folder_level",
  label: "@DMS:Level",
  labelPlural: "@DMS:Levels",
  scope: "company",
  shareable: true,
  fields: {
    position: { edt: Edts.Int, label: "@DMS:LevelNo", mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
  },
  titleField: "name",
  list: ["position", "name"],
  form: [{ label: "@SYS:General", fields: ["position", "name"] }],
  unique: [["position"]],
  defaultSort: { field: "position", dir: "asc" },
});

/** Složka ve stromu: úroveň = nadřazená + 1, cesta z kódů (SMLOUVY.NAJEM). */
export const folder = defineObject({
  id: "dms.folder",
  table: "dms_folder",
  label: "@DMS:Folder",
  labelPlural: "@DMS:Folders",
  scope: "company",
  fields: {
    parentId: { edt: refEdt("dms.folder", "@DMS:Parent") },
    code: { edt: FolderCode, mandatory: true },
    path: { edt: FolderPath, readOnly: true },
    name: { edt: Edts.Name, mandatory: true },
    level: { edt: Edts.Int, label: "@DMS:LevelNo", readOnly: true },
    levelName: { edt: Edts.Name, label: "@DMS:Level", readOnly: true },
    typeId: { edt: refEdt("org.attachmentType", "@DMS:DefaultType"), help: "@DMS:DefaultTypeHelp" },
    sortOrder: { edt: Edts.SortOrder },
    description: { edt: Edts.Description },
    sourceObject: { edt: enumEdt(DmsSourceObject), help: "@DMS:SourceObjectHelp" },
    sourceCondition: { edt: Condition, help: "@DMS:SourceConditionHelp" },
    blocked: { edt: Edts.NoYes, label: "@GL:Blocked" },
  },
  titleField: "path",
  list: ["path", "name", "levelName", "typeId", "sourceObject", "sourceCondition", "blocked"],
  form: [
    { label: "@DMS:Folder", fields: ["parentId", "code", "name", "path", "level", "levelName", "sortOrder", "description", "blocked"] },
    { label: "@DMS:Rules", fields: ["typeId", "sourceObject", "sourceCondition"] },
  ],
  unique: [["path"]],
  indexes: [["parentId"]],
  defaultSort: { field: "path", dir: "asc" },
  lines: [
    { object: "dms.folder", field: "parentId", label: "@DMS:Subfolders", owned: false },
    { object: "dms.document", field: "folderId", label: "@DMS:Documents", owned: false },
  ],
});

/**
 * Dokument = jeden soubor: vlastní (nahraný v DMS, pole `fileId`) nebo příloha agendy (`sourceFileId`, soubor
 * zůstává u dokladu a otevírá se s právem na doklad). Přehled: kdy a kdo vložil, typ, název souboru.
 */
export const document = defineObject({
  id: "dms.document",
  table: "dms_document",
  label: "@DMS:Document",
  labelPlural: "@DMS:Documents",
  scope: "company",
  dataKind: "trans",
  fields: {
    docNum: { edt: Edts.Code, label: "@DMS:DocNum", readOnly: true },
    name: { edt: Edts.Name, mandatory: true },
    folderId: { edt: refEdt("dms.folder", "@DMS:Folder") },
    typeId: { edt: refEdt("org.attachmentType", "@ORG:AttachmentType") },
    docDate: { edt: Edts.TransDate, label: "@DMS:DocDate" },
    description: { edt: Edts.Notes },
    fileId: {
      edt: FileRef,
      file: { name: "fileName", mime: "mime", size: "size", at: "addedAt", by: "addedBy" },
      visibleWhen: { field: "linked", in: [false, null] },
    },
    sourceFileId: { edt: FileRef, label: "@DMS:File", readOnly: true, file: {}, visibleWhen: { field: "linked", in: [true] } },
    /** příloha dokladu (ne vlastní soubor DMS) */
    linked: { edt: Edts.NoYes, label: "@DMS:Linked", readOnly: true },
    fileName: { edt: FileName, readOnly: true },
    mime: { edt: Mime, readOnly: true },
    size: { edt: Edts.Int, label: "@DMS:Size", readOnly: true },
    addedAt: { edt: Edts.DateTime, label: "@DMS:AddedAt", readOnly: true },
    addedBy: { edt: Edts.User, label: "@DMS:AddedBy", readOnly: true },
    sourceObject: { edt: enumEdt(DmsSourceObject), readOnly: true },
    sourceId: { edt: SourceId, readOnly: true },
    sourceTitle: { edt: SourceTitle, readOnly: true, linkTo: { objectField: "sourceObject", idField: "sourceId" } },
    counterparty: { edt: Edts.Name, label: "@DMS:Counterparty" },
    sourceInfo: { edt: MetaText, label: "@DMS:SourceInfo", readOnly: true },
    metaText: { edt: MetaText, readOnly: true },
  },
  titleField: "docNum",
  list: ["docNum", "addedAt", "addedBy", "typeId", "fileName", "name", "counterparty", "folderId", "sourceObject", "sourceTitle", "docDate", "metaText"],
  form: [
    { label: "@DMS:Document", fields: ["docNum", "name", "counterparty", "folderId", "typeId", "docDate", "description"] },
    { label: "@DMS:File", fields: ["fileId", "sourceFileId", "fileName", "mime", "size", "addedAt", "addedBy"] },
    { label: "@DMS:Source", fields: ["sourceObject", "sourceTitle", "sourceInfo"], visibleWhen: { field: "linked", in: [true] } },
  ],
  numberSeq: { field: "docNum", seq: "DMSDOC" },
  indexes: [["folderId"], ["sourceFileId"], ["sourceObject", "sourceId"], ["addedAt"]],
  defaultSort: { field: "addedAt", dir: "desc" },
  tree: { field: "folderId" },
  fileDrop: { field: "fileId", nameField: "name" },
  lines: [{ object: "dms.documentValue", field: "documentId", label: "@DMS:Metadata", inline: true, columns: ["fieldId", "value"], inherit: { typeId: "typeId" } }],
  actions: [{ id: "refreshSource", label: "@DMS:RefreshSource", bulk: true, group: "more", when: { field: "linked", equals: true } }],
});

/** Hodnota metadat dokumentu (údaj typu přílohy) — v seznamu se dá hledat napříč dokumenty. */
export const documentValue = defineObject({
  id: "dms.documentValue",
  table: "dms_document_value",
  label: "@DMS:Value",
  labelPlural: "@DMS:Values",
  scope: "company",
  fields: {
    documentId: { edt: refEdt("dms.document", "@DMS:Document"), mandatory: true },
    typeId: { edt: refEdt("org.attachmentType", "@ORG:AttachmentType"), readOnly: true },
    fieldId: { edt: refEdt("org.attachmentTypeField", "@ORG:MetaField"), mandatory: true, lookupFilter: { typeId: "typeId" } },
    value: { edt: MetaValue },
    /** poslední hodnota převzatá z dokladu — ručně změněnou hodnotu obnova z dokladu nepřepíše */
    autoValue: { edt: MetaValue, label: "@DMS:AutoValue", readOnly: true },
  },
  titleField: "value",
  list: ["documentId", "typeId", "fieldId", "value"],
  form: [{ label: "@SYS:General", fields: ["documentId", "fieldId", "value"] }],
  unique: [["documentId", "fieldId"]],
  indexes: [["fieldId", "value"]],
  defaultSort: { field: "documentId", dir: "desc" },
});

export default defineModule({
  id: "dms",
  label: "@DMS:Module",
  description: "@DMS:ModuleDesc",
  icon: "DocumentFolder",
  dependsOn: ["org"],
  enums: [DmsSourceObject, DmsSourceField, DmsTarget],
  objects: [folderLevel, folder, document, documentValue, sourceField],
  numberSeqs: [{ code: "DMSDOC", name: "@DMS:Documents", format: "DMS{YY}{#####}", usedFor: "dms.document" }],
  setup: dmsSetup,
  onFiles: async (data, ids) => {
    await syncFiles(data, ids);
  },
  jobs: [
    {
      id: "dms.syncFiles",
      label: "@DMS:JobSync",
      default: { recurrence: "minutes", every: 10 },
      async run(ctx) {
        const r = await syncFiles(ctx.data);
        return ctx.t("@DMS:SyncDone", { created: String(r.created), removed: String(r.removed), updated: String(r.updated) });
      },
    },
  ],
  menu: [
    { label: "@DMS:Module", items: [{ object: "dms.document" }, { object: "dms.documentValue" }] },
    { label: "@SYS:Setup", kind: "setup", items: [{ object: "dms.folder" }, { object: "dms.folderLevel" }, { object: "dms.sourceField" }, { object: "org.attachmentType" }] },
  ],
  labels: {
    cs: {
      Module: "Dokumenty",
      SourceField: "Pole dokladu",
      SourceFieldRow: "Pole agendy pro metadata",
      SourceFields: "Pole agend pro metadata",
      Target: "Kam",
      TargetInfo: "Údaje dokladu (hledání)",
      TargetMeta: "Metadata podle kódu",
      TargetCounterparty: "Protistrana",
      MetaCode: "Kód údaje",
      MetaCodeHelp: "Kód údaje v metadatech typu přílohy (např. PARTNER, CISLO, CASTKA). Typ bez tohoto údaje hodnotu dostane jen do údajů dokladu.",
      Counterparty: "Protistrana",
      SourceInfo: "Údaje dokladu",
      AutoValue: "Hodnota z dokladu",
      RefreshSource: "Obnovit údaje z dokladu",
      SourceRefreshed: "Obnoveno dokumentů: {n}.",
      ModuleDesc: "Dokumenty a smlouvy ve složkách, typy a metadata, hledání; i skeny faktur a přílohy dokladů.",
      Folder: "Složka",
      Folders: "Složky",
      Subfolders: "Podsložky",
      Parent: "Nadřazená složka",
      Path: "Cesta",
      FolderCodeHelp: "Písmena, číslice, pomlčka nebo podtržítko (bez mezer a teček).",
      Level: "Úroveň složky",
      Levels: "Úrovně složek",
      LevelNo: "Úroveň",
      TooDeep: "Složka může mít nejvýš {max} úrovní (Úrovně složek).",
      ParentCycle: "Nadřazená složka nemůže být tato složka ani její podsložka.",
      FolderNotEmpty: "Složka obsahuje podsložky nebo dokumenty — nejdřív je přesuňte.",
      Rules: "Pravidla",
      DefaultType: "Výchozí typ přílohy",
      DefaultTypeHelp: "Typ, který dostane nový dokument ve složce.",
      SourceObject: "Agenda",
      SourceObjectHelp: "Přílohy záznamů této agendy (např. Přijaté faktury) se samy zobrazí v této složce.",
      SourceCondition: "Podmínka",
      SourceConditionHelp: "Jen záznamy, které splňují podmínku ve tvaru filtru: pole: výraz; další pole: výraz (např. docType: donation).",
      Document: "Dokument",
      Documents: "Dokumenty",
      DocNum: "Číslo",
      DocDate: "Datum dokumentu",
      File: "Soubor",
      FileName: "Název souboru",
      Mime: "Druh souboru",
      Size: "Velikost (B)",
      AddedAt: "Vloženo",
      AddedBy: "Vložil",
      Source: "Doklad",
      Linked: "Příloha dokladu",
      SourceId: "Id dokladu",
      Metadata: "Metadata",
      Value: "Hodnota",
      Values: "Metadata dokumentů",
      ValueNumber: "Zadejte číslo.",
      ValueDate: "Zadejte datum (např. 15.12.2026).",
      ValueBool: "Zadejte ano nebo ne.",
      MetaMissing: "Chybí povinné údaje: {fields}.",
      DeleteInSource: "Soubor patří dokladu — smažte ho v přílohách dokladu (dokument pak zmizí sám).",
      JobSync: "Evidence příloh dokladů v dokumentech",
      SyncDone: "Zaevidováno {created}, odebráno {removed}, upraveno {updated}.",
    },
    en: {
      Module: "Documents",
      SourceField: "Record field",
      SourceFieldRow: "Area field for metadata",
      SourceFields: "Area fields for metadata",
      Target: "Target",
      TargetInfo: "Record details (search)",
      TargetMeta: "Metadata by code",
      TargetCounterparty: "Counterparty",
      MetaCode: "Detail code",
      MetaCodeHelp: "Code of the detail in the attachment type metadata (e.g. PARTNER, CISLO, CASTKA). A type without it gets the value only in record details.",
      Counterparty: "Counterparty",
      SourceInfo: "Record details",
      AutoValue: "Value from record",
      RefreshSource: "Refresh details from record",
      SourceRefreshed: "Documents refreshed: {n}.",
      ModuleDesc: "Documents and contracts in folders, types and metadata, search; including invoice scans and attachments of records.",
      Folder: "Folder",
      Folders: "Folders",
      Subfolders: "Subfolders",
      Parent: "Parent folder",
      Path: "Path",
      FolderCodeHelp: "Letters, digits, hyphen or underscore (no spaces or dots).",
      Level: "Folder level",
      Levels: "Folder levels",
      LevelNo: "Level",
      TooDeep: "A folder can have at most {max} levels (Folder levels).",
      ParentCycle: "The parent folder cannot be this folder or one of its subfolders.",
      FolderNotEmpty: "The folder contains subfolders or documents — move them first.",
      Rules: "Rules",
      DefaultType: "Default attachment type",
      DefaultTypeHelp: "Type given to a new document in the folder.",
      SourceObject: "Area",
      SourceObjectHelp: "Attachments of records in this area (e.g. Vendor invoices) appear in this folder automatically.",
      SourceCondition: "Condition",
      SourceConditionHelp: "Only records meeting the condition in filter syntax: field: expression; another field: expression (e.g. docType: donation).",
      Document: "Document",
      Documents: "Documents",
      DocNum: "Number",
      DocDate: "Document date",
      File: "File",
      FileName: "File name",
      Mime: "File type",
      Size: "Size (B)",
      AddedAt: "Added",
      AddedBy: "Added by",
      Source: "Record",
      Linked: "Record attachment",
      SourceId: "Record id",
      Metadata: "Metadata",
      Value: "Value",
      Values: "Document metadata",
      ValueNumber: "Enter a number.",
      ValueDate: "Enter a date (e.g. 15.12.2026).",
      ValueBool: "Enter yes or no.",
      MetaMissing: "Mandatory details missing: {fields}.",
      DeleteInSource: "The file belongs to a record — delete it in the record's attachments (the document then disappears).",
      JobSync: "Register record attachments in documents",
      SyncDone: "Registered {created}, removed {removed}, updated {updated}.",
    },
  },
});
