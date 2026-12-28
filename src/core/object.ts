/**
 * Objekty (obdoba tabulek + formulářů v AX).
 *
 * Jedna definice objektu je jediný zdroj pravdy pro:
 *  - databázovou tabulku (generátor `npm run schema:gen` → Prisma schéma)
 *  - API (seznam, detail, uložení, mazání — src/server/data.ts)
 *  - grid a formulář v adminu (src/components/object-*)
 *  - validaci (src/core/validate.ts)
 *  - izolaci tenantů (RLS — scripts/rls.ts)
 *
 * Systémová pole (id, tenantId, companyId, created*, updated*, version, ext)
 * se přidávají automaticky, v definici se neuvádějí.
 */
import type { Edt } from "./edt";
import type { LabelRef } from "./labels";

/**
 * tenant  — sdílené pro celého zákazníka (adresář subjektů, uživatelé)
 * company — patří jedné účetní jednotce / firmě (účty, doklady, daně)
 */
export type ObjectScope = "tenant" | "company";

/** texty odkazu ke sdílení: předmět a text e-mailu ({url}, {company}, {title}), popisek tlačítka v e-mailu */
export interface ShareTexts {
  subject: LabelRef;
  body: LabelRef;
  button?: LabelRef;
}

export interface FieldDef {
  edt: Edt;
  /** pole typu uživatel: nabídnout všechny uživatele organizace; vybraný bez přístupu k firmě ho při uložení dostane (bez rolí) */
  allUsers?: boolean;
  /**
   * Text jako odkaz na záznam jiného objektu podle id v jiném poli (bez cizího klíče — odkazovaný záznam jde smazat),
   * např. číslo deníku → deník: `{ object: "gl.journal", idField: "journalId" }`. Seznam i formulář ho ukážou jako odkaz.
   */
  linkTo?: { object?: string; /** objekt cíle z jiného pole (výsledek dokladu ke zpracování: faktura / deník) */ objectField?: string; idField: string };
  /** odkaz ke sdílení: ve formuláři tlačítka Kopírovat a E-mail (předmět a text s {url}, {company}) */
  share?: ShareTexts & {
    /** navíc tlačítko Poslat zprávou (WhatsApp) — odkaz pro toho, kdo nemá e-mail */
    chat?: boolean;
    /** texty podle hodnoty jiného pole (portál podle účelu); hodnota bez textů = výchozí */
    by?: { field: string; texts: Record<string, ShareTexts> };
    /** pole záznamu s rozesílacím seznamem (odkaz na `gab.subject`): jeho e-maily předvyplní adresáty */
    listField?: string;
  };
  /** přepíše label typu */
  label?: LabelRef;
  mandatory?: boolean;
  /** výchozí hodnota; u data "$today" = dnešní datum */
  default?: string | number | boolean;
  /** jen pro čtení ve formuláři (vyplňuje systém) */
  readOnly?: boolean;
  /** do kopie záznamu se nepřenáší (stav pozvánky, odpověď účastníka — kopie začíná nanečisto) */
  noCopy?: boolean;
  /** jde změnit i u zamčeného záznamu (lockedWhen) — např. stav úhrady zaúčtované přijaté faktury */
  editableWhenLocked?: boolean;
  /**
   * odkaz do modulu, na kterém modul nezávisí (položka na řádku faktury):
   * bez zapnutého cílového modulu se pole v UI nezobrazuje
   */
  optionalRef?: boolean;
  /**
   * výběr v odkazu omezený hodnotou jiného pole formuláře: { pole cíle: pole formuláře }
   * (název deníku jen druhu deníku; prázdná hodnota = bez omezení)
   */
  lookupFilter?: Record<string, string>;
  /** nový záznam nabídne hodnotu, kterou uživatel naposledy uložil (SysLastValue v AX) */
  rememberLast?: boolean;
  /**
   * Pole vidí jen uživatel s právem číst daný objekt (sazby a částky výkazů → "hr.contract"): bez práva se nevrátí
   * v záznamu, seznamu, součtech, exportu ani API a formulář / mřížka ho nezobrazí. Obsluhy modulů ho vidí vždy.
   */
  readWith?: string;
  /**
   * tajný údaj (heslo, API klíč, certifikát): v databázi šifrovaně, uživateli
   * se nevrací (jen maska), logika modulu ho čte přes revealSecret()
   */
  secret?: boolean;
  /**
   * obrázek: pole drží id souboru (DocuRef); formulář ukáže náhled, nahrání
   * tlačítkem i přetažením, grid miniaturu, import bere cestu k souboru
   */
  /**
   * Dlouhá poznámka: v mřížce užší sloupec a nedostane zbytek volného místa (to patří názvu).
   * Celý text je vidět v detailu záznamu.
   */
  gridNote?: boolean;
  /** Adresa: pod polem odkaz Navigovat k místu (mapy). */
  mapLink?: boolean;
  /** Datum a čas, u kterého se podle jiného pole zadává jen datum (celodenní akce nemá čas). */
  dateOnlyWhen?: { field: string; in: string[] };
  image?: boolean;
  /**
   * soubor libovolného druhu (do 10 MB): pole drží id přílohy (DocuRef); formulář nahrání tlačítkem i přetažením
   * a odkaz Otevřít. Údaje souboru se zapíšou do polí záznamu podle mapy (název, druh, velikost, kdy a kdo nahrál)
   * bez zvýšení verze — otevřený formulář jde dál uložit. Pole bývá `readOnly` (import, Duplikovat ho vynechají).
   */
  file?: { name?: string; mime?: string; size?: string; at?: string; by?: string };
  /**
   * text se snímky obrazovky (jako v DevOps): Ctrl+V / přetažení obrázku do pole uloží obrázek jako přílohu záznamu
   * a vloží do textu odkaz `![snímek](/api/files/<id>)`; pod polem náhledy. Jen u uloženého záznamu.
   */
  pasteImages?: boolean;
  /** výběr modulů a objektů v dialogu (rozsah klíče API): hodnota = id oddělená čárkou; `exclude` = moduly mimo nabídku */
  objectPicker?: { exclude?: string[] };
  /** výčet: nabídka podle hodnoty jiného pole (ovladač podle druhu napojení); hodnota bez záznamu = celá nabídka */
  optionsBy?: { field: string; values: Record<string, string[]> };
  /**
   * finanční dimenze č. 1–6: popisek = název dimenze tenanta, bez aktivní
   * dimenze se pole nezobrazuje (src/server/ui.ts)
   */
  dimSlot?: number;
  /** pole se ve formuláři ukáže jen při dané hodnotě jiného pole */
  visibleWhen?: VisibleWhen;
  /** další názvy sloupce při importu (CSV/XML), např. ["cena", "price"] */
  aliases?: string[];
  /** mřížka řádků: pole se stejným sloupcem (vzájemně se vylučující přes visibleWhen) sdílí jeden sloupec */
  gridColumn?: string;
  /** pole patří funkci jiného modulu (položka „v e-shopu“): bez zapnutého modulu se v UI nezobrazuje */
  module?: string;
  /** nápověda pod polem ve formuláři (jak vyplnit, příklad) */
  help?: LabelRef;
}

