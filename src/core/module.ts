/**
 * Moduly a rozšíření (obdoba konfiguračních klíčů a vrstev v AX / extensions v D365).
 *
 * Modul    = část core (Adresář, Hlavní kniha, DPH…). Tenant si zapíná jen ty,
 *            které potřebuje; závislosti se zapnou s ním.
 * Rozšíření = úprava mimo core. Přidává pole (ukládají se do sloupce `ext`,
 *            core se nemění), labely a obsluhu událostí. Rozšíření je buď
 *            soukromé pro jednoho tenanta, nebo veřejné — ostatní tenanti si ho
 *            mohou zapnout. Core na rozšířeních nikdy nezávisí.
 */
import type { EnumDef } from "./edt";
import type { LabelFile, LabelRef } from "./labels";
import type { ReportDef } from "./report";
import type { PrintableDef } from "./print";
import type { FieldDef, ObjectDef } from "./object";
import { moduleOf } from "./object";

export interface MenuItem {
  object?: string;
  /** vlastní odkaz; s `object` např. seznam s filtrem (deníky banky) — právo podle objektu */
  href?: string;
  label?: LabelRef;
  /** položka jen se zapnutým modulem (odkaz do modulu, na kterém tento nezávisí) */
  module?: string;
  /** stránka jen pro superuživatele (přehledy celé organizace) */
  superOnly?: boolean;
  /** stránka jen pro správce platformy (`SHANON_PLATFORM_ADMINS`): přehled všech organizací */
  platformOnly?: boolean;
}

export interface MenuGroup {
  label: LabelRef;
  items: MenuItem[];
  /**
   * sloupec na ploše modulu: formuláře (výchozí), nastavení, funkce
   * (periodické a hromadné operace), reporty. Sekce „Nastavení“ a
   * „Zabezpečení“ jsou nastavení i bez uvedení.
   */
  kind?: "forms" | "setup" | "functions" | "reports";
}

export interface ModuleDef {
  id: string;
  label: LabelRef;
  description: LabelRef;
  /** název ikony z @fluentui/react-icons bez velikosti, např. "BuildingBank" */
  icon: string;
  /** vždy zapnutý (systém) */
  core?: boolean;
  /** základ nové firmy: další firma organizace dostane jen jádro a tyto moduly (+ závislosti), ostatní se zapínají ve Správě systému → Moduly */
  starter?: boolean;
  dependsOn: string[];
  labels: LabelFile;
  enums?: EnumDef[];
  objects: ObjectDef[];
  menu: MenuGroup[];
  /**
   * Výchozí číselné řady modulu. „Výchozí nastavení“ je založí ve firmě,
   * pokud řada s tímto kódem chybí; tenant si je pak upraví.
   */
  numberSeqs?: { code: string; name: LabelRef; format: string; usedFor?: string; continuous?: boolean }[];
  /**
   * Další výchozí nastavení firmy (účtový rozvrh, názvy deníků…). Musí být
   * idempotentní — zakládá jen to, co chybí, nic nepřepisuje.
   */
  setup?: (data: DataApi) => Promise<void>;
  /** reporty modulu (/report/<modul>/<id>) — v menu jako sekce druhu „reports“ */
  reports?: ReportDef[];
  /** dávkové úlohy modulu (Správa systému → Dávkové úlohy, src/server/batch.ts) */
  jobs?: JobDef[];
  /** tisknutelné doklady modulu (Tiskové sestavy, src/core/print.ts) */
  printables?: PrintableDef[];
  /** modul patří rozšíření (id rozšíření): zapíná se s ním po firmách, v seznamu modulů není */
  extension?: string;
  /**
   * změna příloh záznamů (nahrání, smazání, druh) v uživatelské operaci — modul si je hned zaeviduje (DMS);
   * hromadné cesty (import, sloučení, kopie při zalistování) dožene dávka modulu
   */
  onFiles?: (data: DataApi, ids: string[]) => Promise<void>;
}

/**
 * Dávková úloha (obdoba batch class v AX). `id` = `<modul>.<název>`.
 * `run` běží jako systémová operace firmy, vrací zprávu do historie běhů.
 * `default` = Výchozí nastavení úlohu ve firmě založí (podle druhu, jednou).
 */
