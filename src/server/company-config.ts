/**
 * Konfigurace firmy — pojmenovaný a datovaný balíček nastavení, který jde obnovit do testovací
 * firmy a přenést do nové firmy na produkci.
 *
 * Co je nastavení, systém už ví: druhy dat (`src/core/data-kind.ts`) dělí každý objekt firmy na
 * nastavení / kmenová data / transakce. Balíček tedy bere objekty druhu „nastavení“ (volitelně
 * i kmenová data — subjekty a číselníky, aby šlo na testu zkoušet se skutečnými partnery).
 *
 * Formát je **tabulka na objekt v tom tvaru, kterému rozumí obecný import** (`importTemplateTable`
 * → `importRecords`): odkazy se nesou kódem cíle, ne vnitřním id, protože id se mezi prostředími
 * liší. Nasazení balíčku je tedy obyčejný import se vším, co umí — aktualizace podle jedinečného
 * klíče, savepoint na řádek, suchý běh (Zkontrolovat) a protokol chyb.
 *
 * Co se nepřenáší a proč:
 * - tajné údaje (klíče, hesla) — `importTemplateTable` pole se `secret` vynechává; napojení se tedy
 *   přenese i s nastavením, ale klíč se na cílovém prostředí vyplní ručně (a je to tak správně);
 * - zařízení a tiskárny — patří konkrétnímu počítači, ne firmě;
 * - poslední hodnoty a vrácená čísla z řad — provozní smetí, ne nastavení;
 * - další číslo v číselných řadách — na nové firmě má číslování začínat od začátku.
 */
import { dataKinds } from "@/core/data-kind";
import { UserError, type ActionOutcome, type RecordData } from "@/core/module";
import { isSingleton, type ObjectDef } from "@/core/object";
import { byDependencies } from "./setup";
import { importRecords, importTemplateTable, withExtFields } from "./import";
import { inTenant, type Ctx } from "./data";
import { hiddenFields } from "./ui";
import { fillLabel, resolveLabel, type Lang } from "@/core/labels";
import { labelTable, modules, registry } from "@/registry";
import type { PrismaClient } from "@/generated/prisma/client";

/** Objekty, které do balíčku nepatří, i když je druh dat řadí k nastavení. */
const SKIP = new Set([
  "sys.lastValue", // zapamatované hodnoty uživatele
  "sys.numberSeqFree", // vrácená čísla smazaných konceptů
  "int.device", // tisková stanice patří počítači
  "int.devicePrinter",
  "int.printerModel",
]);

/** Pole, která se do balíčku nedávají (stav číslování, protokoly). */
const SKIP_FIELDS = new Set(["nextNumber", "nextValue"]);

/** Nejvíc záznamů jednoho objektu v balíčku. */
const MAX_ROWS = 20_000;

export interface ConfigTable {
  object: string;
  head: string[];
  rows: string[][];
}

export interface ConfigPackage {
  version: 1;
  capturedAt: string;
  tenantId: string;
  company: string;
  scope: { master: boolean; connections: boolean };
  tables: ConfigTable[];
}

export interface ConfigScope {
  /** i kmenová data (subjekty, odběratelé, dodavatelé, položky) */
  master?: boolean;
  /** i napojení integrací (bez tajných údajů) */
  connections?: boolean;
}

/**
 * Objekty do balíčku v pořadí, ve kterém se dají nasadit: modul až za svými závislostmi a uvnitř
 * modulu objekt až za těmi, na které odkazuje (systémové účty za účty, hodnoty dimenzí za dimenzemi,
 * řádky profilu za profilem). Pořadí v registru na to nestačí — `gl.systemAccount` je v něm dřív
 * než `gl.account`. Kruh v odkazech (obousměrná vazba) se bere jako pořadí po modulech.
 */
export function configObjects(ctx: Ctx, scope: ConfigScope): ObjectDef[] {
  const kinds = dataKinds([...registry.objects.values()]);
  const picked: ObjectDef[] = [];
  for (const m of byDependencies(modules.filter((x) => ctx.modules.has(x.id)))) {
    for (const def of registry.objects.values()) {
      if (def.id.split(".")[0] !== m.id || def.scope !== "company" || def.systemOnly) continue;
      if (SKIP.has(def.id)) continue;
      if (def.id === "int.connection" && !scope.connections) continue;
      const kind = kinds.get(def.id)?.kind;
      if (kind === "setup" || (kind === "master" && scope.master)) picked.push(def);
    }
  }
  // stabilní topologické řazení podle odkazů uvnitř balíčku
  const inPkg = new Map(picked.map((d) => [d.id, d]));
  const out: ObjectDef[] = [];
  const state = new Map<string, "open" | "done">();
  const visit = (def: ObjectDef) => {
    if (state.get(def.id)) return; // hotový, nebo rozpracovaný (kruh) — nechat tam, kde je
    state.set(def.id, "open");
    for (const f of Object.values(def.fields)) {
      const target = f.edt.refObject;
      if (!target || target === def.id) continue;
      const dep = inPkg.get(target);
      if (dep) visit(dep);
    }
    state.set(def.id, "done");
    out.push(def);
  };
  picked.forEach(visit);
  return out;
}