export interface VisibleWhen {
  field: string;
  in: unknown[];
}

export interface FormGroup {
  label: LabelRef;
  fields: string[];
  /** skupina se ukáže jen při dané hodnotě pole (např. podle druhu napojení) */
  visibleWhen?: VisibleWhen;
}

export interface ObjectDef {
  /** "<modul>.<objekt>", např. "gab.subject" */
  id: string;
  /** název tabulky, konvence "<modul>_<objekt>" */
  table: string;
  label: LabelRef;
  labelPlural: LabelRef;
  scope: ObjectScope;
  fields: Record<string, FieldDef>;
  /** pole, které reprezentuje záznam (v odkazech, nadpisu formuláře) */
  titleField: string;
  /** sloupce gridu */
  list: string[];
  /** skupiny polí formuláře */
  form: FormGroup[];
  /** unikátní kombinace polí (v rámci tenanta/firmy) */
  unique?: string[][];
  /** indexy pro časté dotazy (v rámci tenanta/firmy), např. [["assignedTo", "status"]] — odkazy mají index samy */
  indexes?: string[][];
  defaultSort?: { field: string; dir: "asc" | "desc" };
  /** Sloučit vybrané záznamy do jednoho (odkazy se přepojí, ostatní smažou) — `src/server/merge.ts`, úpravy v `ObjectHandlers.merge` */
  mergeable?: boolean;
  /**
   * Úkol schválení k záznamu mimo běh workflow (Moje úkoly, proužek): Schválit / Zamítnout spustí tuto akci
   * záznamu (např. žádost o přístup → Schválit a pozvat). Selže-li akce, úkol zůstane otevřený.
   */
  approval?: { approve?: string; reject?: string };
  /**
   * Import / export se svázanými záznamy (adresy, kontakty, účty subjektu): sloupce „<objekt>: <pole>“,
   * záznam s víc svázanými = víc řádků se stejnými hodnotami záznamu (import je spojí). Svázaný záznam se najde
   * podle jedinečného klíče objektu, jinak podle `match` u téhož záznamu; nenalezený se založí, nic se nemaže.
   * Doplnění nového z nadřazeného (jméno zaměstnance ze subjektu) = `ObjectHandlers.fromParent`.
   */
  importLines?: { object: string; field: string; fields: string[]; match: string[] }[];
  /**
   * Import bez jedinečného klíče: záznam k úpravě podle těchto polí (subjekt podle IČO, osoba podle jména a data narození);
   * zkouší se vyplněné klíče postupně, platí jen právě jedna shoda, která neodporuje ostatním polím klíčů
   * (vyplněné u obou a jiné = jiný záznam); víc shod = nový záznam
   */
  importKey?: string[][];
  /**
   * Soubor tlačítka Import nezpracuje obecný import, ale dávka jiného objektu: Import založí záznam `object`,
   * spustí jeho akci `action` se souborem (načtení s náhledem) a otevře ho — např. žádosti o dar z exportu webu.
   */
  importVia?: { object: string; action: string };
  /**
   * Přílohy ukazují i přílohy dokladu, ze kterého záznam vznikl (`sourceObject` + `sourceId`, odkaz na účetní doklad)
   * — jen ke čtení, uložené jednou u dokladu (daňová transakce, účetní doklad, řádek HK, saldo).
   */
  attachmentsFromSource?: boolean;
  /** automatické číslování: pole se vyplní z číselné řady */
  numberSeq?: { field: string; seq: string };
  /** jen pro správce tenanta (role, oprávnění) — oprávnění v rolích na ně nestačí */
  adminOnly?: boolean;
  /** záznamy vytváří jen systém (např. účetní zápisy), v UI jen čtení */
  systemOnly?: boolean;
  /**
   * druh dat (`src/core/data-kind.ts`): nastavení / kmenová data / transakce — jen výjimka z odvození
   * (parametry = nastavení, číselná řada nebo systémové záznamy = transakce, řádky = jako hlavička, jinak nastavení)
   */
  dataKind?: "setup" | "master" | "trans";
  /** čištění firmy: záznam se smaže jen se záznamem, na který odkazují tato pole (hodnota dimenze partnera → subjekt) */
  dataFollow?: string[];
  /** čištění firmy jinak než podle druhu (zaměstnanci a přístupy do portálu = kmenová data, ale zůstávají) */
  dataCleanup?: "keep" | "delete" | "since" | "follow";
  /** systémový záznam smí uživatel opravit (pole, která nejsou readOnly) — nezaloží ani nesmaže (daňové transakce) */
  userCorrect?: boolean;
  /** systémový záznam, který uživatel s právem mazat smí smazat (tiskové úlohy) */
  userDelete?: boolean;
  /**
   * jeden záznam (na firmu) — parametry modulu: menu otevře rovnou záznam a formulář je seznam parametrů
   * (řádek = parametr s popisem a hodnotou). Výchozí podle id `*.parameters`, `false` = obyčejný objekt.
   */
  singleton?: boolean;
  /** parametry modulu: nová firma je při zapnutí modulu převezme ze Společných dat (DAT), `src/server/dat.ts` */
  datTemplate?: boolean;
  /**
   * běžný číselník Společných dat (DAT): firmy mají kopie, nový záznam v DAT se doplní, změna se propíše do
   * neupravených kopií (`src/server/dat.ts`); objekt musí mít pole `DAT_FIELDS` (src/core/dat-fields.ts)
   */
  datLayer?: boolean;
  /** výběr tohoto objektu v odkazech (combobox) jen záznamy s těmito hodnotami – např. tiskárny jen připojené */
  lookupWhere?: Record<string, unknown>;
  /**
   * objekt organizace (`scope: "tenant"`), jehož záznamy patří firmě podle tohoto pole: superuživatel vidí vše,
   * ostatní jen záznamy aktuální firmy (prázdná firma = jen superuživatel) — Odeslaná pošta
   */
  companyField?: string;
  /**
   * strom složek vedle seznamu: odkaz `field` na objekt se stromem (pole `parentId`, titulek = cesta s tečkami
   * `A.B.C`); výběr složky vyfiltruje seznam na složku i podsložky (`<cesta>, <cesta>.*`)
   */
  tree?: { field: string };
  /**
   * přetažení souborů na seznam / tlačítko Nahrát soubory: každý soubor = nový záznam (`nameField` = název souboru
   * bez přípony, odkaz stromu = vybraná složka) se souborem v poli `field` (`FieldDef.file`)
   */
  fileDrop?: { field: string; nameField: string };
  /**
   * řádky dokladu: pole, která jde změnit u víc vybraných řádků najednou (tlačítko Změnit vybrané) —
   * faktura: účet, položka DPH, kód DPH, nárok na odpočet
   */
  bulkEdit?: string[];
  /**
   * originál (PDF, fotka z příloh) vedle formuláře: „open“ = rovnou zobrazený, „closed“ = až tlačítkem; volbu si
   * prohlížeč pamatuje po objektech
   */
  attachmentPreview?: "open" | "closed";
  /** tlačítko v liště seznamu otevře dialog bez výběru záznamu (stationDiag = diagnostika počítače, u kterého uživatel sedí) */
  listDialog?: { kind: "stationDiag"; label: LabelRef };
  /**
   * Rychlé zadání (dialog v liště seznamu, odkaz `?quick=1`): jen vybraná pole, Enter / Uložit a další uloží a vyčistí
   * formulář kromě `keep`; vedle přehled záznamů téhož dne (`day`) a téhož vlastníka (`owner`, doplní ho náhled) se součtem `sum`.
   */
  quickEntry?: { label: LabelRef; fields: string[]; keep?: string[]; day?: string; owner?: string; sum?: string; show?: string[] };
  /** podřízené řádky zobrazené ve formuláři (např. řádky dokladu) */
  /**
   * podřízené záznamy zobrazené ve formuláři. `owned: false` = jen přehled
   * (faktury odběratele) — se záznamem se nemažou, smazání pak zastaví vazba.
   */
  /** `copy: false` = řádky se při Duplikovat nekopírují (diskuze, historie) */
  /** `inline` = řádky se upravují přímo v mřížce (deník, řádky dokladu) */
  lines?: {
    object: string;
    field: string;
    label: LabelRef;
    owned?: boolean;
    /**
     * řádky jiného záznamu, na který záznam odkazuje (`via` = pole záznamu, např. subjectId odběratele →
     * kontakty a adresy subjektu); jdou upravovat, se záznamem se nemažou
     */
    via?: string;
    /** tlačítko Vyrovnat u vybraného řádku (deník: otevřené položky salda, `gl/settlement.ts`) */
    settle?: boolean;
    /** přehled (`owned: false`), ze kterého jde vybrané záznamy smazat (výpisy u bankovního účtu); pravidla mazání má objekt řádků */
    deletable?: boolean;
    copy?: boolean;
    inline?: boolean;
    /** sloupce řádků na tomto dokladu (prázdné = `list` objektu řádků) — mřížka bez polí, která se doplní sama */
    columns?: string[];
    /** nový řádek v mřížce: pole řádku ← pole hlavičky (datum řádku = datum deníku) */
    inherit?: Record<string, string>;
    /**
     * tlačítko Vybrat… nad řádky: zaškrtávací seznam záznamů odkazu `field` řádku (účastníci výdaje akce); `scope` =
     * omezení nabídky { pole cíle: pole hlavičky } (účastníci téže akce). Uložení založí / smaže řádky (`src/server/line-pick.ts`).
     */
    /** `only` = zúžení nabídky (byznys pravidlo: jen účastníci akce); už vybrané zůstanou vždy */
    /** `visibleWhen` = v šuplíku záznamu se zaškrtávací seznam ukáže jen při této hodnotě pole (výdaj: Za všechny vypnuté) */
    pick?: { field: string; scope?: Record<string, string>; only?: (options: Record<string, unknown>[]) => Record<string, unknown>[]; visibleWhen?: { field: string; in: unknown[] } };
    /** nový řádek v mřížce převezme tato pole z předchozího řádku (jako v AX) */
    carry?: string[];
    /** vyrovnanost skupin řádků (doklad deníku): rozdíl MD − D po skupinách, dorovnání nového řádku */
    /** selfBalanced = pole, jejichž vyplnění dělá řádek vyrovnaným samo (protiúčet) */
    balance?: { group: string; debit: string; credit: string; selfBalanced?: string | string[]; /** pole, o které řádek mění vyrovnanost navíc (přičtené DPH) */ extra?: string };
    /**
     * funkce dokladu zopakovat i nad mřížkou řádků (Ověřit, Zaúčtovat, Zaúčtovat a převést, Náhled dokladu):
     * při pořizování řádků není potřeba chodit nahoru do lišty. Běží nad dokladem, ne nad řádkem —
     * jeden doklad vzniká ze skupiny řádků, takže zaúčtovat jediný řádek by nedávalo smysl.
     */
    parentActions?: boolean;
    /** podrobnosti vybraného řádku pod mřížkou (záložky s poli, která se do mřížky nevejdou) */
    /** záložky podrobností řádku; `sections` = dílčí oddíly záložky (fields = všechna pole záložky) */
    details?: { label: LabelRef; fields: string[]; sections?: { label: LabelRef; fields: string[] }[] }[];
    /**
     * dimenze účtu a protiúčtu (pole <main>1…6 a <offset>1…6) + dialog pro jejich zadání;
     * `account` / `offsetAccount` = pole účtu (relevantní dimenze), `offsetType` = je-li protiúčet.
     * Řádky mimo upravitelnou mřížku (faktury, objednávky) je mají pod mřížkou samy, bez zadání.
     */
    dims?: { main: string; offset?: string; account?: string; offsetAccount?: string; offsetType?: string };
    /**
     * diskuze (jako v DevOps): řádky jako proud příspěvků — autor, čas, text se snímky; nový příspěvek ve velkém poli.
     * `event` = pole příznaku systémového záznamu (předání, změna stavu) — zobrazí se úsporně;
     * `send` = druhé tlačítko „Odeslat a …“: po uložení příspěvku spustí akci záznamu (Zpracovat)
     */
    feed?: { text: string; author: string; at: string; event?: string; send?: { action: string; label: LabelRef } };
  }[];
  /**
   * související doklady (faktury a zálohy objednávky): tlačítko v horní liště
   * s počtem, otevře jejich seznam s filtrem; bez záznamů je neaktivní.
   * `ref` = párovat podle odkazu záznamu (voucherId → zápisy HK a DPH dokladu),
   * jinak podle id záznamu
   */
  related?: { object: string; field: string; label: LabelRef; ref?: string }[];
  /** stránka dokladu: hlavička jako jeden řádek nahoře, řádky přes celou stránku */
  compactHeader?: boolean;
  /** uložený záznam s řádky (i neupravitelnými v mřížce) má hlavičku sbalenou — rovnou řádky */
  collapseHeader?: boolean;
  /**
   * v mřížce stačí kód záznamu („911000“ místo „911000 · Fond darů“), celý titulek je v bublině
   * po najetí. Protiklad `titleRef` (partner: jen název). Platí pro každý odkaz na tento objekt.
   */
  refCodeOnly?: boolean;
  /**
   * netransakční číselník (adresář, účty, položky…), který mohou firmy sdílet
   * ve virtuální společnosti (Správa systému → Virtuální společnosti)
   */
  shareable?: boolean;
  /**
   * odkaz, jehož titulek se připojí k titulku záznamu („DOD00001 · Masna Novák“)
   * a podle něhož jde záznam hledat (odběratel / dodavatel → subjekt adresáře)
   */
  titleRef?: string;
  /** tlačítka ve formuláři; logika v ObjectHandlers.actions */
  /**
   * `upload` = akce si vyžádá soubor (přípony pro výběr, např. ".gpc,.txt");
   * `download` = akce vrátí soubor ke stažení (ObjectHandlers.downloads);
   * stačí právo číst, `downloadNeedsWrite` = stažení mění záznam (nový klíč);
   * `module` = akce jen se zapnutým modulem (Vytvořit dodavatele → ap);
   * `outside` = akce volá síť a běží mimo transakci (obsluha v `src/server/outside.ts`);
   * `bulk` = akce i nad víc vybranými záznamy v seznamu
   */
  /**
   * akce v liště formuláře; `group` = kam patří (standard pro všechny formuláře):
   * process = tlačítko v liště (Zaúčtovat, Potvrdit…), print = nabídka Tisk (soubory, e-mail),
   * inquiry = nabídka Zobrazit, more = nabídka Další. Výchozí: soubor ke stažení → print, jinak process.
   */
  actions?: { id: string; label: LabelRef; /** ikona tlačítka (`ActionIcon`); bez ní podle druhu akce */ icon?: ActionIcon; /** před spuštěním dialog se zadáním hodnoty (obsluha ji dostane jako `input[name]`) */ input?: { name: string; label: LabelRef; /** date = povinné datum; text = nepovinný komentář (důvod zamítnutí) */ kind: "date" | "text"; /** bez zadání = dnes (akce jde spustit i bez dialogu, např. tlačítkem v kase) */ default?: "$today" }; when?: ActionWhen | ActionWhen[]; upload?: string; download?: boolean; downloadNeedsWrite?: boolean; module?: string; outside?: boolean; bulk?: boolean; group?: ActionGroup; /** jen superuživatel (oprava zaúčtovaného dokladu) */ adminOnly?: boolean; /** po akci v detailu otevřít další záznam ve frontě (pole ∈ hodnoty, podle čísla) */ next?: { field: string; in: string[] }; /** nevratná akce: uživatel musí opsat hodnotu pole (kód firmy) */ confirm?: { field: string; text: LabelRef }; /** jen na testovacím serveru (`isTestServer`), na produkci se akce nenabízí ani nespustí */ testOnly?: boolean; /** akce otevře dialog v detailu (markSettle = Označit k vyrovnání, stationDiag = diagnostika zařízení) */ dialog?: "markSettle" | "stationDiag" }[];
  /** akce, kterou jde spustit nanečisto a ukázat vzniklé účetní zápisy a DPH (Náhled dokladu) */
  postingPreview?: string;
  /**
   * Odeslat e-mailem (akce `email` s `outside`): koncept v Odeslané poště s PDF tiskové sestavy objektu, příjemce
   * z odběratele záznamu (`customerId`), předmět a text z labelů s proměnnými {num} {company} {amount} {currency}
   * {date} {customer}. `prepare` = akce objektu, která se spustí před sestavením PDF (vystavení dokladu).
   * Faktura, záloha a účtenka mají vlastní šablony organizace (`src/server/mail.ts`).
   */
  mail?: { numField: string; amountField?: string; dateField?: string; subject: LabelRef; body: LabelRef; prepare?: string };
  /**
   * doklad odeslaný e-mailem nese tlačítko „Nahlásit nesrovnalost“: stránka bez přihlášení (`/doklad/<tenant>/<klíč>`) s těmito
   * poli dokladu, komentář → `int.docFeedback` → workflow (úkol tomu, kdo doklad odeslal) — `src/server/doc-feedback.ts`
   */
  /** pole, jehož text dostane úkol workflow k záznamu jako popis (důvod připomínky, zpráva žádosti) */
  taskNote?: string;
  mailFeedback?: { numField: string; fields: string[] };
  /** záznam (i jeho řádky) nelze měnit ani mazat, když pole má danou hodnotu */
  lockedWhen?: { field: string; equals: unknown };
}