export interface JobDef {
  id: string;
  label: LabelRef;
  run: (ctx: EventContext) => Promise<string | void>;
  /**
   * úloha volá síť (vytěžování dokladů): běží mimo databázovou transakci,
   * data čte a zapisuje po krocích sama (`src/server/outside.ts`); `run` se pak nevolá
   */
  outside?: boolean;
  default?: { recurrence: "minutes" | "hours" | "days" | "weeks" | "months"; every: number; at?: string; active?: boolean };
}

export function defineModule(def: ModuleDef): ModuleDef {
  for (const o of def.objects) {
    if (moduleOf(o.id) !== def.id) throw new Error(`Objekt ${o.id} nepatří do modulu ${def.id}`);
  }
  return def;
}

// ---------------------------------------------------------------------------
// Události — jediný způsob, jak rozšíření mění chování objektů core
// ---------------------------------------------------------------------------

export type RecordData = Record<string, unknown>;

/**
 * Přístup k datům pro byznys logiku. Moduly i rozšíření pracují jen přes
 * tohle rozhraní (ne přímo s databází) — vždy v rámci tenanta a firmy
 * a v transakci aktuální operace.
 */
export interface DataApi {
  /** aktuální firma (null u objektů tenanta) */
  companyId?: string | null;
  get(objectId: string, id: string): Promise<RecordData | null>;
  /** přesná shoda, rozsah { gte, lte, gt, lt } (data, čísla), výčet { in: [...] } nebo { not: hodnota | null } */
  find(objectId: string, where: RecordData, opts?: { take?: number; orderBy?: Record<string, "asc" | "desc"> }): Promise<RecordData[]>;
  create(objectId: string, data: RecordData): Promise<RecordData>;
  update(objectId: string, id: string, data: RecordData): Promise<RecordData>;
  /** smazání (s událostmi a historií změn) — jen pro data, která logika modulu sama vlastní */
  remove(objectId: string, id: string): Promise<void>;
  /**
   * Další číslo z číselné řady firmy: podle kódu řady, id řady, nebo podle
   * objektu, pro který je řada určená (pole Použití).
   */
  nextNumber(seq: string | { id?: string; usedFor?: string; code?: string }, date?: Date): Promise<string>;
  /**
   * Jedinečný klíč napříč všemi tenanty (jednoduchá veřejná adresa): zabere `key` pro záznam `ownerId`
   * (předchozí klíč téhož záznamu uvolní). false = klíč patří jinému záznamu / tenantovi.
   * `key` null = jen uvolnit klíč záznamu.
   */
  claimGlobalKey?(namespace: string, key: string | null, ownerId: string): Promise<boolean>;
  /** nezávazné varování uživateli (uložení / akce proběhne, hláška se ukáže po ní) */
  warn?(ref: string, params?: Record<string, string>): void;
  /** kdo záznam založil — jen skutečný uživatel tenanta (ne dávka, API, portál), jinak null */
  createdBy?(objectId: string, id: string): Promise<string | null>;
  /** jméno uživatele tenanta (tisk „Vystavil“), jinak null */
  userName?(userId: string): Promise<string | null>;
  /** zkopírovat soubory příloh záznamu k jinému záznamu (zalistování dokladu) */
  copyAttachments?(fromObject: string, fromId: string, toObject: string, toId: string): Promise<number>;
  /**
   * soubory příloh (DocuRef) záznamů aktuální firmy (objekty organizace všechny): podle id příloh nebo objektů;
   * bez souborů v polích obrázků a podpisů (DMS)
   */
  files?(q: { ids?: string[]; objects?: string[] }): Promise<FileInfo[]>;
  /** druh přílohy (kód typu přílohy organizace, prázdné = obecná) — bez kontroly práv, jen logika modulu */
  setFileType?(id: string, docType: string | null): Promise<void>;
  /** id záznamů, které splňují podmínku (pole → výraz filtru sloupce), jedním dotazem; prázdná podmínka = všechny */
  matching?(objectId: string, ids: string[], pairs: [string, string][]): Promise<Set<string>>;
  /** hodnoty polí záznamů tak, jak je vidí uživatel (titulek odkazu, popisek výčtu, datum d.m.rrrr) — id → pole → text */
  display?(objectId: string, ids: string[], fields: string[]): Promise<Map<string, Record<string, string>>>;
  /** překlad labelu do jazyka operace (texty, které logika ukládá) */
  t?(ref: string, params?: Record<string, string>): string;
  /**
   * práce na konci operace (před potvrzením transakce), jednou za klíč — přepočet po hromadné změně (rozúčtování akce
   * po změně výdajů, účastníků, koeficientů); během běhu práce se stejný klíč znovu neplánuje
   */
  defer?(key: string, fn: () => Promise<void>): void;
  /**
   * Hodnoty pole přestěhovat do jiného pole ve všech objektech aktuální firmy, které obě pole mají (přesun dimenze
   * na jinou pozici: dim3 → dim1, i offsetDim3 → offsetDim1). Cílové pole se nepřepisuje. Vrací počet záznamů.
   */
  moveField?(from: string, to: string): Promise<number>;
  /** vyvolat pojmenovanou událost objektu (`ObjectHandlers.on`) u obsluh zapnutých modulů a rozšíření */
  fire?(objectId: string, event: string, record: RecordData): Promise<void>;
}