/** Balíček konfigurace z aktuální firmy. */
export async function buildConfig(ctx: Ctx, scope: ConfigScope, lang: Lang, client?: PrismaClient): Promise<ConfigPackage> {
  if (!ctx.companyId) throw new UserError("@SYS:NoAccess");
  const defs = configObjects(ctx, scope);
  const tables = await inTenant(
    ctx,
    async (s) => {
      const out: ConfigTable[] = [];
      for (const def of defs) {
        // systémové čtení: balíček je celé nastavení firmy, ne výřez podle práv na jednotlivé agendy
        const sys = s.sys();
        const rows: RecordData[] = [];
        for (let page = 1; rows.length < MAX_ROWS; page++) {
          const r = await sys.list(def.id, { page, pageSize: 500, maxPageSize: 500, lang, sort: def.titleField });
          rows.push(...r.rows);
          if (r.rows.length < 500) break;
        }
        if (!rows.length) continue;
        const full = withExtFields(ctx, def);
        const { head, body, fields } = importTemplateTable(full, lang, hiddenFields(ctx, full), rows, undefined, ctx.dims);
        // stav číslování se nepřenáší (nová firma čísluje od začátku)
        const drop = fields.map((n, i) => (SKIP_FIELDS.has(n) ? i : -1)).filter((i) => i >= 0);
        const keep = <T>(r: T[]) => r.filter((_, i) => !drop.includes(i));
        out.push({ object: def.id, head: keep(head), rows: body.map(keep) });
      }
      return out;
    },
    client,
  );
  const company = await inTenant(ctx, (s) => s.sys().get("sys.company", String(ctx.companyId)), client);
  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    tenantId: ctx.tenantId,
    company: String(company?.code ?? ""),
    scope: { master: !!scope.master, connections: !!scope.connections },
    tables,
  };
}

export interface ConfigApplyReport {
  objects: number;
  created: number;
  updated: number;
  errors: { object: string; row: number; message: string }[];
  /** napojení, kterým je potřeba doplnit klíč (tajné údaje se nepřenášejí) */
  secrets: string[];
}

/**
 * Nasazení balíčku do aktuální firmy. `dryRun` = jen kontrola, nic se nezapíše.
 *
 * Jen do firmy bez transakcí: do firmy, která už účtuje, tohle není obnova, ale slučování —
 * tam by se tiše přepsalo nastavení, podle kterého vznikly existující doklady.
 */
export async function applyConfig(ctx: Ctx, pkg: ConfigPackage, opts: { dryRun: boolean; lang: Lang }, client?: PrismaClient): Promise<ConfigApplyReport> {
  if (pkg.version !== 1 || !Array.isArray(pkg.tables)) throw new UserError("@SYS:ConfigBadFile");
  const order = configObjects(ctx, { master: true, connections: true }).map((d) => d.id);
  const tables = [...pkg.tables].sort((a, b) => order.indexOf(a.object) - order.indexOf(b.object));
  const report: ConfigApplyReport = { objects: 0, created: 0, updated: 0, errors: [], secrets: [] };
  for (const tbl of tables) {
    const def = registry.objects.get(tbl.object);
    if (!def || !ctx.modules.has(tbl.object.split(".")[0])) continue; // modul firma nemá → vynechat
    // Tabulka bez jedinečného klíče (řádky účtovacích profilů, kroky workflow, podpisující): import
    // nemá podle čeho poznat, že záznam už existuje, a při opakovaném nasazení by ho založil znovu.
    // U konfigurace je jediný smysluplný výklad „balíček je obsah téhle tabulky“, takže se nahradí.
    // Parametry modulu mají jeden záznam firmy a ty import upraví sám (`isSingleton`).
    if (!opts.dryRun && !def.unique?.length && !def.importKey?.length && !isSingleton(def))
      await inTenant(
        ctx,
        async (s) => {
          const sys = s.sys();
          for (const row of (await sys.list(def.id, { page: 1, pageSize: 1000, maxPageSize: 1000 })).rows) await sys.remove(def.id, String(row.id));
        },
        client,
      );
    const r = await importRecords(ctx, tbl.object, { headers: tbl.head, rows: tbl.rows }, { dryRun: opts.dryRun, lang: opts.lang }, client);
    report.objects += 1;
    report.created += r.created;
    report.updated += r.updated;
    for (const e of r.errors) report.errors.push({ object: tbl.object, row: e.row, message: e.message });
    if (tbl.object === "int.connection" && tbl.rows.length) report.secrets.push(...tbl.rows.map((row) => row[tbl.head.indexOf(def.titleField)] ?? "").filter(Boolean));
  }
  return report;
}