/** ikony tlačítek akcí (mapování na ikony Fluentu v `src/components/action-icon.tsx`) */
export type ActionIcon = "post" | "unpost" | "approve" | "reject" | "send" | "list" | "scan" | "check" | "partner" | "cancel" | "done" | "open" | "refresh" | "calc" | "money" | "link" | "key" | "test" | "copy" | "stock" | "upload" | "print" | "mail" | "run";

/** skupiny akcí v liště formuláře */
export type ActionGroup = "process" | "print" | "inquiry" | "more" | "dev";

/** Podmínka akce: pole = hodnota, nebo pole ∈ hodnoty; víc podmínek v poli = všechny musí platit. */
export type ActionWhen = { field: string; equals?: unknown; in?: unknown[] };

/** Akce v tomto stavu záznamu jde (podmínka `when` splněná). */
export function actionAllowed(when: ActionWhen | ActionWhen[] | undefined, record: Record<string, unknown>): boolean {
  if (!when) return true;
  return (Array.isArray(when) ? when : [when]).every((w) => (w.in ? w.in.includes(record[w.field] ?? null) : (record[w.field] ?? null) === (w.equals ?? null)));
}

export const SYSTEM_FIELDS = [
  "id",
  "tenantId",
  "companyId",
  "createdAt",
  "createdBy",
  "updatedAt",
  "updatedBy",
  "version",
  "ext",
] as const;