/** Soubor přílohy záznamu (DataApi.files). */
export interface FileInfo {
  id: string;
  objectId: string;
  recordId: string;
  name: string;
  mime: string | null;
  size: number | null;
  docType: string | null;
  /** jen interní: neposílá se ven */
  internal: boolean;
  createdAt: Date;
  createdBy: string | null;
}

export interface EventContext {
  tenantId: string;
  companyId: string | null;
  userId: string;
  /** jméno přihlášeného uživatele (autor příspěvků, poznámek) */
  userName?: string;
  /** uživatelé s přístupem k firmě (jméno k poli typu uživatel, upozornění správcům) */
  users?: { id: string; name: string; role?: string }[];
  objectId: string;
  data: DataApi;
  /** překlad labelu do jazyka uživatele (texty do souborů, varování) */
  t: (ref: LabelRef, params?: Record<string, string>) => string;
  /** zapnuté moduly tenanta (obsluha jiného modulu se podle toho vypne) */
  modules?: ReadonlySet<string>;
  /**
   * Náhled před uložením (`previewRecord`): `beforeSave` se volá, ale zápis se vrátí zpět
   * a `afterSave` neproběhne. Obsluha, která zakládá jiné záznamy, to tu musí přeskočit —
   * v náhledu by ukázala odkaz na záznam, který po vrácení transakce neexistuje.
   */
  preview?: boolean;
}

export type ValidationErrors = Record<string, LabelRef>;

/** Soubor ke stažení z akce. */
export interface DownloadFile {
  name: string;
  mime: string;
  data: Buffer | string;
}

/** Soubor nahraný k akci (import výpisu apod.). */
export interface ActionFile {
  name: string;
  data: Buffer;
}

/** Chyba pro uživatele — text je label. */
export class UserError extends Error {
  constructor(
    public label: LabelRef,
    public params: Record<string, string> = {},
    public fields?: ValidationErrors,
  ) {
    super(label);
  }
}

/** Výsledek akce: po doběhnutí otevřít záznam (např. vzniklý koncept e-mailu). */
/** Upozornění nad detailem záznamu (`ObjectHandlers.notice`). */
export interface RecordNotice {
  intent: "info" | "warning";
  text: string;
}

export interface ActionOutcome {
  open?: { object: string; id: string };
  /** zpráva uživateli (toast); `warn` = varování (např. e-mail se neodeslal, otevře se koncept) */
  message?: string;
  warn?: boolean;
  /** otevřít stránku aplikace (např. Zkouška váhy v prohlížeči) */
  href?: string;
  /** ukázat QR kód (platba: text SPAYD) s popiskem */
  qr?: { text: string; caption: string };
}

