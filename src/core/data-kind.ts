/**
 * Druh dat objektu (CR: čištění testovací firmy, přenos při go-live, sdílení):
 * - `setup` = nastavení (účty, dimenze, pravidla, řady, parametry, šablony),
 * - `master` = kmenová data (adresář, partneři, položky, zaměstnanci),
 * - `trans` = transakce (doklady, výpisy, deníky, zápisy, protokoly).
 *
 * Výchozí druh se odvodí z definice (`dataKindOf`), výjimky nese `ObjectDef.dataKind`; organizace ho může přepsat
 * v Správa systému → Druhy dat (`sys.dataPolicy`). Čištění firmy (`src/server/company-wipe.ts`) podle druhu:
 * nastavení ponechá, transakce smaže, kmenová data založená od zvoleného data smaže; `follow` = smaže se jen
 * se záznamem, na který odkazuje (řádky, hodnota dimenze partnera se subjektem).
 */
import type { ObjectDef } from "./object";

export type DataKind = "setup" | "master" | "trans";
export type DataCleanup = "keep" | "delete" | "since" | "follow";

export interface DataKindInfo {
  kind: DataKind;
  cleanup: DataCleanup;
  /** pole, podle kterých záznam následuje smazání nadřazeného (cleanup = follow) */
  follow: string[];
}

/** Rodič vlastněných řádků: objekt řádků → [objekt hlavičky, pole odkazu]. */
function lineParents(objects: ObjectDef[]): Map<string, { parent: ObjectDef; field: string }> {
  const out = new Map<string, { parent: ObjectDef; field: string }>();
  for (const o of objects)
    for (const l of o.lines ?? []) if (l.owned !== false && !l.via && l.object !== o.id && !out.has(l.object)) out.set(l.object, { parent: o, field: l.field });
  return out;
}

export const cleanupOfKind = (k: DataKind): DataCleanup => (k === "trans" ? "delete" : k === "master" ? "since" : "keep");

/** Druh dat všech objektů (výchozí z kódu). */
export function dataKinds(objects: ObjectDef[]): Map<string, DataKindInfo> {
  const parents = lineParents(objects);
  const byId = new Map(objects.map((o) => [o.id, o]));
  const kindOf = (o: ObjectDef, depth = 0): DataKind => {
    if (o.dataKind) return o.dataKind;
    const p = parents.get(o.id);
    if (p && depth < 10) return kindOf(p.parent, depth + 1);
    if (o.id.endsWith(".parameters") || o.datTemplate || o.datLayer) return "setup";
    if (o.systemOnly || o.numberSeq) return "trans";
    return "setup";
  };
  const out = new Map<string, DataKindInfo>();
  for (const o of objects) {
    const kind = kindOf(o);
    const p = parents.get(o.id);
    const follow = o.dataFollow ?? (p && byId.has(p.parent.id) ? [p.field] : []);
    // řádky a záznamy s `dataFollow` se mažou se svým nadřazeným; transakce vždy
    const cleanup: DataCleanup = o.dataCleanup ?? (kind === "trans" ? "delete" : follow.length ? "follow" : cleanupOfKind(kind));
    out.set(o.id, { kind, cleanup, follow });
  }
  return out;
}

/** Výchozí druhy z registru (vyplní `src/registry.ts`), pro výchozí nastavení tabulky Druhy dat. */
export const DATA_KINDS = new Map<string, DataKindInfo>();
