/**
 * Obecná datová služba — jediný kód, který čte a zapisuje data objektů.
 * Žádný modul nemá vlastní CRUD; vše jde přes definice objektů.
 *
 * Každá operace:
 *  - běží v transakci tenanta (RLS, src/server/db.ts)
 *  - ověří zapnutý modul a firmu
 *  - převede a ověří hodnoty podle typů polí
 *  - ověří, že odkazy míří na záznamy téhož tenanta/firmy
 *  - spustí události core a zapnutých rozšíření
 *  - hlídá souběžné úpravy (version) a zapisuje audit
 */
import { isTestServer } from "@/lib/server-mode";
import { copyDatTemplates, datCompanyId, fillDatFrom, markDatLocal, propagateDat } from "./dat";
import { Prisma } from "@/generated/prisma/client";
import type { PrismaClient } from "@/generated/prisma/client";
import type { FieldDef, ObjectDef } from "@/core/object";
import { actionAllowed, columnName, delegateName } from "@/core/object";
import { DATA_KINDS } from "@/core/data-kind";
import {
  UserError,
  type ActionFile,
  type ActionOutcome,
  type DataApi,
  type DownloadFile,
  type EventContext,
  type FileInfo,
  type ObjectHandlers,
  type RecordData,
  type RecordNotice,
  type ValidationErrors,
} from "@/core/module";
import { coerce, missingMandatory, normalizeRecord } from "@/core/validate";
import { labelTable, registry } from "@/registry";
import { fillLabel, resolveLabel } from "@/core/labels";
import type { Lang } from "@/core/labels";
import { ADMIN, can, type Level, type Perms } from "@/core/security";
import { prisma, withTenant, type Tx } from "./db";
import { fieldWhere, orderByFor } from "./filter-where";
import { setupCompany } from "./setup";
import { defaultStorage, storageFor } from "./storage";
import { cancelRecordWorkflows, flushWorkflow, queueWorkflow, workflowLock } from "./workflow";
import { moduleSet } from "./modules";
import { SECRET_MASK, isEncrypted, sealSecret } from "./secrets";
import { detachMember, virtualBeforeSave } from "./virtual";

export interface Ctx {
  tenantId: string;
  userId: string;
  companyId: string | null;
  role: string;
  /** oprávnění uživatele (src/core/security.ts) */
  perms: Perms;
  modules: Set<string>;
  extensions: Set<string>;
  /** jazyk uživatele (výchozí čeština) */
  lang?: Lang;
  /** jméno uživatele (autor příspěvků) */
  userName?: string;
  /**
   * sdílené číselníky aktuální firmy: objekt → firma, ve které leží (virtuální
   * společnost). Doplní inTenant; prázdné = vše vlastní.
   */
  shared?: Record<string, string>;
  /** varování z obsluh během požadavku (DataApi.warn) — přeložené texty pro UI */
  warnings?: string[];
  /** aktivní finanční dimenze (pořadí → název) — popisky a viditelnost polí dim1…dim6 */
  dims?: { slot: number; name: string; id?: string }[];
  /** přihlášený člověk (relace z `auth.ts`); dávky, portály, e-shop a API ne — kdo „osobně“ odeslal e-mail apod. */
  human?: boolean;
  /** uživatelé s přístupem k aktuální firmě (výběr v polích typu uživatel) */
  users?: { id: string; name: string; role?: string }[];
  /** všichni aktivní uživatelé organizace (pole typu uživatel s `FieldDef.allUsers`) */
  tenantUsers?: { id: string; name: string; role?: string }[];
  /**
   * firmy, do kterých uživatel smí (superuživatel všechny) — doplní `auth.ts`.
   * Jediný zdroj pro `ListParams.acrossCompanies`; bez něj se čte jen aktuální firma.
   */
  userCompanies?: { id: string; code: string; name: string }[];
}

export interface ListParams {
  q?: string;
  sort?: string;
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
  /** přesná shoda na polích (např. řádky dokladu: { voucherId }) */
  filter?: RecordData;
  /** filtry sloupců gridu, syntaxe viz src/core/filter.ts */
  filters?: Record<string, string>;
  lang?: Lang;
  /** jen pro serverový kód (export) — větší stránky než povolí grid */
  maxPageSize?: number;
  /** součty číselných sloupců gridu za celý výběr (ne jen stránku) */
  totals?: boolean;
  /**
   * Číst napříč firmami uživatele (`Ctx.userCompanies`) místo jen aktuální — osobní přehledy,
   * které nesmí skončit na hranici firmy (Moje úkoly). Jen pro čtení a jen objekty se `scope: "company"`;
   * zápis, mazání a akce zůstávají vždy ve firmě. Bez `Ctx.userCompanies` (dávka, API) se nic nerozšíří.
   */
  acrossCompanies?: boolean;
}

export interface ListResult {
  rows: RecordData[];
  total: number;
  page: number;
  pageSize: number;
  /** pole → součet (text, 2 desetinná místa), jen když se o něj žádalo */
  totals?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Pomocné
// ---------------------------------------------------------------------------

interface Delegate {
  findFirst(args: unknown): Promise<RecordData | null>;
  findMany(args: unknown): Promise<RecordData[]>;
  count(args: unknown): Promise<number>;
  create(args: unknown): Promise<RecordData>;
  updateMany(args: unknown): Promise<{ count: number }>;
  deleteMany(args: unknown): Promise<{ count: number }>;
  aggregate(args: unknown): Promise<{ _sum?: Record<string, Prisma.Decimal | null> }>;
}

const delegate = (tx: Tx, def: ObjectDef) => (tx as unknown as Record<string, Delegate>)[delegateName(def.table)];

/** „DOD00001 · Masna Novák“ — titulek s připojeným názvem odkazu (titleRef). */
/**
 * Název připojovaný ke kódu v odkazech a výběru (standard všech lookupů):
 * položka „P001 · Klobása“, účet „311000 · Odběratelé“. Jen když titulek je kód
 * (titulek není sám název) a objekt nemá titleRef (ten připojí název subjektu).
 */
export function nameFieldOf(def: ObjectDef): string | null {
  if (def.titleRef) return null;
  for (const n of ["name", "description"]) if (n !== def.titleField && def.fields[n] && def.fields[n].edt.kind === "string") return n;
  return null;
}

const joinTitle = (a: unknown, b: unknown) => [a, b].filter((x) => x !== null && x !== undefined && String(x) !== "").map(String).join(" · ");

export function getObject(objectId: string): ObjectDef {
  const def = registry.objects.get(objectId);
  if (!def) throw new UserError("@SYS:InvalidValue");
  return def;
}

/** Pole objektu doplněná zapnutými rozšířeními (ukládají se do ext). */
export function extFields(ctx: Pick<Ctx, "extensions">, objectId: string): Record<string, FieldDef> {
  const out: Record<string, FieldDef> = {};
  for (const id of ctx.extensions) {
    Object.assign(out, registry.extensions.get(id)?.fields?.[objectId] ?? {});
  }
  return out;
}

/** Akce objektu včetně tlačítek zapnutých rozšíření. */
export function objectActions(ctx: Pick<Ctx, "extensions">, objectId: string): NonNullable<ObjectDef["actions"]> {
  const own = registry.objects.get(objectId)?.actions ?? [];
  const ext = [...ctx.extensions].flatMap((id) => registry.extensions.get(id)?.actions?.[objectId] ?? []);
  const all = ext.length ? [...own, ...ext] : own;
  // akce jen pro testovací server (vyčištění dat firmy) se na produkci nenabízí ani nespustí
  return all.some((a) => a.testOnly) && !isTestServer() ? all.filter((a) => !a.testOnly) : all;
}

export function handlersFor(ctx: Ctx, objectId: string): ObjectHandlers[] {
  const list = [...(registry.coreHandlers.get(objectId) ?? [])];
  for (const id of ctx.extensions) {
    const h = registry.extensions.get(id)?.handlers?.[objectId];
    if (h) list.push(h);
  }
  return list;
}

/**
 * Zapnutý modul, vybraná firma a oprávnění uživatele. Systémové operace
 * (logika modulů přes DataApi — např. účtování dokladu) oprávnění nekontrolují,
 * kontroluje se operace uživatele, která je spustila.
 */
function assertAccess(ctx: Ctx, def: ObjectDef, need: Exclude<Level, "none">, system: boolean) {
  const mod = def.id.split(".")[0];
  if (!ctx.modules.has(mod)) throw new UserError("@SYS:InvalidValue");
  if (def.scope === "company" && !ctx.companyId) throw new UserError("@SYS:NoCompany");
  if (!system && !can(ctx.perms, def.id, need)) throw new UserError("@SYS:NoAccess");
}

/** Firma, ve které leží data objektu: vlastní, nebo virtuální společnost (sdílený číselník). */
/** Číselník Společných dat (`datLayer`) nebo jeho vlastní řádek (pole formátu výpisu). */
let datObjects: Set<string> | null = null;
const datRelated = (def: ObjectDef) =>
  (datObjects ??= new Set(
    [...registry.objects.values()].filter((p) => p.datLayer).flatMap((p) => [p.id, ...(p.lines ?? []).filter((l) => l.owned !== false).map((l) => l.object)]),
  )).has(def.id);

export const dataCompany = (ctx: Ctx, def: ObjectDef): string | null => (def.scope === "company" ? (ctx.shared?.[def.id] ?? ctx.companyId) : null);

const scopeWhere = (ctx: Ctx, def: ObjectDef): RecordData =>
  def.scope === "company"
    ? { tenantId: ctx.tenantId, companyId: dataCompany(ctx, def) }
    : def.companyField && !ctx.perms.admin
      ? { tenantId: ctx.tenantId, [def.companyField]: ctx.companyId ?? "-" }
      : { tenantId: ctx.tenantId };

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** Pole, která uživatel nesmí vidět (`FieldDef.readWith` bez práva číst daný objekt). */
export function restrictedFields(ctx: Ctx, def: ObjectDef): string[] {
  return Object.entries(def.fields)
    .filter(([, f]) => f.readWith && !can(ctx.perms, f.readWith, "read"))
    .map(([n]) => n);
}

/** Záznam bez polí, která uživatel nesmí vidět (navenek: UI, export, API). */
export function hideRestricted(ctx: Ctx, def: ObjectDef, row: RecordData): RecordData {
  const hide = restrictedFields(ctx, def);
  if (!hide.length) return row;
  const out = { ...row };
  for (const n of hide) delete out[n];
  return out;
}

/** Tajné údaje navenek (UI, export, historie) jen jako maska. */
export function maskSecrets(def: ObjectDef, row: RecordData): RecordData {
  const out = { ...row };
  for (const [name, f] of Object.entries(def.fields)) if (f.secret) out[name] = row[name] ? SECRET_MASK : null;
  return out;
}

/** Prisma → prosté hodnoty (Decimal → text, datum → YYYY-MM-DD). */
function serialize(def: ObjectDef, row: RecordData): RecordData {
  const out: RecordData = {
    id: row.id,
    version: row.version,
    ext: row.ext ?? {},
    createdAt: (row.createdAt as Date | undefined)?.toISOString(),
    updatedAt: (row.updatedAt as Date | undefined)?.toISOString(),
  };
  if (def.scope === "company") out.companyId = row.companyId;
  for (const [name, f] of Object.entries(def.fields)) {
    const v = row[name];
    if (v === null || v === undefined) out[name] = null;
    else if (f.edt.kind === "decimal") out[name] = (v as Prisma.Decimal).toFixed(f.edt.scale ?? 2);
    else if (f.edt.kind === "date") out[name] = isoDate(v as Date);
    else if (f.edt.kind === "datetime") out[name] = (v as Date).toISOString();
    else out[name] = v;
  }
  return out;
}

/** prosté hodnoty → Prisma */
const RANGE_OPS = ["gt", "gte", "lt", "lte"] as const;

function toDb(def: ObjectDef, data: RecordData, where = false): RecordData {
  const out: RecordData = {};
  for (const [name, f] of Object.entries(def.fields)) {
    if (!(name in data)) continue;
    const v = data[name];
    const conv = (x: unknown) => (x !== null && f.edt.kind === "date" ? new Date(`${x}T00:00:00Z`) : x);
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      // rozsah pro DataApi.find: { gte: "2026-01-01", lte: "2026-12-31" }; výčet: { in: ["new", "ready"] }; { not: null } = vyplněné
      const r: RecordData = {};
      for (const op of RANGE_OPS) if (op in (v as RecordData)) r[op] = conv((v as RecordData)[op]);
      if ("not" in (v as RecordData)) r.not = conv((v as RecordData).not);
      const list = (v as RecordData).in;
      if (Array.isArray(list)) r.in = list.map(conv);
      out[name] = r;
    } else out[name] = conv(v);
  }
  // id: jeden záznam nebo { in: [...] } (DataApi.find) – dřív se tiše vynechalo a find vrátil vše
  if (where && "id" in data && !("id" in def.fields)) {
    const v = data.id;
    const list = v !== null && typeof v === "object" && !Array.isArray(v) ? (v as RecordData).in : undefined;
    if (Array.isArray(list)) out.id = { in: list.map(String) };
    else if (typeof v === "string") out.id = v;
  }
  return out;
}