export interface ObjectHandlers {
  /** může upravit data (dopočet polí) nebo vrátit chyby */
  beforeSave?: (ctx: EventContext, data: RecordData, isNew: boolean) => void | ValidationErrors | Promise<void | ValidationErrors>;
  afterSave?: (ctx: EventContext, data: RecordData, isNew: boolean) => void | Promise<void>;
  /** vrátí label chyby, pokud mazání nelze povolit */
  beforeDelete?: (ctx: EventContext, data: RecordData) => void | LabelRef | Promise<void | LabelRef>;
  /** po smazání (např. přepočet součtů hlavičky dokladu) */
  afterDelete?: (ctx: EventContext, data: RecordData) => void | Promise<void>;
  /** Sloučit: úpravy ponechaného záznamu (vrací změněná pole) nebo UserError = sloučení odmítnout */
  merge?: (ctx: EventContext, target: RecordData, others: RecordData[]) => RecordData | void | Promise<RecordData | void>;
  /** akce nad záznamem (tlačítka ve formuláři), klíč = id akce z ObjectDef.actions */
  actions?: Record<string, (ctx: EventContext, record: RecordData, file?: ActionFile, input?: RecordData) => Promise<void | ActionOutcome>>;
  /** akce, které vrací soubor ke stažení (XML pro úřad, PDF…); klíč = id akce */
  downloads?: Record<string, (ctx: EventContext, record: RecordData) => Promise<DownloadFile>>;
  /** původce záznamu pro workflow (komu jde úkol), když to není ten, kdo ho založil — null = nevím */
  originator?: (ctx: EventContext, record: RecordData) => Promise<string | null>;
  /**
   * Import: hodnoty pro nové záznamy podle celého souboru (např. výkaz podle nejstaršího a nejnovějšího data).
   * Dostane převedené hodnoty všech řádků (bez odkazů); vrácená pole se doplní novým záznamům, které je nemají.
   */
  importDefaults?: (ctx: EventContext, rows: RecordData[]) => Promise<RecordData | void>;
  /** Import svázaného záznamu (`ObjectDef.importLines`): doplní nový záznam z nadřazeného před uložením (povinná pole) */
  fromParent?: (ctx: EventContext, parent: RecordData, data: RecordData) => void | Promise<void>;
  /** soubory přiložené k e-mailu dokladu vedle PDF (výkaz práce k faktuře v Excelu…); prázdné = nic navíc */
  mailAttachments?: (ctx: EventContext, record: RecordData) => Promise<{ name: string; type: string; data: Buffer }[]>;
  /** upozornění nad detailem záznamu (koncept e-mailu na testovacím serveru: komu zpráva skutečně půjde) */
  notice?: (ctx: EventContext, record: RecordData) => Promise<RecordNotice | null>;
  /**
   * pojmenované události, které vyvolá logika modulu (`DataApi.fire`), např. `bank.statement` „imported“ po importu
   * výpisu — rozšíření se tak napojí na krok jádra bez kódu v jádru; běží ve stejné transakci
   */
  on?: Record<string, (ctx: EventContext, record: RecordData) => Promise<void>>;
}

export interface ExtensionDef {
  id: string;
  label: LabelRef;
  description: LabelRef;
  /** "public" = ostatní tenanti si ho mohou zapnout; jinak jen vlastník */
  visibility: "public" | "private";
  /** id tenanta, který rozšíření vlastní (u veřejných autor) */
  owner: string;
  dependsOn: string[];
  /** prefix labelů rozšíření, např. "XRATING" → "@XRATING:Rating"; začíná X */
  labelPrefix: string;
  labels: LabelFile;
  /** pole navíc na objektech core — ukládají se do `ext` */
  fields?: Record<string, Record<string, FieldDef>>;
  handlers?: Record<string, ObjectHandlers>;
  /**
   * tlačítka navíc na objektech core (např. „Doplnit partnery“ na deníku); obsluha je v `handlers[objekt].actions`.
   * Ukážou se jen ve firmách, kde je rozšíření zapnuté.
   */
  actions?: Record<string, NonNullable<ObjectDef["actions"]>>;
  /**
   * vlastní tabulky, menu, dávky a výchozí nastavení rozšíření (pravidla, nastavení, importy) — běžný modul,
   * jehož id je `labelPrefix` malými písmeny (XNADACE → xnadace); labely bere z rozšíření. Zapíná se s rozšířením.
   */
  module?: Omit<ModuleDef, "id" | "labels" | "label" | "description" | "extension"> & { label?: LabelRef; description?: LabelRef };
  /** podrobný popis do katalogu (co dělá, jak nastavit) */
  help?: LabelRef;
  /** slova pro vyhledávání v katalogu */
  keywords?: string[];
}

/** Modul rozšíření (vlastní objekty) jako běžný modul registru. */
export function extensionModule(x: ExtensionDef): ModuleDef | null {
  if (!x.module) return null;
  return { ...x.module, id: x.labelPrefix.toLowerCase(), label: x.module.label ?? x.label, description: x.module.description ?? x.description, labels: { cs: {}, en: {} }, extension: x.id };
}

