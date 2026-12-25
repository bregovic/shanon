/**
 * Vložení řádků ze schránky (Excel) do mřížky řádků dokladu (`InlineLines`): každý řádek tabulky upraví řádek,
 * na který vyšel, nebo založí nový. Hodnoty se převádějí stejně jako v importu (odkaz podle kódu / názvu, výčet
 * podle popisku, česká čísla) a data i zkratkami `parseDateInput`. Vše v jedné transakci: při jediné chybě se
 * neuloží nic a vrátí se seznam chyb. Prázdná buňka hodnotu nemění.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type RecordData } from "@/core/module";
import type { FieldDef } from "@/core/object";
import { fillLabel, resolveLabel, type Lang } from "@/core/labels";
import { labelTable } from "@/registry";
import { parseDateInput, parseDateTimeInput } from "@/lib/date-input";
import { PASTE_MAX_ROWS } from "@/lib/paste-table";
import { cellValue, columnHeader, refResolver, withExtFields } from "./import";
import { forgetReads, getObject, inTenant, type Ctx } from "./data";

export interface PasteInput {
  parentField: string;
  parentId: string;
  /** pole sloupců vložené tabulky; víc polí = sdílený sloupec mřížky (`gridColumn`), platí to podle `visibleWhen` */
  columns: string[][];
  /** výchozí hodnoty nových řádků (z hlavičky a předchozího řádku) */
  base: RecordData;
  /** `base` řádku = rozepsaný nový řádek, do kterého se vkládá */
  rows: { base?: RecordData; id: string | null; version?: number; cells: string[] }[];
}

export interface PasteReport {
  created: number;
  updated: number;
  /** založené řádky (mřížka je označí, ať jde vložení hned smazat) */
  ids: string[];
  /** řádek = pořadí ve vložených datech (od 1) */
  errors: { row: number; column: string | null; message: string }[];
}

class Rollback extends Error {}

export async function pasteLines(ctx: Ctx, objectId: string, input: PasteInput, lang: Lang, client?: PrismaClient): Promise<PasteReport> {
  const def = withExtFields(ctx, getObject(objectId));
  const t = (ref: string, p?: Record<string, string>) => fillLabel(resolveLabel(labelTable, ref, lang), p);
  const has = (n: string) => Object.hasOwn(def.fields, n);
  if (!has(input.parentField) || def.fields[input.parentField].edt.kind !== "ref" || !input.columns.flat().every(has)) throw new UserError("@SYS:InvalidValue");
  if (input.rows.length > PASTE_MAX_ROWS) throw new UserError("@SYS:PasteTooMany", { max: String(PASTE_MAX_ROWS) });
  const report: PasteReport = { created: 0, updated: 0, ids: [], errors: [] };
  const label = (n: string) => (has(n) ? columnHeader(n, def.fields[n], lang, ctx.dims) : n);
  const err = (row: number, column: string | null, message: string) => {
    if (report.errors.length < 200) report.errors.push({ row, column, message });
  };
  const clean = (v: RecordData) => Object.fromEntries(Object.entries(v).filter(([k, x]) => has(k) && !def.fields[k].readOnly && k !== input.parentField && x !== null && x !== undefined && x !== ""));
  const base = clean(input.base);
  // sdílené sloupce až po ostatních (účet podle druhu účtu), odkazy omezené jiným polem úplně nakonec
  const order = input.columns
    .map((names, i) => ({ names, i }))
    .filter((c) => c.names.length)
    .sort((a, b) => rank(a.names, def.fields) - rank(b.names, def.fields));

  try {
    await inTenant(
      ctx,
      async (s) => {
        const { resolve } = refResolver(s);
        for (const [i, r] of input.rows.entries()) {
          if (r.cells.every((c) => !c.trim())) continue;
          const no = i + 1;
          const before = r.id ? await s.get(objectId, r.id) : null;
          // upravit jde jen řádek téhož dokladu
          if (r.id && String(before?.[input.parentField]) !== input.parentId) throw new UserError("@SYS:NotFound");
          const values: RecordData = r.id ? {} : r.base ? clean(r.base) : { ...base };
          const seen = () => ({ ...(before ?? {}), ...values });
          let bad = false;
          for (const c of order) {
            const raw = (r.cells[c.i] ?? "").trim();
            if (!raw) continue;
            const now = seen();
            const name = c.names.length === 1 ? c.names[0] : c.names.find((n) => !def.fields[n].visibleWhen || def.fields[n].visibleWhen!.in.map(String).includes(String(now[def.fields[n].visibleWhen!.field] ?? "")));
            if (!name) {
              err(no, label(c.names[0]), `${t("@SYS:InvalidValue")} (${raw})`);
              bad = true;
              continue;
            }
            const f = def.fields[name];
            // sloupec, který počítá systém, se ve vložené tabulce přeskočí
            if (f.readOnly) continue;
            if (f.edt.kind === "ref") {
              const id = await resolve(f, raw, now);
              if (id) values[name] = id;
              else {
                err(no, label(name), t(id === null ? "@SYS:ImportAmbiguous" : "@SYS:ImportNotFound", { value: raw }));
                bad = true;
              }
              continue;
            }
            const date = f.edt.kind === "date" ? parseDateInput(raw) : f.edt.kind === "datetime" ? parseDateTimeInput(raw) : undefined;
            const [v, e] = date ? [date, null] : cellValue(f, raw, lang);
            if (e) {
              err(no, label(name), `${t(e)} (${raw})`);
              bad = true;
            } else values[name] = v;
          }
          if (bad) continue;
          await s.tx.$executeRawUnsafe("SAVEPOINT shanon_paste_row");
          try {
            const saved = await s.save(objectId, r.id, r.id ? values : { ...values, [input.parentField]: input.parentId }, { version: r.version });
            await s.tx.$executeRawUnsafe("RELEASE SAVEPOINT shanon_paste_row");
            if (r.id) report.updated++;
            else {
              report.created++;
              report.ids.push(String(saved.id));
            }
          } catch (e) {
            await s.tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT shanon_paste_row");
            forgetReads(s.tx);
            if (!(e instanceof UserError)) throw e;
            const fields = Object.entries(e.fields ?? {});
            if (!fields.length) err(no, null, t(e.label, e.params));
            for (const [n, m] of fields) err(no, label(n), t(m));
          }
        }
        if (report.errors.length) throw new Rollback();
      },
      client,
    );
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
    return { ...report, created: 0, updated: 0, ids: [] };
  }
  return report;
}

const rank = (names: string[], fields: Record<string, FieldDef>) => (names.some((n) => fields[n].lookupFilter) ? 2 : names.length > 1 ? 1 : 0);