const ID_RE = /^[a-z][a-z0-9]*\.[a-z][a-zA-Z0-9]*$/;
const FIELD_RE = /^[a-z][a-zA-Z0-9]*$/;

export function defineObject(def: ObjectDef): ObjectDef {
  if (!ID_RE.test(def.id)) throw new Error(`Objekt ${def.id}: id musí být "modul.objekt"`);
  const names = Object.keys(def.fields);
  for (const n of names) {
    if (!FIELD_RE.test(n)) throw new Error(`Objekt ${def.id}: neplatný název pole "${n}"`);
    if ((SYSTEM_FIELDS as readonly string[]).includes(n))
      throw new Error(`Objekt ${def.id}: pole "${n}" je systémové`);
    if (def.fields[n].edt.kind === "ref" && !n.endsWith("Id"))
      throw new Error(`Objekt ${def.id}: odkaz "${n}" musí končit na "Id"`);
  }
  const known = new Set(names);
  const check = (f: string, where: string) => {
    if (!known.has(f)) throw new Error(`Objekt ${def.id}: ${where} odkazuje na neznámé pole "${f}"`);
  };
  check(def.titleField, "titleField");
  def.list.forEach((f) => check(f, "list"));
  def.form.forEach((g) => g.fields.forEach((f) => check(f, "form")));
  def.unique?.forEach((u) => u.forEach((f) => check(f, "unique")));
  def.indexes?.forEach((u) => u.forEach((f) => check(f, "indexes")));
  if (def.numberSeq) check(def.numberSeq.field, "numberSeq");
  return def;
}

/** Parametry (jeden záznam, formulář jako seznam parametrů) — `ObjectDef.singleton`. */
export const isSingleton = (def: Pick<ObjectDef, "id" | "singleton">) => def.singleton ?? def.id.endsWith(".parameters");

export const moduleOf = (objectId: string) => objectId.split(".")[0];

/** gab_subject → GabSubject (název Prisma modelu) */
export const modelName = (table: string) =>
  table
    .split("_")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");

/** gabSubject (název delegáta na Prisma klientovi) */
export const delegateName = (table: string) => {
  const m = modelName(table);
  return m.charAt(0).toLowerCase() + m.slice(1);
};

/** camelCase → snake_case (název sloupce) */
export const columnName = (field: string) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