export function defineExtension(def: ExtensionDef): ExtensionDef {
  if (!/^[a-z][a-z0-9-]*$/.test(def.id)) throw new Error(`Rozšíření ${def.id}: neplatné id`);
  if (!/^X[A-Z0-9]+$/.test(def.labelPrefix))
    throw new Error(`Rozšíření ${def.id}: prefix labelů musí začínat X (core labely nelze přepsat)`);
  return def;
}

// ---------------------------------------------------------------------------
// Registr
// ---------------------------------------------------------------------------

export interface Registry {
  modules: Map<string, ModuleDef>;
  objects: Map<string, ObjectDef>;
  enums: Map<string, EnumDef>;
  extensions: Map<string, ExtensionDef>;
  /** core moduly obsluhují vlastní logiku přes stejné události jako rozšíření */
  coreHandlers: Map<string, ObjectHandlers[]>;
}

export function buildRegistry(
  modules: ModuleDef[],
  extensions: ExtensionDef[] = [],
  coreHandlers: Record<string, ObjectHandlers>[] = [],
): Registry {
  const reg: Registry = {
    modules: new Map(),
    objects: new Map(),
    enums: new Map(),
    extensions: new Map(),
    coreHandlers: new Map(),
  };
  for (const m of modules) {
    if (reg.modules.has(m.id)) throw new Error(`Modul ${m.id} je registrován dvakrát`);
    reg.modules.set(m.id, m);
    for (const e of m.enums ?? []) reg.enums.set(e.id, e);
    for (const o of m.objects) {
      if (reg.objects.has(o.id)) throw new Error(`Objekt ${o.id} je registrován dvakrát`);
      reg.objects.set(o.id, o);
    }
  }
  for (const m of modules) {
    for (const d of m.dependsOn) {
      if (!reg.modules.has(d)) throw new Error(`Modul ${m.id} závisí na neznámém modulu ${d}`);
    }
    for (const o of m.objects) {
      for (const [name, f] of Object.entries(o.fields)) {
        if (f.edt.kind === "ref") {
          const target = reg.objects.get(f.edt.refObject!);
          if (!target) throw new Error(`${o.id}.${name}: neznámý cíl odkazu ${f.edt.refObject}`);
          const tm = moduleOf(target.id);
          if (tm !== m.id && !f.optionalRef && !dependencyClosure(reg, [m.id]).has(tm))
            throw new Error(`${o.id}.${name}: modul ${m.id} musí záviset na ${tm}`);
          if (o.scope === "tenant" && target.scope === "company")
            throw new Error(`${o.id}.${name}: sdílený objekt nemůže odkazovat na objekt firmy`);
        }
        if (f.edt.kind === "enum" && !reg.enums.has(f.edt.enumId!))
          throw new Error(`${o.id}.${name}: neznámý výčet ${f.edt.enumId}`);
      }
    }
  }
  for (const x of extensions) {
    if (reg.extensions.has(x.id)) throw new Error(`Rozšíření ${x.id} je registrováno dvakrát`);
    reg.extensions.set(x.id, x);
    for (const objectId of [...Object.keys(x.fields ?? {}), ...Object.keys(x.handlers ?? {}), ...Object.keys(x.actions ?? {})]) {
      if (!reg.objects.has(objectId)) throw new Error(`Rozšíření ${x.id}: neznámý objekt ${objectId}`);
    }
  }
  for (const set of coreHandlers) {
    for (const [objectId, h] of Object.entries(set)) {
      if (!reg.objects.has(objectId)) throw new Error(`Obsluha pro neznámý objekt ${objectId}`);
      reg.coreHandlers.set(objectId, [...(reg.coreHandlers.get(objectId) ?? []), h]);
    }
  }
  return reg;
}

/** Moduly včetně všech jejich závislostí. */
export function dependencyClosure(reg: Registry, ids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  const visit = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    reg.modules.get(id)?.dependsOn.forEach(visit);
  };
  for (const id of ids) visit(id);
  return out;
}

/** Moduly, které na daném modulu (přímo či nepřímo) závisí. */
export function dependents(reg: Registry, id: string): string[] {
  return [...reg.modules.values()]
    .filter((m) => m.id !== id && dependencyClosure(reg, [m.id]).has(id))
    .map((m) => m.id);
}