function formatSeq(format: string, n: number, date: Date): string {
  return format
    .replace(/\{YYYY\}/g, String(date.getUTCFullYear()))
    .replace(/\{YY\}/g, String(date.getUTCFullYear()).slice(2))
    .replace(/\{(#+)\}/, (_, h: string) => String(n).padStart(h.length, "0"));
}

function prismaError(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2002") throw new UserError("@SYS:Duplicate");
    if (e.code === "P2003") throw new UserError("@SYS:InUse");
  }
  throw e;
}

// ---------------------------------------------------------------------------
// Paměť čtení transakce
// ---------------------------------------------------------------------------

/**
 * Čtení `get` / `find` v jedné transakci se pamatuje: logika dokladů čte stejnou hlavičku, partnera, účty
 * a parametry opakovaně (řádek faktury 6× hlavičku). Zápis objektu přes `save` / `remove` zahodí paměť
 * toho objektu; kód, který zapisuje mimo ně (hromadné `updateMany`, SQL, návrat k savepointu), volá
 * `forgetReads(tx)`. Volající dostává vždy kopii. Paměť zaniká s transakcí.
 */
const READS = new WeakMap<object, Map<string, Map<string, RecordData | RecordData[] | null>>>();
const READ_LIMIT = 5000;
const FIND_CACHE_MAX_ROWS = 500;
const clone = <T>(v: T): T => (v === null ? v : structuredClone(v));

/** Zahodit paměť čtení transakce (celou, nebo jen objektů) — po zápisu mimo `save` / `remove`. */
export function forgetReads(tx: object, objectIds?: string[]) {
  forgetSetupReads(objectIds);
  markDirty(tx, objectIds);
  const m = READS.get(tx);
  if (!m) return;
  if (!objectIds) m.clear();
  else for (const o of objectIds) m.delete(o);
}

// ---------------------------------------------------------------------------
// Paměť nastavení v procesu (přes transakce jednoho dokladu)
// ---------------------------------------------------------------------------

/**
 * Nastavení čte každá transakce znovu: založení faktury se třemi řádky jsou čtyři transakce (hlavička a tři
 * řádky, každá vlastní požadavek) a v každé se znovu čtou tytéž parametry, skupiny, platební podmínky a účty.
 * Hodnoty **nastavení** se proto pamatují krátce i mezi transakcemi (`SETUP_TTL`).
 *
 * Bezpečnost: pamatují se jen objekty druhu „nastavení“ (`DATA_KINDS`) a měny — nikdy kmenová data, doklady,
 * uživatelé ani relace. Klíč nese organizaci i firmu (žádné míchání nájemců). Zápis přes `save` / `remove`
 * i `forgetReads` paměť v tomto procesu zahodí okamžitě; druhá instance appky ji drží nejdéle TTL, proto
 * TTL krátké. Čísla z řad to neovlivní — `nextNumber` si je bere zámkem přes SQL, ne přes `find`.
 * Vypnutí: `SHANON_SETUP_CACHE=off`, delší/kratší paměť `SHANON_SETUP_TTL` (ms).
 */
const SETUP_CACHE = new Map<string, Map<string, { at: number; v: RecordData | RecordData[] | null }>>();
// v testech vypnuto: testy mění nastavení i mimo datovou službu a čekají, že se změna projeví hned
const SETUP_TTL = process.env.SHANON_SETUP_CACHE === "off" || process.env.VITEST ? 0 : Math.max(0, Number(process.env.SHANON_SETUP_TTL ?? 5000) || 0);
const SETUP_LIMIT = 5000;
/** měny jsou číselník organizace (mimo `DATA_KINDS`, které nese jen objekty firmy) */
const SETUP_EXTRA = new Set(["sys.currency"]);

const setupCacheable = (objectId: string) => SETUP_TTL > 0 && (DATA_KINDS.get(objectId)?.kind === "setup" || SETUP_EXTRA.has(objectId));

/**
 * Objekty, do kterých transakce zapsala. Co si taková transakce přečte, je její nepotvrzený stav — do paměti
 * procesu to nesmí (po návratu transakce by tam zůstala hodnota, která nikdy neplatila). `null` = zapsala
 * neznámo kam (hromadný zápis, návrat k savepointu), z té transakce se nepamatuje nic.
 */
const DIRTY = new WeakMap<object, Set<string> | null>();

function markDirty(tx: object, objectIds?: string[]) {
  if (!objectIds) return void DIRTY.set(tx, null);
  const cur = DIRTY.get(tx);
  if (cur === null) return;
  if (!cur) DIRTY.set(tx, new Set(objectIds));
  else for (const o of objectIds) cur.add(o);
}

/** Smí se čtení tohoto objektu uložit do paměti procesu? (Transakce do něj nesmí být zapsala.) */
function setupWritable(tx: object, objectId: string): boolean {
  const d = DIRTY.get(tx);
  return d !== null && !d?.has(objectId);
}

/** Zahodit paměť nastavení v procesu (celou, nebo jen objektů). */
export function forgetSetupReads(objectIds?: string[]) {
  if (!objectIds) SETUP_CACHE.clear();
  else for (const o of objectIds) SETUP_CACHE.delete(o);
}

function setupRead(objectId: string, key: string): { v: RecordData | RecordData[] | null } | null {
  const m = SETUP_CACHE.get(objectId);
  const e = m?.get(key);
  if (!e) return null;
  if (Date.now() - e.at > SETUP_TTL) {
    m!.delete(key);
    return null;
  }
  return e;
}

function setupWrite(objectId: string, key: string, v: RecordData | RecordData[] | null) {
  let m = SETUP_CACHE.get(objectId);
  if (!m) SETUP_CACHE.set(objectId, (m = new Map()));
  if (m.size > SETUP_LIMIT) m.clear();
  m.set(key, { at: Date.now(), v: clone(v) });
}

function readCache(tx: object, objectId: string) {
  let m = READS.get(tx);
  if (!m) READS.set(tx, (m = new Map()));
  let o = m.get(objectId);
  if (!o) {
    let n = 0;
    for (const x of m.values()) n += x.size;
    if (n > READ_LIMIT) m.clear(); // dlouhé dávky: paměť nesmí růst bez omezení
    m.set(objectId, (o = new Map()));
  }
  return o;
}

// ---------------------------------------------------------------------------
// Operace v rámci transakce
// ---------------------------------------------------------------------------

export class Session {
  constructor(
    public tx: Tx,
    public ctx: Ctx,
    /** systémová operace (bez kontroly oprávnění uživatele) */
    public system = false,
  ) {}

  /** stejná transakce, ale bez kontroly oprávnění — pro interní kroky */
  sys(): Session {
    return this.system ? this : new Session(this.tx, this.ctx, true);
  }

  eventCtx(objectId: string, preview = false): EventContext {
    return {
      ...(preview ? { preview: true } : {}),
      tenantId: this.ctx.tenantId,
      companyId: this.ctx.companyId,
      userId: this.ctx.userId,
      userName: this.ctx.userName,
      users: this.ctx.users,
      objectId,
      data: this.api(),
      t: (ref, params) => fillLabel(resolveLabel(labelTable, ref, this.ctx.lang ?? "cs"), params),
      modules: this.ctx.modules,
    };
  }

  /**
   * Zrcadlo: záznamy z jiného prostředí (TEST ← PROD) zapíše přímo do tabulky se stejným id — bez obsluh, číslování,
   * zámků a upozornění. Jen pole definice (z JSON API: datum jako text); `extra` = pevné hodnoty (příznak zrcadla).
   * Stávající záznamy načte jedním dotazem; zapisuje jen změněné. Vrací počty nových a změněných.
   */
  async mirrorUpsert(objectId: string, rows: RecordData[], extra: RecordData = {}): Promise<{ new: number; changed: number }> {
    const def = registry.objects.get(objectId);
    if (!def || !this.system) throw new UserError("@SYS:InvalidValue");
    const d = delegate(this.tx, def);
    forgetReads(this.tx, [objectId]);
    const ids = rows.map((r) => String(r.id ?? ""));
    if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new UserError("@SYS:InvalidValue");
    const have = new Map((await d.findMany({ where: { id: { in: ids }, tenantId: this.ctx.tenantId } })).map((r) => [String(r.id), r]));
    const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
    const out = { new: 0, changed: 0 };
    for (const [n, row] of rows.entries()) {
      const input: RecordData = { ...extra };
      for (const [k, f] of Object.entries(def.fields)) {
        if (k in extra || !(k in row)) continue;
        const v = row[k];
        // druh pole se mezi prostředími může lišit (PROD starší verze): datum → datum a čas i naopak
        input[k] =
          v === undefined || v === ""
            ? null
            : f.edt.kind === "date" && typeof v === "string"
              ? v.slice(0, 10)
              : f.edt.kind === "datetime" && typeof v === "string" && !Number.isNaN(Date.parse(v))
                ? new Date(v).toISOString()
                : v;
      }
      const values = toDb(def, input);
      const before = have.get(ids[n]);
      if (!before) {
        await d.create({ data: { ...values, id: ids[n], tenantId: this.ctx.tenantId, ...(def.scope === "company" ? { companyId: this.ctx.companyId } : {}), createdBy: this.ctx.userId, updatedBy: this.ctx.userId } });
        out.new++;
        continue;
      }
      const same = Object.entries(values).every(([k, v]) => norm(v) === norm(before[k]) || (norm(v) !== "" && Number.isFinite(Number(v)) && Number(v) === Number(before[k])));
      if (same) continue;
      await d.updateMany({ where: { id: ids[n], tenantId: this.ctx.tenantId }, data: { ...values, updatedBy: this.ctx.userId, version: { increment: 1 } } });
      out.changed++;
    }
    return out;
  }

  api(): DataApi {
    const s = this.sys();
    return {
      companyId: this.ctx.companyId,
      get: (o, id) => s.get(o, id),
      find: (o, where, opts) => s.find(o, where, opts?.take, opts?.orderBy),
      create: (o, data) => s.save(o, null, data, { system: true }),
      update: (o, id, data) => s.save(o, id, data, { system: true }),
      remove: (o, id) => s.remove(o, id),
      nextNumber: (seq, date) => s.nextNumber(seq, date),
      claimGlobalKey: (ns, key, ownerId) => s.claimGlobalKey(ns, key, ownerId),
      defer: (key, fn) => {
        const d = deferred.get(this.tx) ?? { todo: new Map(), running: new Set() };
        deferred.set(this.tx, d);
        if (!d.running.has(key) && !d.todo.has(key)) d.todo.set(key, fn);
      },
      warn: (ref, params) => {
        const text = fillLabel(resolveLabel(labelTable, ref, this.ctx.lang ?? "cs"), params);
        if (this.ctx.warnings && !this.ctx.warnings.includes(text)) this.ctx.warnings.push(text);
      },
      createdBy: (o, id) => s.createdBy(o, id),
      userName: (u) => s.userName(u),
      copyAttachments: (fo, fid, to, tid) => s.copyAttachments(fo, fid, to, tid),
      files: (q) => s.files(q),
      setFileType: (id, docType) => s.setFileType(id, docType),
      moveField: (from, to) => s.moveField(from, to),
      matching: (o, ids, pairs) => s.matchingIds(o, ids, pairs),
      display: (o, ids, fields) => s.display(o, ids, fields),
      t: (ref, params) => fillLabel(resolveLabel(labelTable, ref, this.ctx.lang ?? "cs"), params),
      fire: async (o, event, record) => {
        for (const h of handlersFor(this.ctx, o)) if (h.on?.[event]) await h.on[event](s.eventCtx(o), record);
      },
    };
  }

  /**
   * Soubory příloh záznamů aktuální firmy (`DataApi.files`): jedním dotazem přílohy, pak za každý objekt jeden dotaz
   * na záznamy firmy. Vynechá soubory v polích obrázků a podpisy (logo, fotka položky).
   */
  async files(q: { ids?: string[]; objects?: string[] }): Promise<FileInfo[]> {
    if ((q.ids && !q.ids.length) || (q.objects && !q.objects.length)) return [];
    const refs = await this.tx.sysDocuRef.findMany({
      where: { tenantId: this.ctx.tenantId, kind: "file", ...(q.ids ? { id: { in: q.ids } } : {}), ...(q.objects ? { objectId: { in: q.objects } } : {}) },
      select: { id: true, objectId: true, recordId: true, name: true, mime: true, size: true, docType: true, internal: true, createdAt: true, createdBy: true },
      orderBy: { createdAt: "asc" },
    });
    const byObject = new Map<string, typeof refs>();
    for (const r of refs) if (r.docType !== "signature") byObject.set(r.objectId, [...(byObject.get(r.objectId) ?? []), r]);
    const out: FileInfo[] = [];
    for (const [objectId, list] of byObject) {
      const def = registry.objects.get(objectId);
      if (!def) continue;
      const images = Object.entries(def.fields).filter(([, f]) => f.image).map(([n]) => n);
      const rows = (await delegate(this.tx, def).findMany({
        where: { id: { in: [...new Set(list.map((r) => r.recordId))] }, ...scopeWhere(this.ctx, def) },
        select: { id: true, ...Object.fromEntries(images.map((n) => [n, true])) },
      })) as RecordData[];
      const have = new Set(rows.map((r) => String(r.id)));
      const imageIds = new Set(rows.flatMap((r) => images.map((n) => r[n]).filter(Boolean).map(String)));
      for (const r of list) if (have.has(r.recordId) && !imageIds.has(r.id)) out.push(r);
    }
    return out;
  }

  /** Druh přílohy bez kontroly práv (logika modulu: typ dokumentu v DMS se propíše k příloze). */
  /**
   * Mazání „konečného“ záznamu: odkazy jiných záznamů na něj se vynulují (s historií změn) — u transakce (deník
   * vyúčtování na akci, akce na vytěženém dokladu) každý nepovinný, u kmenových dat a nastavení jen systémová zpětná vazba
   * (pole jen ke čtení), aby doklady neztratily položku / partnera. Ostatní odkaz mazání zastaví a hláška řekne, který záznam.
   * Ochrany agend (zaúčtovaný doklad) řeší jejich `beforeDelete` dřív.
   */
  private async releaseReferences(objectId: string, id: string): Promise<void> {
    const sys = this.sys();
    const blockers: string[] = [];
    const trans = DATA_KINDS.get(objectId)?.kind === "trans";
    for (const r of referencesTo(objectId)) {
      if (r.object === objectId && r.field === "id") continue;
      let rows: RecordData[];
      try {
        rows = await sys.find(r.object, { [r.field]: id }, 101);
      } catch {
        continue; // objekt z vypnutého modulu
      }
      if (!rows.length) continue;
      const rdef = getObject(r.object);
      // zaúčtovaný / zamčený záznam svůj odkaz neztratí
      const locked = (x: RecordData) => x.status === "posted" || (!!rdef.lockedWhen && x[rdef.lockedWhen.field] === rdef.lockedWhen.equals);
      if (r.mandatory || (!trans && !r.readOnly) || rows.some(locked)) {
        const label = fillLabel(resolveLabel(labelTable, rdef.label, this.ctx.lang ?? "cs"), {});
        for (const x of rows.filter((y) => r.mandatory || (!trans && !r.readOnly) || locked(y)).slice(0, 3)) blockers.push(`${label} ${String(x[rdef.titleField] ?? "").trim()}`.trim());
        if (rows.length > 3) blockers.push("…");
        continue;
      }
      await delegate(this.tx, rdef).updateMany({ where: { [r.field]: id, ...scopeWhere(this.ctx, rdef) }, data: { [r.field]: null } });
      forgetReads(this.tx, [r.object]);
      for (const x of rows) await this.audit(r.object, String(x.id), "update", { [r.field]: id }, { [r.field]: null });
    }
    if (blockers.length) throw new UserError("@SYS:InUseBy", { list: [...new Set(blockers)].slice(0, 6).join(", ") });
  }

  /** DataApi.moveField: jedním UPDATE za tabulku (nezávisí na počtu záznamů), bez událostí — jen údržba logiky modulu. */
  async moveField(from: string, to: string): Promise<number> {
    if (!/^[a-zA-Z0-9]+$/.test(from) || !/^[a-zA-Z0-9]+$/.test(to) || from === to) return 0;
    let n = 0;
    for (const def of registry.objects.values()) {
      if (def.scope !== "company" || def.datLayer || !def.fields[from] || !def.fields[to]) continue;
      const [a, b] = [columnName(from), columnName(to)];
      n += await this.tx.$executeRawUnsafe(
        `UPDATE "${def.table}" SET "${b}" = "${a}", "${a}" = NULL WHERE tenant_id = $1::uuid AND company_id = $2::uuid AND "${a}" IS NOT NULL AND "${b}" IS NULL`,
        this.ctx.tenantId,
        dataCompany(this.ctx, def),
      );
    }
    forgetReads(this.tx);
    return n;
  }

  async setFileType(id: string, docType: string | null) {
    await this.tx.sysDocuRef.updateMany({ where: { id, tenantId: this.ctx.tenantId, kind: "file" }, data: { docType: docType ? docType.slice(0, 20) : null } });
  }

  /**
   * Hodnoty polí záznamů tak, jak je vidí uživatel (`DataApi.display`): odkaz = titulek („D0001 · Pojišťovna“), výčet =
   * popisek, datum d.m.rrrr, ano / ne, uživatel = jméno. Jeden dotaz na záznamy + jeden na každý odkazovaný objekt.
   */
  async display(objectId: string, ids: string[], fields: string[]): Promise<Map<string, Record<string, string>>> {
    const def = getObject(objectId);
    const names = fields.filter((n) => def.fields[n] && !def.fields[n].secret && !def.fields[n].image && !def.fields[n].file);
    const out = new Map<string, Record<string, string>>();
    if (!ids.length || !names.length) return out;
    const rows = (await delegate(this.tx, def).findMany({ where: { id: { in: ids }, ...scopeWhere(this.ctx, def) }, select: { id: true, ...Object.fromEntries(names.map((n) => [n, true])) } })) as RecordData[];
    await this.attachRefTitles(def, rows);
    const lang = this.ctx.lang ?? "cs";
    const users = new Map((this.ctx.users ?? []).map((u) => [u.id, u.name]));
    const pad = (n: number) => String(n).padStart(2, "0");
    for (const r of rows) {
      const vals: Record<string, string> = {};
      for (const n of names) {
        const v = r[n];
        if (v === null || v === undefined || v === "") continue;
        const e = def.fields[n].edt;
        let text: string;
        if (e.kind === "ref") text = String((r._titles as RecordData | undefined)?.[n] ?? "");
        else if (e.kind === "enum") {
          const ev = registry.enums.get(e.enumId!)?.values.find((x) => x.value === v);
          text = ev ? resolveLabel(labelTable, ev.label, lang) : String(v);
        } else if (e.kind === "date" && v instanceof Date) text = `${v.getUTCDate()}.${v.getUTCMonth() + 1}.${v.getUTCFullYear()}`;
        else if (e.kind === "datetime" && v instanceof Date) text = `${v.getDate()}.${v.getMonth() + 1}.${v.getFullYear()} ${pad(v.getHours())}:${pad(v.getMinutes())}`;
        else if (e.kind === "bool") {
          if (!v) continue;
          text = lang === "en" ? "yes" : "ano";
        } else if (e.user) text = users.get(String(v)) ?? String(v);
        else text = String(v);
        if (text) vals[n] = text;
      }
      out.set(String(r.id), vals);
    }
    return out;
  }

  /** Které z `ids` splňují podmínku (jako `matches`, ale pro víc záznamů jedním dotazem). */
  async matchingIds(objectId: string, ids: string[], pairs: [string, string][]): Promise<Set<string>> {
    const def = getObject(objectId);
    if (!ids.length) return new Set();
    const and: RecordData[] = [];
    for (const [k, expr] of pairs) {
      if (!(k in def.fields)) return new Set();
      const w = def.fields[k].edt.user ? await this.userWhere(k, expr) : fieldWhere(def, k, expr, this.ctx.lang ?? "cs");
      if (w) and.push(w);
    }
    const rows = (await delegate(this.tx, def).findMany({ where: { id: { in: ids }, ...scopeWhere(this.ctx, def), ...(and.length ? { AND: and } : {}) }, select: { id: true } })) as RecordData[];
    return new Set(rows.map((r) => String(r.id)));
  }

  /** kdo záznam založil — jen skutečný uživatel tenanta, jinak null (dávka, API, portál) */
  async createdBy(objectId: string, id: string): Promise<string | null> {
    const def = getObject(objectId);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const row = await delegate(this.tx, def).findFirst({ where: { id, ...scopeWhere(this.ctx, def) }, select: { createdBy: true } });
    const by = (row?.createdBy as string | null | undefined) ?? null;
    if (!by) return null;
    return (await this.tx.sysUser.count({ where: { id: by, tenantId: this.ctx.tenantId } })) ? by : null;
  }

  /** jméno uživatele tenanta (aplikační role čte ze sys_user jen id, jméno, e-mail…) */
  async userName(userId: string): Promise<string | null> {
    if (!/^[0-9a-f-]{36}$/i.test(userId)) return null;
    const u = await this.tx.sysUser.findFirst({ where: { id: userId, tenantId: this.ctx.tenantId }, select: { name: true } });
    return u?.name ?? null;
  }

  /** původce záznamu pro workflow: obsluha objektu (`originator`), jinak kdo záznam založil */
  async originator(objectId: string, record: RecordData): Promise<string | null> {
    const ectx = this.eventCtx(objectId);
    for (const h of handlersFor(this.ctx, objectId)) {
      const u = await h.originator?.(ectx, record);
      if (u) return u;
    }
    return this.createdBy(objectId, String(record.id));
  }

  /** zahodit paměť čtení transakce (po návratu k savepointu) */
  forget() {
    forgetReads(this.tx);
  }

  /** Soubory příloh záznamu zkopírovat k jinému záznamu (v téže transakci). Obrázky polí záznamu (logo, pozadí) ne. */
  async copyAttachments(fromObject: string, fromId: string, toObject: string, toId: string): Promise<number> {
    const def = getObject(fromObject);
    const imageFields = Object.entries(def.fields).filter(([, f]) => f.image).map(([k]) => k);
    const rec = imageFields.length ? await this.sys().get(fromObject, fromId) : null;
    const images = new Set(imageFields.map((k) => rec?.[k]).filter(Boolean).map(String));
    // interní příloha je pracovní podklad: s dokladem ani s poštou nikam nejde
    const refs = (await this.tx.sysDocuRef.findMany({ where: { tenantId: this.ctx.tenantId, objectId: fromObject, recordId: fromId, kind: "file", internal: false }, orderBy: { createdAt: "asc" } })).filter((r) => !images.has(r.id));
    const storage = defaultStorage();
    let n = 0;
    for (const r of refs) {
      if (!r.storageKey) continue;
      const data = await storageFor(r.storage).get(this.tx, this.ctx.tenantId, r.storageKey);
      if (!data) continue;
      const key = await storage.put(this.tx, this.ctx.tenantId, data);
      const c = await this.tx.sysDocuRef.create({
        data: { tenantId: this.ctx.tenantId, objectId: toObject, recordId: toId, kind: "file", name: r.name, mime: r.mime, size: r.size, storage: storage.id, storageKey: key, createdBy: this.ctx.userId },
      });
      await this.audit(toObject, toId, "docuref", null, { [`docuref:${c.id}`]: r.name });
      n++;
    }
    return n;
  }

  /** Splňuje záznam podmínku (pole → výraz ve tvaru filtru sloupce seznamu)? Prázdná podmínka = ano. */
  async matches(objectId: string, id: string, pairs: [string, string][]): Promise<boolean> {
    const def = getObject(objectId);
    const and: RecordData[] = [];
    for (const [k, expr] of pairs) {
      if (!(k in def.fields)) return false;
      const w = def.fields[k].edt.user ? await this.userWhere(k, expr) : fieldWhere(def, k, expr, this.ctx.lang ?? "cs");
      if (w) and.push(w);
    }
    if (!and.length) return true;
    return (await delegate(this.tx, def).count({ where: { id, ...scopeWhere(this.ctx, def), AND: and } })) > 0;
  }

  /** Jedinečný klíč napříč tenanty (sys_global_key, bez RLS) — ve stejné transakci jako uložení záznamu. */
  async claimGlobalKey(namespace: string, key: string | null, ownerId: string): Promise<boolean> {
    if (key) {
      const have = await this.tx.sysGlobalKey.findUnique({ where: { namespace_key: { namespace, key } } });
      if (have && (have.tenantId !== this.ctx.tenantId || have.ownerId !== ownerId)) return false;
    }
    await this.tx.sysGlobalKey.deleteMany({ where: { namespace, tenantId: this.ctx.tenantId, ownerId, ...(key ? { NOT: { key } } : {}) } });
    if (key) await this.tx.sysGlobalKey.upsert({ where: { namespace_key: { namespace, key } }, create: { namespace, key, tenantId: this.ctx.tenantId, companyId: this.ctx.companyId, ownerId }, update: {} });
    return true;
  }

  /** zápis kopií ze Společných dat (DAT) — neoznačuje kopie jako upravené ve firmě a nepropisuje dál */
  datSync = false;

  /** Systémová session jiné firmy téže transakce (Společná data, propsání kopií). */
  forCompany(companyId: string): Session {
    const s = new Session(this.tx, { ...this.ctx, companyId, shared: {} }, true);
    s.datSync = true;
    return s;
  }

  /** Je číselník ve firmě sdílený přes virtuální společnost? */
  async isSharedVirtually(objectId: string): Promise<boolean> {
    if (!this.ctx.companyId) return false;
    return !!(await sharedMap(this.tx, this.ctx.tenantId, this.ctx.companyId))[objectId];
  }

  /** Klíč paměti čtení: firma a sdílené číselníky určují, co `scopeWhere` vrátí. */
  private get readScope(): string {
    return `${this.ctx.companyId ?? ""}|${this.ctx.shared ? JSON.stringify(this.ctx.shared) : ""}`;
  }

  async get(objectId: string, id: string): Promise<RecordData | null> {
    const def = getObject(objectId);
    assertAccess(this.ctx, def, "read", this.system);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const cache = readCache(this.tx, objectId);
    const key = `g|${this.readScope}|${id}`;
    if (cache.has(key)) return clone(cache.get(key) as RecordData | null);
    // nastavení se pamatuje i mezi transakcemi (doklad = víc transakcí, stejné číselníky)
    const shared = setupCacheable(objectId) ? setupRead(objectId, `${this.ctx.tenantId}|${key}`) : null;
    if (shared) {
      cache.set(key, clone(shared.v));
      return clone(shared.v as RecordData | null);
    }
    const row = await delegate(this.tx, def).findFirst({ where: { id, ...scopeWhere(this.ctx, def) } });
    const out = row ? serialize(def, row) : null;
    cache.set(key, clone(out));
    if (setupCacheable(objectId) && setupWritable(this.tx, objectId)) setupWrite(objectId, `${this.ctx.tenantId}|${key}`, out);
    return out;
  }

  async find(objectId: string, where: RecordData, take = 1000, orderBy?: Record<string, "asc" | "desc">): Promise<RecordData[]> {
    const def = getObject(objectId);
    assertAccess(this.ctx, def, "read", this.system);
    const cache = readCache(this.tx, objectId);
    let key: string | null = null;
    try {
      key = `f|${this.readScope}|${JSON.stringify(where)}|${take}|${JSON.stringify(orderBy ?? {})}`;
    } catch {
      key = null; // nečitelná podmínka (BigInt…) — bez paměti
    }
    if (key && cache.has(key)) return clone(cache.get(key) as RecordData[]);
    const shared = key && setupCacheable(objectId) ? setupRead(objectId, `${this.ctx.tenantId}|${key}`) : null;
    if (shared && key) {
      cache.set(key, clone(shared.v));
      return clone(shared.v as RecordData[]);
    }
    const out = await this.findRaw(def, where, take, orderBy);
    if (key && out.length <= FIND_CACHE_MAX_ROWS) {
      cache.set(key, clone(out));
      if (setupCacheable(objectId) && key && setupWritable(this.tx, objectId)) setupWrite(objectId, `${this.ctx.tenantId}|${key}`, out);
    }
    return out;
  }

  private async findRaw(def: ObjectDef, where: RecordData, take: number, orderBy?: Record<string, "asc" | "desc">): Promise<RecordData[]> {
    const rows = await delegate(this.tx, def).findMany({
      where: { ...toDb(def, where, true), ...scopeWhere(this.ctx, def) },
      // řazení podle polí objektu i podle času založení / změny
      orderBy: [...Object.entries(orderBy ?? {}).filter(([f]) => f in def.fields || f === "createdAt" || f === "updatedAt").map(([f, d]) => ({ [f]: d })), { createdAt: "asc" }, { id: "asc" }],
      take,
    });
    return rows.map((r) => serialize(def, r));
  }

  async list(objectId: string, p: ListParams): Promise<ListResult> {
    const def = getObject(objectId);
    assertAccess(this.ctx, def, "read", this.system);
    const pageSize = Math.min(Math.max(p.pageSize ?? 50, 1), p.maxPageSize ?? 200);
    const page = Math.max(p.page ?? 1, 1);
    const where: RecordData = { ...scopeWhere(this.ctx, def) };
    // napříč firmami uživatele: rozšíří se jen výběr firem, nikdy organizace ani oprávnění na objekt
    // (to už ověřil assertAccess). Prázdný seznam = nechat scopeWhere, ať se omylem nerozšíří na vše.
    if (p.acrossCompanies && def.scope === "company" && this.ctx.userCompanies?.length) where.companyId = { in: this.ctx.userCompanies.map((c) => c.id) };
    for (const [k, v] of Object.entries(p.filter ?? {})) {
      if (!(k in def.fields)) continue;
      // přesná shoda: text z URL / API převést na typ pole (číslo, ano/ne)
      const kind = def.fields[k].edt.kind;
      where[k] = typeof v === "string" && (kind === "int" || kind === "decimal") && v.trim() !== "" && !Number.isNaN(Number(v)) ? Number(v) : typeof v === "string" && kind === "bool" ? v === "true" || v === "1" : v;
    }
    const and: RecordData[] = [];
    for (const [k, expr] of Object.entries(p.filters ?? {})) {
      const w = def.fields[k]?.edt.user ? await this.userWhere(k, String(expr ?? "")) : fieldWhere(def, k, String(expr ?? ""), p.lang ?? "cs");
      if (w) and.push(w);
    }
    if (and.length) where.AND = and;
    // hledání: každé slovo v některém textovém poli (nebo v titulku odkazu titleRef, např. název subjektu)
    // hledání: bez řídicích znaků a zástupných znaků LIKE (%, _, \), mezery kdekoli, nejvýš 5 slov
    const words = (p.q ?? "")
      .normalize("NFC")
      .replace(/[\u0000-\u001f\u007f%_\\]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.slice(0, 60))
      .slice(0, 5);
    if (words.length) {
      const nf = nameFieldOf(def);
      const texts = [...new Set([def.titleField, ...(nf ? [nf] : []), ...def.list])].filter((f) => def.fields[f] && (def.fields[f].edt.kind === "string" || def.fields[f].edt.kind === "text"));
      const tr = def.titleRef ? { rel: def.titleRef.replace(/Id$/, ""), title: getObject(def.fields[def.titleRef].edt.refObject!).titleField } : null;
      const perWord = words.map((w) => ({
        OR: [...texts.map((f) => ({ [f]: { contains: w, mode: "insensitive" } })), ...(tr ? [{ [tr.rel]: { [tr.title]: { contains: w, mode: "insensitive" } } }] : [])],
      }));
      if (perWord[0].OR.length) where.AND = [...((where.AND as RecordData[]) ?? []), ...perWord];
    }
    const sortField = p.sort && p.sort in def.fields ? p.sort : def.defaultSort?.field;
    const dir = p.dir === "desc" || p.dir === "asc" ? p.dir : (def.defaultSort?.dir ?? "asc");
    const sortBy = sortField ? orderByFor(def, sortField, dir) : null;
    const orderBy = [...(sortBy ? [sortBy] : []), { id: "asc" }];
    const d = delegate(this.tx, def);
    const [rows, total] = await Promise.all([
      d.findMany({ where, orderBy, skip: (page - 1) * pageSize, take: pageSize }),
      d.count({ where }),
    ]);
    // seznam jde do UI a exportu — tajné údaje jen jako maska
    const out = rows.map((r) => hideRestricted(this.ctx, def, maskSecrets(def, serialize(def, r))));
    await this.attachRefTitles(def, out);
    let totals: Record<string, string> | undefined;
    const hidden = restrictedFields(this.ctx, def);
    const sumFields = def.list.filter((f) => def.fields[f]?.edt.kind === "decimal" && !def.fields[f].edt.noTotal && !hidden.includes(f));
    if (p.totals && sumFields.length) {
      const agg = await d.aggregate({ where, _sum: Object.fromEntries(sumFields.map((f) => [f, true])) });
      totals = Object.fromEntries(sumFields.map((f) => [f, (agg._sum?.[f] ?? new Prisma.Decimal(0)).toFixed(def.fields[f].edt.scale ?? 2)]));
    }
    return { rows: out, total, page, pageSize, totals };
  }

  /** Filtr pole typu uživatel: „me“ / „já“ = přihlášený, `""` / `!""` = (ne)vyplněno, jinak část jména nebo e-mailu (`!` = ne). */
  /**
   * `FieldDef.allUsers`: uživatel vybraný z celé organizace, který k firmě nemá přístup, ho dostane (bez rolí — práva
   * mu dál nastavuje správce). Smí jen superuživatel nebo správce firmy. Přiřazení jen přes správu (aplikační role
   * k `sys_user_company` práva nemá).
   */
  private async grantCompanyAccess(def: ObjectDef, data: RecordData, merged: RecordData, errors: ValidationErrors) {
    // kdo k firmě přístup má, ví relace (`Ctx.users`: superuživatelé + přiřazení); bez seznamu (skripty) nic
    if (!this.ctx.users) return;
    for (const [name, f] of Object.entries(def.fields)) {
      if (!f.edt.user || !f.allUsers || !(name in data) || !merged[name]) continue;
      const userId = String(merged[name]);
      if (this.ctx.users.some((u) => u.id === userId)) continue;
      if (this.ctx.role !== "admin" && !this.ctx.perms.companyAdmin) {
        errors[name] = "@SYS:UserNoCompanyAccess";
        throw new UserError("@SYS:FixErrors", {}, errors);
      }
      // zápis až po potvrzení transakce (inTenant) — jiné spojení uprostřed transakce by čekalo
      accessGrants.set(this.tx, [...(accessGrants.get(this.tx) ?? []), userId]);
      this.api().warn?.("@SYS:UserGrantedCompany");
    }
  }

  private async userWhere(field: string, expr: string): Promise<RecordData | null> {
    const e = expr.trim();
    if (!e) return null;
    if (e === '""') return { [field]: null };
    if (e === '!""') return { NOT: { [field]: null } };
    const not = e.startsWith("!");
    const term = (not ? e.slice(1) : e).replace(/\*/g, "").trim();
    let ids: string[];
    if (/^(me|já|ja|@me)$/i.test(term)) ids = [this.ctx.userId];
    else {
      const users = await this.tx.sysUser.findMany({ where: { tenantId: this.ctx.tenantId, OR: [{ name: { contains: term, mode: "insensitive" } }, { email: { contains: term, mode: "insensitive" } }] }, select: { id: true }, take: 200 });
      ids = users.map((u) => u.id);
    }
    return not ? { OR: [{ [field]: null }, { NOT: { [field]: { in: ids } } }] } : { [field]: { in: ids } };
  }

  /** SysLastValue: zapamatovat hodnoty polí s `rememberLast` (uživatel + firma + objekt + pole). */
  private async rememberLast(def: ObjectDef, merged: RecordData) {
    const fields = Object.entries(def.fields).filter(([, f]) => f.rememberLast);
    if (!fields.length || !this.ctx.companyId) return;
    const api = this.sys().api();
    for (const [name] of fields) {
      const v = merged[name];
      if (v === null || v === undefined || v === "") continue;
      const key = { userId: this.ctx.userId, objectId: def.id, field: name };
      const [have] = await api.find("sys.lastValue", key, { take: 1 });
      if (have) {
        if (have.value !== String(v)) await api.update("sys.lastValue", String(have.id), { value: String(v).slice(0, 255) });
      } else await api.create("sys.lastValue", { ...key, value: String(v).slice(0, 255) });
    }
  }

  /** Nový záznam: doplnit poslední hodnoty (jen prázdná pole, u odkazů s lookupFilter jen odpovídající). */
  async applyLastValues(def: ObjectDef, record: RecordData): Promise<void> {
    const fields = Object.entries(def.fields).filter(([, f]) => f.rememberLast);
    if (!fields.length || !this.ctx.companyId) return;
    const sys = this.sys();
    for (const [name, f] of fields) {
      if (record[name] !== null && record[name] !== undefined && record[name] !== "") continue;
      const [last] = await sys.find("sys.lastValue", { userId: this.ctx.userId, objectId: def.id, field: name }, 1);
      if (!last?.value) continue;
      if (f.edt.kind === "ref") {
        const target = await sys.get(f.edt.refObject!, String(last.value)).catch(() => null);
        if (!target) continue;
        const ok = Object.entries(f.lookupFilter ?? {}).every(([tf, src]) => record[src] === null || record[src] === undefined || record[src] === "" || String(target[tf]) === String(record[src]));
        if (!ok) continue;
      }
      record[name] = last.value;
    }
    await this.attachRefTitles(def, [record]);
  }

  /** k odkazům doplní text cílového záznamu: row._titles[pole] */
  async attachRefTitles(def: ObjectDef, rows: RecordData[]) {
    // i odkazy z polí rozšíření (hodnota v `ext`, titulek do `_titles` pod jménem pole)
    const own = new Set(Object.keys(def.fields));
    const refFields = Object.entries({ ...def.fields, ...extFields(this.ctx, def.id) }).filter(([, f]) => f.edt.kind === "ref");
    const valueOf = (r: RecordData, name: string) => (own.has(name) ? r[name] : (r.ext as RecordData | undefined)?.[name]);
    for (const [name, f] of refFields) {
      const target = getObject(f.edt.refObject!);
      if (!this.ctx.modules.has(target.id.split(".")[0])) continue;
      const ids = [...new Set(rows.map((r) => valueOf(r, name)).filter(Boolean))] as string[];
      if (!ids.length) continue;
      // titulek s připojeným názvem (odběratel → „číslo · název subjektu“)
      const tr = target.titleRef ? { rel: target.titleRef.replace(/Id$/, ""), def: getObject(target.fields[target.titleRef].edt.refObject!) } : null;
      const nf = nameFieldOf(target);
      const found = await delegate(this.tx, target).findMany({
        where: { id: { in: ids }, ...scopeWhere(this.ctx, target) },
        select: { id: true, [target.titleField]: true, ...(nf ? { [nf]: true } : {}), ...(tr ? { [tr.rel]: { select: { [tr.def.titleField]: true } } } : {}) },
      });
      const map = new Map(found.map((t) => [t.id, joinTitle(t[target.titleField], tr ? (t[tr.rel] as RecordData | null)?.[tr.def.titleField] : nf ? t[nf] : null)]));
      for (const r of rows) {
        const titles = ((r._titles as RecordData) ??= {});
        const v = valueOf(r, name);
        if (v) titles[name] = map.get(v as string) ?? "";
      }
    }
  }

  /** Číslo z řady virtuální společnosti; chybí-li, založí ji podle řady firmy (pokračuje jejím číslem). */
  async sharedNumber(holder: string, by: { usedFor: string; code: string }): Promise<string> {
    const inHolder = new Session(this.tx, { ...this.ctx, companyId: holder, shared: {} }, true);
    const has = await this.tx.sysNumberSeq.findFirst({ where: { tenantId: this.ctx.tenantId, companyId: holder, OR: [{ usedFor: by.usedFor }, { code: by.code }] } });
    if (!has) {
      const own = await this.tx.sysNumberSeq.findFirst({ where: { tenantId: this.ctx.tenantId, companyId: this.ctx.companyId!, OR: [{ usedFor: by.usedFor }, { code: by.code }] } });
      await this.tx.sysNumberSeq.create({
        data: { tenantId: this.ctx.tenantId, companyId: holder, code: own?.code ?? by.code, name: own?.name ?? by.code, format: own?.format ?? `${by.code}{#####}`, nextNumber: own?.nextNumber ?? 1, usedFor: by.usedFor },
      });
    }
    return inHolder.nextNumber(by);
  }

  /** Řada podle id / Použití / kódu (stejné pořadí jako nextNumber). */
  private async findSeq(by: { id?: string; usedFor?: string; code?: string }) {
    const base = { tenantId: this.ctx.tenantId, companyId: this.ctx.companyId! };
    for (const w of [by.id ? { id: by.id } : null, by.usedFor ? { usedFor: by.usedFor } : null, by.code ? { code: by.code } : null]) {
      if (!w) continue;
      const r = await this.tx.sysNumberSeq.findFirst({ where: { ...base, ...w }, select: { id: true, continuous: true } });
      if (r) return r;
    }
    return null;
  }

  /** Smazaný doklad souvislé řady: jeho číslo se vrátí k dalšímu použití. */
  private async releaseNumber(def: ObjectDef, record: RecordData) {
    if (!def.numberSeq || !this.ctx.companyId || this.ctx.shared?.[def.id]) return;
    const num = record[def.numberSeq.field];
    if (!num) return;
    const seq = await this.findSeq({ usedFor: def.id, code: def.numberSeq.seq });
    if (!seq?.continuous) return;
    forgetReads(this.tx, ["sys.numberSeq", "sys.numberSeqFree"]);
    await this.tx.sysNumberSeqFree.createMany({ data: [{ tenantId: this.ctx.tenantId, companyId: this.ctx.companyId, seqId: seq.id, number: String(num) }], skipDuplicates: true });
  }

  /**
   * Další číslo řady. Pořadí hledání: konkrétní řada (id) → řada určená pro
   * objekt (Použití) → řada podle kódu (výchozí z definice objektu/modulu).
   */
  /** čísla přidělená v této transakci (i systémovou session obsluh) — náhled je označí jako předběžná */
  get issuedNumbers(): string[] {
    let a = ISSUED.get(this.tx);
    if (!a) ISSUED.set(this.tx, (a = []));
    return a;
  }

  async nextNumber(seq: string | { id?: string; usedFor?: string; code?: string }, date = new Date()): Promise<string> {
    const n = await this.nextNumberRaw(seq, date);
    this.issuedNumbers.push(n);
    return n;
  }

  /** Založí chybějící číselnou řadu, kterou definuje modul (`ModuleDef.numberSeqs`). Vrací, jestli ji modul zná. */
  private async createDeclaredSeq(code: string): Promise<boolean> {
    const d = [...registry.modules.values()].flatMap((m) => m.numberSeqs ?? []).find((s) => s.code === code);
    if (!d) return false;
    const base = { tenantId: this.ctx.tenantId, companyId: this.ctx.companyId! };
    const usedFor = d.usedFor && !(await this.tx.sysNumberSeq.count({ where: { ...base, usedFor: d.usedFor } })) ? d.usedFor : null;
    await this.tx.sysNumberSeq.createMany({ data: [{ ...base, code, name: resolveLabel(labelTable, d.name, "cs"), format: d.format, usedFor, continuous: !!d.continuous }], skipDuplicates: true });
    return true;
  }

  private async nextNumberRaw(seq: string | { id?: string; usedFor?: string; code?: string }, date = new Date()): Promise<string> {
    if (!this.ctx.companyId) throw new UserError("@SYS:NoCompany");
    const by = typeof seq === "string" ? { code: seq } : seq;
    forgetReads(this.tx, ["sys.numberSeq", "sys.numberSeqFree"]);
    const scope = Prisma.sql`tenant_id = ${this.ctx.tenantId}::uuid AND company_id = ${this.ctx.companyId}::uuid`;
    const take = async (cond: Prisma.Sql) =>
      // atomicky: UPDATE … RETURNING drží zámek řádku do konce transakce
      this.tx.$queryRaw<{ format: string; n: number }[]>`
        UPDATE sys_number_seq SET next_number = next_number + 1, version = version + 1, updated_at = now()
        WHERE ${scope} AND ${cond}
        RETURNING format, next_number - 1 AS n`;
    // souvislá řada: nejdřív nepoužité číslo smazaného konceptu
    const seqRow = await this.findSeq(by);
    if (seqRow?.continuous) {
      const [free] = await this.tx.$queryRaw<{ number: string }[]>`
        DELETE FROM sys_number_seq_free WHERE id = (
          SELECT id FROM sys_number_seq_free WHERE ${scope} AND seq_id = ${seqRow.id}::uuid ORDER BY number LIMIT 1 FOR UPDATE SKIP LOCKED
        ) RETURNING number`;
      if (free) return free.number;
    }
    let rows: { format: string; n: number }[] = [];
    if (by.id) rows = await take(Prisma.sql`id = ${by.id}::uuid`);
    if (!rows.length && by.usedFor) rows = await take(Prisma.sql`used_for = ${by.usedFor}`);
    if (!rows.length && by.code) rows = await take(Prisma.sql`code = ${by.code}`);
    // řada přibyla v nové verzi a výchozí nastavení u existující firmy neběželo → založit podle modulu
    if (!rows.length && by.code && (await this.createDeclaredSeq(by.code))) rows = await take(Prisma.sql`code = ${by.code}`);
    if (!rows.length) throw new UserError("@SYS:MissingSeq", { seq: by.code ?? by.usedFor ?? "" });
    return formatSeq(rows[0].format, Number(rows[0].n), date);
  }

  async save(
    objectId: string,
    id: string | null,
    input: RecordData,
    opts: { system?: boolean; version?: number; preview?: boolean } = {},
  ): Promise<RecordData> {
    const def = getObject(objectId);
    assertAccess(this.ctx, def, "write", this.system || !!opts.system);
    // systémový záznam: uživatel jen opravuje údaje (userCorrect), nezakládá
    if (def.systemOnly && !opts.system && (!def.userCorrect || !id)) throw new UserError("@SYS:InvalidValue");

    const xf = extFields(this.ctx, objectId);
    const fieldsForInput = opts.system
      ? Object.fromEntries(Object.entries(def.fields).map(([k, f]) => [k, { ...f, readOnly: false }]))
      : def.fields;
    const { data, ext, errors } = normalizeRecord({ ...def, fields: fieldsForInput }, input, registry, xf);

    const existing = id ? await this.sys().get(objectId, id) : null;
    if (id && !existing) throw new UserError("@SYS:NotFound");
    if (existing && def.lockedWhen && !opts.system && existing[def.lockedWhen.field] === def.lockedWhen.equals) {
      // zamčený záznam: projde jen změna polí „editableWhenLocked“ (ostatní hodnoty beze změny, jinak Zamčeno)
      const txt = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ""));
      const iso = (v: string) => (/^\d{4}-\d{2}-\d{2}T/.test(v) ? v.slice(0, 10) : v);
      const same = (a: unknown, b: unknown) => iso(txt(a)) === iso(txt(b)) || (txt(a) !== "" && txt(b) !== "" && Number.isFinite(Number(a)) && Number(a) === Number(b));
      const changed = Object.keys(data).filter((k) => k in def.fields && !same(data[k], existing[k]));
      const open = Object.entries(def.fields).filter(([, f]) => f.editableWhenLocked).map(([k]) => k);
      if (!open.length || changed.some((k) => !open.includes(k)) || Object.entries(ext ?? {}).some(([k, v]) => !same(v, (existing.ext as RecordData | undefined)?.[k]))) throw new UserError("@SYS:Locked");
      for (const k of Object.keys(data)) if (!open.includes(k)) delete data[k];
      for (const k of Object.keys(ext ?? {})) delete (ext as RecordData)[k];
    }

    // tajné údaje: maska / prázdné = beze změny, jinak zašifrovat
    for (const [name, f] of Object.entries(def.fields)) {
      if (!f.secret || !(name in data)) continue;
      const v = data[name];
      if (v === null || v === "" || v === SECRET_MASK) delete data[name];
      else if (!isEncrypted(v)) data[name] = sealSecret(String(v));
    }
    const isNew = !existing;
    const merged: RecordData = { ...(existing ?? {}), ...data, ext: { ...((existing?.ext as RecordData) ?? {}), ...ext } };

    if (isNew) {
      for (const [name, f] of Object.entries(def.fields)) {
        if (merged[name] === undefined && f.default !== undefined) {
          const def0 = f.default === "$today" ? new Date().toISOString().slice(0, 10) : f.default;
          const [v] = coerce(f.edt, def0, registry);
          merged[name] = v;
        }
      }
      if (def.numberSeq && !merged[def.numberSeq.field]) {
        // sdílený číselník číslují řady virtuální společnosti (jinak by se čísla firem srazila)
        const holder = this.ctx.shared?.[def.id];
        merged[def.numberSeq.field] = holder
          ? await this.sharedNumber(holder, { usedFor: def.id, code: def.numberSeq.seq })
          : await this.nextNumber({ usedFor: def.id, code: def.numberSeq.seq });
        // objekt sdílený v organizaci (požadavky, náměty) a řady po firmách: číslo z jiné firmy přeskočit
        if (def.scope === "tenant" && !holder)
          for (let i = 0; i < 200 && (await this.sys().find(def.id, { [def.numberSeq.field]: merged[def.numberSeq.field] }, 1)).length; i++)
            merged[def.numberSeq.field] = await this.nextNumber({ usedFor: def.id, code: def.numberSeq.seq });
      }
      Object.assign(errors, missingMandatory(def, merged));
    } else {
      for (const [name, f] of Object.entries(def.fields)) {
        if (f.mandatory && name in data && (merged[name] === null || merged[name] === "")) errors[name] = "@SYS:Required";
      }
    }

    // pole typu uživatel: uživatel téhož tenanta (vstup od člověka; logika modulů zapisuje ověřené hodnoty)
    for (const [name, f] of Object.entries(def.fields)) {
      if (!f.edt.user || opts.system || this.system || !(name in data) || !merged[name] || errors[name]) continue;
      const ok = /^[0-9a-f-]{36}$/i.test(String(merged[name])) && (await this.tx.sysUser.count({ where: { id: String(merged[name]), tenantId: this.ctx.tenantId } })) > 0;
      if (!ok) errors[name] = "@SYS:InvalidValue";
    }

    // odkazy musí mířit na záznam téhož tenanta (a firmy) — FK to neohlídá (u polí rozšíření v `ext` ani FK není)
    for (const [name, f] of Object.entries(def.fields)) {
      if (f.edt.kind !== "ref" || !(name in data) || !merged[name] || errors[name]) continue;
      const target = await this.sys().get(f.edt.refObject!, String(merged[name]));
      if (!target) errors[name] = "@SYS:InvalidValue";
    }
    for (const [name, f] of Object.entries(xf)) {
      if (f.edt.kind !== "ref" || !(name in ext) || !ext[name] || errors[name]) continue;
      const target = await this.sys().get(f.edt.refObject!, String(ext[name]));
      if (!target) errors[name] = "@SYS:InvalidValue";
    }

    // náhled: doplněné hodnoty (výchozí, z položky, čísla) bez zápisu — chyby a neúplnost nevadí
    if (opts.preview) {
      const pctx = this.eventCtx(objectId, true);
      for (const h of handlersFor(this.ctx, objectId)) {
        try {
          await h.beforeSave?.(pctx, merged, isNew);
        } catch {
          // neúplný záznam (chybí účet, partner…) — náhled ukáže, co jde
        }
      }
      // hodnoty v podobě pro formulář (desetinná čísla jako text s řádem měny/ceny)
      const out: RecordData = { ...merged, id: id ?? null };
      for (const [k, f] of Object.entries(def.fields)) {
        const v = out[k];
        if (f.edt.kind === "decimal" && v !== null && v !== undefined && v !== "") out[k] = typeof v === "number" ? v.toFixed(f.edt.scale ?? 2) : String(v);
      }
      await this.attachRefTitles(def, [out]);
      const nums = new Set(this.issuedNumbers);
      out._provisional = Object.keys(def.fields).filter((k) => typeof merged[k] === "string" && nums.has(merged[k] as string));
      return out;
    }

    // virtuální společnosti (jádro: nosná firma, pravidla sdílení)
    if (objectId.startsWith("sys.virtual") && !Object.keys(errors).length) await virtualBeforeSave(this, objectId, merged, isNew);
    const ectx = this.eventCtx(objectId);
    for (const h of handlersFor(this.ctx, objectId)) {
      const res = await h.beforeSave?.(ectx, merged, isNew);
      if (res) Object.assign(errors, res);
    }
    if (Object.keys(errors).length) throw new UserError("@SYS:FixErrors", {}, errors);

    // pole typu uživatel se všemi uživateli organizace (`allUsers`): vybraný bez přístupu k firmě ho dostane (bez rolí)
    if (!opts.system && !this.system && this.ctx.companyId) await this.grantCompanyAccess(def, data, merged, errors);

    // poslední hodnoty uživatele (rememberLast) — jen uložení uživatelem, ne logika modulů
    if (!opts.system && !this.system) await this.rememberLast(def, merged);

    const d = delegate(this.tx, def);
    const values = toDb(def, merged);
    let saved: RecordData;
    forgetReads(this.tx, [objectId]);
    try {
      if (isNew) {
        saved = await d.create({
          data: {
            ...values,
            ext: merged.ext,
            tenantId: this.ctx.tenantId,
            ...(def.scope === "company" ? { companyId: dataCompany(this.ctx, def) } : {}),
            createdBy: this.ctx.userId,
            updatedBy: this.ctx.userId,
          },
        });
      } else {
        const version = opts.version ?? (existing!.version as number);
        const res = await d.updateMany({
          where: { id, version, ...scopeWhere(this.ctx, def) },
          data: { ...values, ext: merged.ext, updatedBy: this.ctx.userId, version: { increment: 1 } },
        });
        if (res.count === 0) throw new UserError("@SYS:Conflict");
        saved = (await d.findFirst({ where: { id, ...scopeWhere(this.ctx, def) } }))!;
      }
    } catch (e) {
      if (e instanceof UserError) throw e;
      prismaError(e);
    }
    const result = serialize(def, saved);
    forgetReads(this.tx, [objectId]);
    await this.audit(objectId, String(result.id), isNew ? "create" : "update", existing && maskSecrets(def, existing), maskSecrets(def, result));
    for (const h of handlersFor(this.ctx, objectId)) await h.afterSave?.(ectx, result, isNew);
    // Společná data: uložení v DAT se propíše do firem, úprava kopie ve firmě z ní udělá vlastní záznam
    if (!this.datSync && datRelated(def)) {
      if (this.ctx.companyId && this.ctx.companyId === (await datCompanyId(this))) await propagateDat(this, def, result);
      else if (!isNew || !def.datLayer) await markDatLocal(this, def, result);
    }
    // workflow se spouštěčem „založení záznamu“ — po dokončení operace (doklad už má řádky), viz inTenant
    if (isNew) queueWorkflow(this, { kind: "created", objectId, id: String(result.id) });
    // nová firma dostane výchozí nastavení zapnutých modulů (číselné řady, účty…)
    if (isNew && def.id === "sys.company" && !result.virtual) {
      // agenda nové firmy: další firma organizace = jen minimum (jádro + moduly `starter` se závislostmi), zbytek
      // se zapne ve Správě systému → Moduly; první firma při založení organizace (bez firmy v kontextu) = zadané moduly
      const ids = this.ctx.companyId
        ? [...moduleSet([...registry.modules.values()].filter((m) => m.core || m.starter).map((m) => m.id))]
        : [...this.ctx.modules].filter((m) => registry.modules.has(m) && !registry.modules.get(m)!.extension);
      await this.tx.sysCompanyModule.createMany({ data: ids.map((moduleId) => ({ tenantId: this.ctx.tenantId, companyId: String(result.id), moduleId })), skipDuplicates: true });
      const fresh = new Session(this.tx, { ...this.ctx, companyId: String(result.id), modules: new Set(ids), shared: {} }, true);
      await copyDatTemplates(fresh, ids);
      await setupCompany(fresh.api(), new Set(ids));
    }
    return result;
  }

  async remove(objectId: string, id: string): Promise<void> {
    const def = getObject(objectId);
    assertAccess(this.ctx, def, "delete", this.system);
    // systémové záznamy (rezervace…) maže jen logika modulu, uživatel ne
    if (def.systemOnly && !this.system && !def.userDelete) throw new UserError("@SYS:InvalidValue");
    const existing = await this.sys().get(objectId, id);
    if (!existing) throw new UserError("@SYS:NotFound");
    if (def.lockedWhen && existing[def.lockedWhen.field] === def.lockedWhen.equals) throw new UserError("@SYS:Locked");
    const ectx = this.eventCtx(objectId);
    for (const h of handlersFor(this.ctx, objectId)) {
      const err = await h.beforeDelete?.(ectx, existing);
      if (err) throw new UserError(err);
    }
    // řádky dokladu se mažou s ním
    for (const l of def.lines ?? []) {
      const lineDef = getObject(l.object);
      if (lineDef.systemOnly || l.owned === false) continue;
      // řádky patří dokladu — stačí právo smazat doklad
      const sys = this.sys();
      for (const line of await sys.find(l.object, { [l.field]: id })) await sys.remove(l.object, String(line.id));
    }
    await this.releaseReferences(objectId, id);
    try {
      forgetReads(this.tx, [objectId]);
      await delegate(this.tx, def).deleteMany({ where: { id, ...scopeWhere(this.ctx, def) } });
    } catch (e) {
      prismaError(e);
    }
    // přílohy (DocuRef) patří záznamu — smazat i s obsahem souborů
    const refs = await this.tx.sysDocuRef.findMany({ where: { tenantId: this.ctx.tenantId, objectId, recordId: id } });
    for (const r of refs) if (r.storageKey) await storageFor(r.storage).remove(this.tx, this.ctx.tenantId, r.storageKey);
    if (refs.length) await this.tx.sysDocuRef.deleteMany({ where: { id: { in: refs.map((r) => r.id) } } });
    await this.audit(objectId, id, "delete", maskSecrets(def, existing), null);
    await this.releaseNumber(def, existing);
    for (const h of handlersFor(this.ctx, objectId)) await h.afterDelete?.(ectx, existing);
    // běhy workflow a úkoly smazaného záznamu
    await cancelRecordWorkflows(this, objectId, id);
    // odebraný řádek kopie číselníku ve firmě = kopie upravená ve firmě
    if (!this.datSync && !def.datLayer && datRelated(def)) await markDatLocal(this, def, existing);
  }

  /** `checkOnly` = jen oprávnění a podmínky (akce mimo transakci, `src/server/outside.ts`) */
  async action(objectId: string, id: string, actionId: string, file?: ActionFile, checkOnly = false, opts: { workflow?: boolean; input?: RecordData } = {}): Promise<void | ActionOutcome> {
    const def = getObject(objectId);
    assertAccess(this.ctx, def, "write", this.system);
    const a = objectActions(this.ctx, objectId).find((x) => x.id === actionId);
    if (a?.module && !this.ctx.modules.has(a.module)) throw new UserError("@SYS:NoAccess");
    if (!a) throw new UserError("@SYS:InvalidValue");
    if (a.adminOnly && !this.ctx.perms.admin && !this.system) throw new UserError("@SYS:NoAccess");
    const record = await this.sys().get(objectId, id);
    if (!record) throw new UserError("@SYS:NotFound");
    if (!actionAllowed(a.when, record)) throw new UserError("@SYS:Locked");
    // záznam čeká ve workflow, které akci zamyká (Zaúčtovat během schvalování) — automatický krok smí
    if (!opts.workflow) await workflowLock(this, objectId, id, actionId);
    if (checkOnly) return;
    if (a.outside) throw new UserError("@SYS:InvalidValue");
    // osamostatnění firmy z virtuální společnosti (jádro: přímý přístup k datům všech firem)
    if (objectId === "sys.virtualMember" && actionId === "detach") return detachMember(this, record);
    // Společná data naplnit z firmy (jádro: zápis do jiné firmy)
    if (objectId === "sys.company" && actionId === "fillDat") {
      const r = await fillDatFrom(this, record);
      this.api().warn?.("@SYS:FillDatDone", { n: String(r.count) });
      return;
    }
    const fn = handlersFor(this.ctx, objectId).find((h) => h.actions?.[actionId])?.actions?.[actionId];
    if (!fn) throw new UserError("@SYS:InvalidValue");
    if (a.upload && !file) throw new UserError("@SYS:Required");
    // akce se zadáním hodnoty: datum povinné ve tvaru RRRR-MM-DD, text nepovinný (nejvýš 500 znaků)
    let input: RecordData | undefined;
    if (a.input) {
      let v = String(opts.input?.[a.input.name] ?? "").trim().slice(0, a.input.kind === "text" ? 500 : 10);
      if (!v && a.input.default === "$today") v = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague" }).format(new Date());
      if (a.input.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new UserError("@SYS:FixErrors", {}, { [a.input.name]: "@SYS:Required" });
      input = { [a.input.name]: v };
    }
    const out = await fn(this.eventCtx(objectId), record, file, input);
    // provedená akce: spouštěč „akce“, pokračování čekajícího kroku, dokončení úkolu workflow
    queueWorkflow(this, { kind: "action", objectId, id, name: actionId, byWorkflow: !!opts.workflow });
    return out;
  }

  /** Akce se souborem ke stažení — stačí právo číst záznam. */
  async download(objectId: string, id: string, actionId: string): Promise<DownloadFile> {
    const def = getObject(objectId);
    const a = objectActions(this.ctx, objectId).find((x) => x.id === actionId && x.download);
    if (!a) throw new UserError("@SYS:InvalidValue");
    assertAccess(this.ctx, def, a.downloadNeedsWrite ? "write" : "read", this.system);
    const record = await this.sys().get(objectId, id);
    if (!record) throw new UserError("@SYS:NotFound");
    const fn = handlersFor(this.ctx, objectId).find((h) => h.downloads?.[actionId])?.downloads?.[actionId];
    if (!fn) throw new UserError("@SYS:InvalidValue");
    return fn(this.eventCtx(objectId), record);
  }

  async audit(objectId: string, recordId: string, action: string, before: RecordData | null, after: RecordData | null) {
    const changes: RecordData = {};
    const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
    for (const k of keys) {
      if (["version", "updatedAt", "createdAt", "_titles"].includes(k)) continue;
      const a = JSON.stringify(before?.[k] ?? null);
      const b = JSON.stringify(after?.[k] ?? null);
      if (a !== b) changes[k] = [before?.[k] ?? null, after?.[k] ?? null];
    }
    await this.tx.sysAudit.create({
      data: { tenantId: this.ctx.tenantId, objectId, recordId, action, userId: this.ctx.userId, changes: changes as Prisma.InputJsonValue },
    });
  }
}

// ---------------------------------------------------------------------------
// Veřejné API (volají server actions a stránky)
// ---------------------------------------------------------------------------

/** přístupy k firmě k zapsání po potvrzení transakce (`FieldDef.allUsers`) — transakce → uživatelé */
const accessGrants = new WeakMap<Tx, string[]>();
/** Odkazy na objekt (objekt → pole) z definic všech objektů; jednou za běh serveru. */
let REFS: Map<string, { object: string; field: string; mandatory: boolean; readOnly: boolean }[]> | null = null;
function referencesTo(objectId: string) {
  if (!REFS) {
    REFS = new Map();
    for (const def of registry.objects.values()) {
      if (def.datLayer) continue;
      for (const [name, f] of Object.entries(def.fields)) {
        const to = f.edt.kind === "ref" ? f.edt.refObject : undefined;
        if (!to) continue;
        REFS.set(to, [...(REFS.get(to) ?? []), { object: def.id, field: name, mandatory: !!f.mandatory, readOnly: !!f.readOnly }]);
      }
    }
  }
  return REFS.get(objectId) ?? [];
}

/** odložená práce na konci operace (`DataApi.defer`): transakce → klíč → práce; běžící klíče se znovu neplánují */
const deferred = new WeakMap<Tx, { todo: Map<string, () => Promise<void>>; running: Set<string> }>();

async function runDeferred(tx: Tx): Promise<void> {
  const d = deferred.get(tx);
  // práce smí naplánovat další (jiný klíč); pojistka proti nekonečnému řetězu
  for (let round = 0; d && d.todo.size && round < 20; round++) {
    const batch = [...d.todo];
    d.todo.clear();
    for (const [key, fn] of batch) {
      d.running.add(key);
      try {
        await fn();
      } finally {
        d.running.delete(key);
      }
    }
  }
}

export async function inTenant<T>(ctx: Ctx, fn: (s: Session) => Promise<T>, client?: PrismaClient): Promise<T> {
  let grants: string[] = [];
  const out = await withTenant(
    ctx.tenantId,
    async (tx) => {
      const s = new Session(tx, ctx.shared || !ctx.companyId ? ctx : { ...ctx, shared: await sharedMap(tx, ctx.tenantId, ctx.companyId) });
      const res = await fn(s);
      await runDeferred(tx);
      // spouštěče workflow nasbírané během operace (založení, akce) — ve stejné transakci
      await flushWorkflow(s);
      grants = accessGrants.get(tx) ?? [];
      return res;
    },
    client ?? prisma,
  );
  // přiřazení k firmě čte a zapisuje jen správa (aplikační role k sys_user_company práva nemá)
  if (grants.length && ctx.companyId)
    await (client ?? prisma).sysUserCompany.createMany({ data: [...new Set(grants)].map((userId) => ({ userId, companyId: ctx.companyId!, tenantId: ctx.tenantId, admin: false, roleIds: [] })), skipDuplicates: true });
  return out;
}

/** Sdílené číselníky firmy: objekt → firma virtuální společnosti, kde leží. */
export async function sharedMap(tx: Tx, tenantId: string, companyId: string): Promise<Record<string, string>> {
  const members = await tx.sysVirtualMember.findMany({ where: { tenantId, memberCompanyId: companyId }, select: { virtualCompanyId: true } });
  if (!members.length) return {};
  const vcs = await tx.sysVirtualCompany.findMany({ where: { tenantId, id: { in: members.map((m) => m.virtualCompanyId) } }, select: { id: true, holderCompanyId: true } });
  const shares = await tx.sysVirtualShare.findMany({ where: { tenantId, virtualCompanyId: { in: vcs.map((v) => v.id) } }, select: { virtualCompanyId: true, objectId: true } });
  const holder = new Map(vcs.map((v) => [v.id, v.holderCompanyId]));
  return Object.fromEntries(shares.filter((x) => holder.get(x.virtualCompanyId)).map((x) => [x.objectId, String(holder.get(x.virtualCompanyId))]));
}

/**
 * Nastaví pole s obrázkem (id souboru) bez zvýšení verze záznamu — otevřený
 * formulář tak po nahrání obrázku dál uloží bez konfliktu. Zapíše historii.
 */
export const setImageField = (ctx: Ctx, objectId: string, id: string, field: string, value: string | null, client?: PrismaClient, info?: FileFieldInfo) =>
  inTenant(
    ctx,
    async (s) => {
      const def = getObject(objectId);
      const f = def.fields[field];
      if ((!f?.image && !f?.file) || (f.file && f.readOnly)) throw new UserError("@SYS:InvalidValue");
      assertAccess(ctx, def, "write", false);
      const before = await s.sys().get(objectId, id);
      if (!before) throw new UserError("@SYS:NotFound");
      if (def.lockedWhen && before[def.lockedWhen.field] === def.lockedWhen.equals) throw new UserError("@SYS:Locked");
      forgetReads(s.tx, [objectId]);
      const extra = fileFieldValues(f, value ? info : undefined);
      await delegate(s.tx, def).updateMany({ where: { id, ...scopeWhere(ctx, def) }, data: { [field]: value, ...extra, updatedBy: ctx.userId } });
      await s.audit(objectId, id, "update", { [field]: before[field] ?? null }, { [field]: value });
      return before[field] as string | null;
    },
    client,
  );

/** Údaje souboru pro pole záznamu podle `FieldDef.file` (název, druh, velikost, kdy a kdo). */
export interface FileFieldInfo {
  name: string;
  mime: string | null;
  size: number | null;
  at: Date;
  by: string | null;
}

/** Hodnoty polí záznamu z údajů souboru (`FieldDef.file`); bez souboru = vyprázdnit. */
export function fileFieldValues(f: FieldDef, info: FileFieldInfo | undefined): RecordData {
  const map = f.file;
  if (!map) return {};
  const out: RecordData = {};
  if (map.name) out[map.name] = info ? info.name : null;
  if (map.mime) out[map.mime] = info ? info.mime : null;
  if (map.size) out[map.size] = info ? info.size : null;
  if (map.at) out[map.at] = info ? info.at : null;
  if (map.by) out[map.by] = info ? info.by : null;
  return out;
}

/** Počet záznamů objektu v tenantovi, u objektů firmy volitelně jen v jedné firmě — pro správu modulů. */
export const countAllRecords = (tenantId: string, objectId: string, client?: PrismaClient, companyId?: string | null) =>
  withTenant(
    tenantId,
    (tx) => {
      const def = getObject(objectId);
      return delegate(tx, def).count({ where: { tenantId, ...(companyId && def.scope === "company" ? { companyId } : {}) } });
    },
    client ?? prisma,
  );

export const listRecords = (ctx: Ctx, objectId: string, p: ListParams, client?: PrismaClient) =>
  inTenant(ctx, (s) => s.list(objectId, p), client);

/** Upozornění nad detailem záznamu z obsluh objektu (`ObjectHandlers.notice`); chyba obsluhy = bez upozornění. */
export const recordNotices = (ctx: Ctx, objectId: string, record: RecordData): Promise<RecordNotice[]> => {
  const hs = handlersFor(ctx, objectId).filter((h) => h.notice);
  if (!hs.length) return Promise.resolve([]);
  return inTenant(ctx, async (s) => {
    const ectx = s.sys().eventCtx(objectId);
    const out: RecordNotice[] = [];
    for (const h of hs) {
      const n = await h.notice!(ectx, record).catch(() => null);
      if (n) out.push(n);
    }
    return out;
  }).catch(() => []);
};

export const getRecord = (ctx: Ctx, objectId: string, id: string, client?: PrismaClient) =>
  inTenant(
    ctx,
    async (s) => {
      const r = await s.get(objectId, id);
      if (r) await s.attachRefTitles(getObject(objectId), [r]);
      return r && hideRestricted(ctx, getObject(objectId), maskSecrets(getObject(objectId), r));
    },
    client,
  );

const ISSUED = new WeakMap<object, string[]>();

class PreviewRollback {
  constructor(readonly value: RecordData) {}
}

/**
 * Náhled uložení: výchozí hodnoty, číselná řada a obsluhy modulů (cena z položky, číslo
 * dokladu deníku) nanečisto — transakce se vrátí, nic se nezapíše ani nespotřebuje.
 * `_provisional` = pole s čísly z řady (jen předběžná, při uložení se neposílají).
 */
export async function previewRecord(ctx: Ctx, objectId: string, id: string | null, input: RecordData, client?: PrismaClient): Promise<RecordData> {
  try {
    await inTenant(ctx, async (s) => {
      throw new PreviewRollback(await s.save(objectId, id, input, { preview: true }));
    }, client);
  } catch (e) {
    if (e instanceof PreviewRollback) return hideRestricted(ctx, getObject(objectId), e.value);
    throw e;
  }
  return {};
}

export const saveRecord = (
  ctx: Ctx,
  objectId: string,
  id: string | null,
  input: RecordData,
  version?: number,
  client?: PrismaClient,
) => inTenant(ctx, async (s) => hideRestricted(ctx, getObject(objectId), maskSecrets(getObject(objectId), await s.save(objectId, id, input, { version }))), client);

export const deleteRecord = (ctx: Ctx, objectId: string, id: string, client?: PrismaClient) =>
  inTenant(ctx, (s) => s.remove(objectId, id), client);

export const downloadFile = (ctx: Ctx, objectId: string, id: string, actionId: string, client?: PrismaClient) =>
  inTenant(ctx, (s) => s.download(objectId, id, actionId), client);

export async function runAction(ctx: Ctx, objectId: string, id: string, actionId: string, client?: PrismaClient, file?: ActionFile, input?: RecordData): Promise<void | ActionOutcome> {
  // úkol schválení k záznamu s ObjectDef.approval: vyřídí i záznam (žádost o přístup → Schválit a pozvat)
  if (objectId === "wf.workItem" && (actionId === "approve" || actionId === "reject")) {
    const handled = await approvalAction(ctx, id, actionId, client);
    if (handled !== false) return handled;
  }
  if (objectActions(ctx, getObject(objectId).id).find((x) => x.id === actionId)?.outside) {
    // síť mimo transakci: oprávnění a podmínky ověří transakce, práci obsluha po krocích
    await inTenant(ctx, (s) => s.action(objectId, id, actionId, file, true), client);
    const { runOutsideAction } = await import("./outside");
    return runOutsideAction(ctx, objectId, id, actionId, client, input);
  }
  return inTenant(ctx, (s) => s.action(objectId, id, actionId, file, false, { input }), client);
}

/** Možnosti pro výběr odkazu (combobox ve formuláři). */
export const refOptions = (ctx: Ctx, objectId: string, q: string, client?: PrismaClient, where?: Record<string, string>) =>
  inTenant(
    ctx,
    async (s) => {
      const def = getObject(objectId);
      // hvězdička = hledání podle čísla / kódu (DOD*, *0001), jinak podle textu (u partnerů jméno)
      // omezení z formuláře (lookupFilter): jen existující pole cíle, přesná shoda
      const filter: Record<string, unknown> = { ...Object.fromEntries(Object.entries(where ?? {}).filter(([k, v]) => k in def.fields && typeof v === "string")), ...(def.lookupWhere ?? {}) };
      const res = q.includes("*") ? await s.list(objectId, { filters: { [def.titleField]: q.trim() }, filter, pageSize: 30 }) : await s.list(objectId, { q, filter, pageSize: 30 });
      // upřesnění: název (položka, účet…), u odběratele název subjektu (titleRef), jinak druhý textový sloupec
      const sub = nameFieldOf(def) ?? def.list.find((f) => f !== def.titleField && def.fields[f].edt.kind === "string");
      return res.rows.map((r) => ({
        id: String(r.id),
        title: String(r[def.titleField] ?? ""),
        subtitle: def.titleRef ? String((r._titles as RecordData | undefined)?.[def.titleRef] ?? "") : sub ? String(r[sub] ?? "") : "",
        // odběratel / dodavatel: v nabídce jen jméno
        nameOnly: !!def.titleRef,
      }));
    },
    client,
  );

export type { ValidationErrors };

/**
 * Schválit / Zamítnout úkol mimo běh workflow k objektu s `ObjectDef.approval` (volá `runAction`, ať se úkol vyřizuje
 * odkudkoli — proužek, Moje úkoly, tlačítko na úkolu): nejdřív akce záznamu (chyba = úkol zůstane otevřený), pak úkol,
 * pokud ho akce neuzavřela sama. `false` = úkol bez takové akce, vyřídí ho běžná akce.
 */
export async function approvalAction(ctx: Ctx, itemId: string, action: "approve" | "reject", client?: PrismaClient): Promise<ActionOutcome | void | false> {
  const w = await inTenant(ctx, (s) => s.sys().get("wf.workItem", itemId), client);
  if (!w || w.status !== "open" || w.instanceId || !w.refObject || !w.refId) return false;
  const def = registry.objects.get(String(w.refObject));
  const recordAction = action === "approve" ? def?.approval?.approve : def?.approval?.reject;
  if (!recordAction) return false;
  // oprávnění k úkolu ověří transakce akce úkolu (checkOnly) — před akcí záznamu
  await inTenant(ctx, (s) => s.action("wf.workItem", itemId, action, undefined, true), client);
  const outcome = await runAction({ ...ctx, perms: ADMIN }, String(w.refObject), String(w.refId), recordAction, client);
  const still = await inTenant(ctx, (s) => s.sys().get("wf.workItem", itemId), client);
  if (still?.status === "open") await inTenant(ctx, (s) => s.action("wf.workItem", itemId, action), client);
  return outcome;
}