/** Má firma transakce? (obnova konfigurace jen do firmy, která ještě neúčtuje) */
export async function hasTransactions(ctx: Ctx, client?: PrismaClient): Promise<string | null> {
  const kinds = dataKinds([...registry.objects.values()]);
  return inTenant(
    ctx,
    async (s) => {
      for (const def of registry.objects.values()) {
        if (def.scope !== "company" || kinds.get(def.id)?.kind !== "trans") continue;
        if (!ctx.modules.has(def.id.split(".")[0])) continue;
        const r = await s.sys().list(def.id, { page: 1, pageSize: 1, maxPageSize: 1 });
        if (r.total > 0) return def.id;
      }
      return null;
    },
    client,
  );
}

/** Překlad zprávy do jazyka uživatele (jako `company-wipe.ts`). */
const msg = (ctx: Ctx, ref: string, params: Record<string, string | number> = {}) =>
  fillLabel(resolveLabel(labelTable, ref, (ctx.lang ?? "cs") as Lang), Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])));

/** Příloha s balíčkem (poslední nahraná) — balíček je příloha záznamu, ne sloupec v tabulce. */
async function packageFile(ctx: Ctx, id: string, client?: PrismaClient) {
  const { listDocuRefs, readFile } = await import("./docuref");
  const files = (await listDocuRefs(ctx, "sys.companyConfig", id, client)).filter((f) => f.kind === "file" && f.name.endsWith(".json"));
  const last = files[files.length - 1];
  if (!last) throw new UserError("@SYS:ConfigNoPackage");
  const f = await readFile(ctx, String(last.id), client);
  return { name: last.name, data: f.data as Buffer };
}

const parsePackage = (data: Buffer): ConfigPackage => {
  try {
    return JSON.parse(data.toString("utf8")) as ConfigPackage;
  } catch {
    throw new UserError("@SYS:ConfigBadFile");
  }
};

/** Pořídit balíček z aktuální firmy a přiložit ho k záznamu konfigurace. */
export async function captureConfigAction(ctx: Ctx, id: string, client?: PrismaClient): Promise<ActionOutcome> {
  const { addFile } = await import("./docuref");
  const rec = await inTenant(ctx, (s) => s.sys().get("sys.companyConfig", id), client);
  if (!rec) throw new UserError("@SYS:NotFound");
  const lang = (ctx.lang ?? "cs") as Lang;
  const pkg = await buildConfig(ctx, { master: !!rec.withMaster, connections: !!rec.withConnections }, lang, client);
  const records = pkg.tables.reduce((n, t) => n + t.rows.length, 0);
  const data = Buffer.from(JSON.stringify(pkg, null, 1), "utf8");
  await addFile(ctx, "sys.companyConfig", id, { name: `konfigurace-${String(rec.code)}.json`, type: "application/json", data }, client);
  await inTenant(
    ctx,
    // readOnly pole doplňuje jen logika, a ta si o to musí říct (`system: true`)
    (s) => s.sys().save("sys.companyConfig", id, { capturedAt: pkg.capturedAt, sourceCompany: pkg.company, objectCount: pkg.tables.length, recordCount: records }, { system: true }),
    client,
  );
  return { message: msg(ctx, "@SYS:ConfigCaptured", { objects: pkg.tables.length, records }) };
}

/** Nasazení balíčku do aktuální firmy — `dryRun` = jen kontrola. */
export async function restoreConfigAction(ctx: Ctx, id: string, dryRun: boolean, client?: PrismaClient): Promise<ActionOutcome> {
  const lang = (ctx.lang ?? "cs") as Lang;
  const pkg = parsePackage((await packageFile(ctx, id, client)).data);
  if (!dryRun) {
    const trans = await hasTransactions(ctx, client);
    if (trans) throw new UserError("@SYS:ConfigHasTrans", { object: trans });
  }
  // Zkontrolovat zároveň doplní údaje z balíčku: u konfigurace přiložené z jiného prostředí
  // (přenos souborem) je jinak nikdo nevyplní
  if (dryRun)
    await inTenant(
      ctx,
      (s) =>
        s.sys().save("sys.companyConfig", id, {
          capturedAt: pkg.capturedAt ?? null,
          sourceCompany: pkg.company ?? null,
          objectCount: pkg.tables.length,
          recordCount: pkg.tables.reduce((n, t) => n + t.rows.length, 0),
          withMaster: !!pkg.scope?.master,
          withConnections: !!pkg.scope?.connections,
        }, { system: true }),
      client,
    );
  const r = await applyConfig(ctx, pkg, { dryRun, lang }, client);
  const text = [
    msg(ctx, dryRun ? "@SYS:ConfigCheckDone" : "@SYS:ConfigApplied", { objects: r.objects, created: r.created, updated: r.updated }),
    r.errors.length ? msg(ctx, "@SYS:ConfigErrors", { n: r.errors.length, first: `${r.errors[0].object}: ${r.errors[0].message}`.slice(0, 120) }) : "",
    r.secrets.length ? msg(ctx, "@SYS:ConfigSecrets", { list: r.secrets.join(", ").slice(0, 120) }) : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { message: text, warn: r.errors.length > 0 };
}

