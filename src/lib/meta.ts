/**
 * Popis polí pro UI a formátování hodnot — sdílí server i klientské komponenty.
 */
import type { FieldKind } from "@/core/edt";

type RecordData = Record<string, unknown>;

export interface FieldMeta {
  name: string;
  label: string;
  /** nápověda pod polem (jak vyplnit) */
  help?: string;
  kind: FieldKind;
  mandatory: boolean;
  readOnly: boolean;
  maxLength?: number;
  align: "left" | "right" | "center";
  options?: { value: string; label: string; color?: string }[];
  refObject?: string;
  refHref?: string;
  /** cíl odkazu se otevírá v seznamu (číselník) — „Otevřít“ vede do přehledu s vybraným záznamem */
  refList?: boolean;
  /** odkaz na partnera (cíl s titleRef): v seznamu jen název, bez čísla */
  refNameOnly?: boolean;
  /** odkaz na objekt s refCodeOnly (účet hlavní knihy): v mřížce jen kód, celý titulek v bublině */
  refCodeOnly?: boolean;
  /** text jako odkaz (`FieldDef.linkTo`): cesta seznamu cíle, otevírá se v seznamu, pole s id */
  linkHref?: string;
  linkList?: boolean;
  linkIdField?: string;
  /** cíl odkazu podle hodnoty jiného pole (id objektu) */
  linkObjectField?: string;
  /** číslo se nesčítá v řádku Celkem */
  noTotal?: boolean;
  /** dlouhá poznámka (`FieldDef.gridNote`): v mřížce užší sloupec, zbytek místa nedostane */
  gridNote?: boolean;
  /** adresa (`FieldDef.mapLink`): popisek odkazu na navigaci pod polem */
  mapLink?: string;
  /** datum a čas, u kterého se podle jiného pole zadává jen datum (`FieldDef.dateOnlyWhen`) */
  dateOnlyWhen?: { field: string; in: string[] };
  /** dopočteno formulářem podle hodnot: zadává se jen datum, bez času */
  dateOnly?: boolean;
  /** pole rozšíření (hodnota v record.ext) */
  ext?: boolean;
  /** tajný údaj — zadává se, nezobrazuje */
  secret?: boolean;
  /** obrázek (hodnota = id souboru, /api/files/<id>) */
  image?: boolean;
  /** soubor (`FieldDef.file`): hodnota = id souboru, `nameField` = pole s názvem souboru */
  file?: { nameField?: string };
  pasteImages?: boolean;
  optionsBy?: { field: string; values: Record<string, string[]> };
  /** výběr modulů a objektů v dialogu (`FieldDef.objectPicker`): hodnota = id oddělená čárkou */
  objectPicker?: {
    modules: { id: string; label: string; objects: { id: string; label: string }[] }[];
    texts: { choose: string; title: string; search: string; whole: string; none: string; apply: string; cancel: string; selected: string };
  };
  visibleWhen?: { field: string; in: unknown[] };
  /** finanční dimenze: id dimenze (nabídka hodnot jako v dialogu dimenzí) */
  dimId?: string;
  /** mřížka řádků: sdílený sloupec vzájemně se vylučujících polí */
  gridColumn?: string;
  /** výběr omezený hodnotou jiného pole: { pole cíle: pole formuláře } */
  lookupFilter?: Record<string, string>;
  /** odkaz ke sdílení (Kopírovat, E-mail) — přeložený předmět a text */
  share?: {
    subject: string;
    body: string;
    copyLabel: string;
    mailLabel: string;
    openLabel: string;
    /** tlačítko Poslat zprávou (WhatsApp) */
    chatLabel?: string;
    /** dialog Poslat e-mailem (víc adres, pošta firmy) */
    dialog: { title: string; to: string; toHint: string; /** vložit e-maily záznamu adresáře */ fromDirectory: string; fromDirectoryHint: string; added: string; noEmails: string; subject: string; message: string; send: string; mailApp: string; close: string; sent: string; sentTest: string; count: string };
  };
}

export const objectHref = (objectId: string, id?: string) =>
  `/${objectId.replace(".", "/")}${id ? `/${id}` : ""}`;

/** Hodnota pro zobrazení v gridu. */
export function displayValue(f: FieldMeta, row: RecordData, lang: string): string {
  const v = f.ext ? (row.ext as RecordData | undefined)?.[f.name] : row[f.name];
  if (v === null || v === undefined || v === "") return "";
  const locale = lang === "cs" ? "cs-CZ" : "en-GB";
  switch (f.kind) {
    case "decimal":
      return Number(v).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    case "int":
      return Number(v).toLocaleString(locale);
    case "bool":
      return v ? "✓" : "";
    case "date":
      return new Date(`${v}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC" });
    case "datetime":
      return new Date(String(v)).toLocaleString(locale);
    case "enum":
      return f.options?.find((o) => o.value === v)?.label ?? String(v);
    case "ref": {
      const t = String((row._titles as RecordData | undefined)?.[f.name] ?? "");
      // „DOD00001 · Masna Novák“ → „Masna Novák“ (partner), „911000 · Fond darů“ → „911000“ (účet)
      if (f.refNameOnly && t.includes(" · ")) return t.slice(t.indexOf(" · ") + 3);
      return f.refCodeOnly && t.includes(" · ") ? t.slice(0, t.indexOf(" · ")) : t;
    }
    default:
      return String(v);
  }
}

/** Odkaz na odkazovaný záznam: číselník = seznam s vybraným řádkem, doklad = jeho stránka. */
export function refLink(f: Pick<FieldMeta, "refHref" | "refList">, id: string): string {
  return f.refList ? `${f.refHref}?focus=${encodeURIComponent(id)}` : `${f.refHref}/${id}`;
}
