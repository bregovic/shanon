/**
 * Mapování importu (Integrace): převod souboru z jiného systému (Jira, cDesk, Excel…) na pole objektu —
 * přejmenování sloupců, převod hodnot (projekt „SEY“ → kontrakt KON00001) a pevné hodnoty. Použije ho
 * obecný import (`src/server/import.ts`, volba Mapování v dialogu Import) u kteréhokoli objektu.
 */
import { defineEdt, defineEnum, Edts, enumEdt, refEdt } from "@/core/edt";
import { defineObject } from "@/core/object";

export const ImportMapKind = defineEnum({
  id: "IntImportMapKind",
  label: "@INT:MapKind",
  values: [
    { value: "column", label: "@INT:MapColumn" },
    { value: "value", label: "@INT:MapValue" },
    { value: "fixed", label: "@INT:MapFixed" },
    // řádek souboru vynechat (Celkem pod tabulkou): pole = hodnota v „V Shanonu“
    { value: "skip", label: "@INT:MapSkip" },
  ],
});

const ObjectIdEdt = defineEdt({ id: "IntMapObject", kind: "string", label: "@INT:MapObject", maxLength: 60, pattern: /^[a-z][a-z0-9]*\.[a-z][a-zA-Z0-9]*$/, patternMessage: "@INT:MapObjectHelp" });
const MapText = defineEdt({ id: "IntMapText", kind: "string", label: "@INT:MapSource", maxLength: 200 });
const MapHeaders = defineEdt({ id: "IntMapHeaders", kind: "string", label: "@INT:MapHeaders", maxLength: 500 });
const MapField = defineEdt({ id: "IntMapField", kind: "string", label: "@INT:MapField", maxLength: 60 });

export const importMap = defineObject({
  id: "int.importMap",
  table: "int_import_map",
  label: "@INT:ImportMap",
  labelPlural: "@INT:ImportMaps",
  scope: "company",
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    /** cílový objekt (např. hr.timesheetLine) */
    objectId: { edt: ObjectIdEdt, mandatory: true, help: "@INT:MapObjectHelp" },
    /** sloupce, podle kterých se soubor pozná (oddělené ;) — Import bez zvoleného mapování ho pak vybere sám */
    headers: { edt: MapHeaders, help: "@INT:MapHeadersHelp" },
    note: { edt: Edts.Notes },
  },
  titleField: "code",
  list: ["code", "name", "objectId", "headers"],
  form: [
    { label: "@SYS:General", fields: ["code", "name", "objectId", "headers"] },
    { label: "@SYS:Notes", fields: ["note"] },
  ],
  unique: [["code"]],
  defaultSort: { field: "code", dir: "asc" },
  lines: [{ object: "int.importMapLine", field: "mapId", label: "@INT:MapLines", inline: true, carry: ["kind", "field"] }],
});

export const importMapLine = defineObject({
  id: "int.importMapLine",
  table: "int_import_map_line",
  label: "@INT:MapLine",
  labelPlural: "@INT:MapLines",
  scope: "company",
  fields: {
    mapId: { edt: refEdt("int.importMap", "@INT:ImportMap"), mandatory: true },
    kind: { edt: enumEdt(ImportMapKind), mandatory: true, default: "column" },
    /** sloupec souboru (Sloupec), hodnota ve zdroji (Hodnota); u pevné hodnoty prázdné */
    source: { edt: MapText, help: "@INT:MapSourceHelp" },
    /** pole cílového objektu (název pole nebo popisek) */
    field: { edt: MapField, mandatory: true, help: "@INT:MapFieldHelp" },
    /** hodnota v Shanonu (Hodnota, Pevná hodnota) */
    target: { edt: MapText, label: "@INT:MapTarget", help: "@INT:MapTargetHelp" },
  },
  titleField: "source",
  list: ["kind", "source", "field", "target"],
  form: [{ label: "@SYS:General", fields: ["mapId", "kind", "source", "field", "target"] }],
  defaultSort: { field: "createdAt", dir: "asc" },
});

export const IMPORT_MAP_CS = {
  ImportMap: "Mapování importu",
  ImportMaps: "Mapování importu",
  MapObject: "Cílový objekt",
  MapObjectHelp: "Kam se importuje, např. hr.timesheetLine (řádky výkazů), ar.customer, inv.item.",
  MapLines: "Pravidla",
  MapLine: "Pravidlo mapování",
  MapKind: "Druh",
  MapColumn: "Sloupec",
  MapValue: "Hodnota",
  MapFixed: "Pevná hodnota",
  MapSkip: "Vynechat řádek",
  MapSource: "Ve zdroji",
  MapSourceHelp: "Sloupec: název sloupce v souboru, nebo složení více sloupců {Sloupec A}-{Sloupec B}. Hodnota: text ve sloupci souboru, * = jakákoli jiná hodnota. Pevná hodnota a Vynechat řádek: nevyplňuje se.",
  MapHeaders: "Sloupce souboru",
  MapHeadersHelp: "Podle těchto sloupců (oddělených ;) Import soubor pozná a mapování vybere sám, např. Číslo plnění; Účetní položka.",
  MapDetected: "Mapování podle hlavičky souboru: {map}.",
  MapField: "Pole",
  MapFieldHelp: "Pole v Shanonu (název nebo popisek, např. contractId / Kontrakt).",
  MapTarget: "V Shanonu",
  MapTargetHelp: "Hodnota: co se do pole zapíše. Pevná hodnota: hodnota pro všechny řádky. Vynechat řádek: řádky, které mají v poli tuto hodnotu (např. Celkem), se neimportují.",
  MapUnknownField: "Pole {field} cílový objekt nemá.",
};
export const IMPORT_MAP_EN = {
  ImportMap: "Import mapping",
  ImportMaps: "Import mappings",
  MapObject: "Target object",
  MapObjectHelp: "Where to import, e.g. hr.timesheetLine (timesheet lines), ar.customer, inv.item.",
  MapLines: "Rules",
  MapLine: "Mapping rule",
  MapKind: "Kind",
  MapColumn: "Column",
  MapValue: "Value",
  MapFixed: "Fixed value",
  MapSkip: "Skip row",
  MapSource: "In source",
  MapSourceHelp: "Column: column name in the file, or several columns combined {Column A}-{Column B}. Value: text in the file column, * = any other value. Fixed value and Skip row: leave empty.",
  MapHeaders: "File columns",
  MapHeadersHelp: "Import recognises the file by these columns (separated by ;) and picks this mapping itself.",
  MapDetected: "Mapping by file header: {map}.",
  MapField: "Field",
  MapFieldHelp: "Field in Shanon (name or label, e.g. contractId / Contract).",
  MapTarget: "In Shanon",
  MapTargetHelp: "Value: what is written to the field. Fixed value: value for all rows. Skip row: rows with this value in the field (e.g. Total) are not imported.",
  MapUnknownField: "The target object has no field {field}.",
};
