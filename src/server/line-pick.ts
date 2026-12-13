/**
 * Výběr řádků zaškrtávacím seznamem (`ObjectDef.lines[].pick`): řádek = odkaz na záznam (účastník výdaje akce),
 * nabídka = záznamy cíle odkazu omezené hodnotami hlavičky (`scope`: pole cíle ← pole hlavičky). Uložení v jedné
 * transakci založí zaškrtnuté řádky, které chybí, a smaže odškrtnuté — přes datovou službu (oprávnění, obsluhy).
 */
import { UserError, type RecordData } from "@/core/module";
import { registry } from "@/registry";
import { getObject, inTenant, type Ctx } from "./data";

export interface PickOption {
  id: string;
  title: string;
  checked: boolean;
}

function spec(objectId: string, lineObject: string) {
  const def = getObject(objectId);
  const line = def.lines?.find((l) => l.object === lineObject && l.pick);
  if (!line?.pick) throw new UserError("@SYS:NotFound");
  const ld = registry.objects.get(lineObject)!;
  const target = ld.fields[line.pick.field]?.edt.refObject;
  if (!target) throw new UserError("@SYS:NotFound");
  return { line, pick: line.pick, target, td: registry.objects.get(target)! };
}

/** `id` prázdné = nový záznam: nabídka podle hodnot formuláře `values` (pole omezení), nic zaškrtnuté. */
export async function pickOptions(ctx: Ctx, objectId: string, id: string, lineObject: string, values?: RecordData): Promise<PickOption[]> {
  const { line, pick, target, td } = spec(objectId, lineObject);
  return inTenant(ctx, async (s) => {
    const head = id ? await s.get(objectId, id) : (values ?? null);
    if (!head) throw new UserError("@SYS:NotFound");
    if (!id && Object.values(pick.scope ?? {}).some((hf) => !head[hf])) return [];
    const where: RecordData = Object.fromEntries(Object.entries(pick.scope ?? {}).map(([tf, hf]) => [tf, head[hf] ?? null]));
    const all = await s.find(target, where, 2000, td.defaultSort ? { [td.defaultSort.field]: td.defaultSort.dir } : undefined);
    const have = new Set(id ? (await s.find(lineObject, { [line.field]: id }, 5000)).map((r) => String(r[pick.field] ?? "")) : []);
    const keep = pick.only ? new Set(pick.only(all).map((o) => String(o.id))) : null;
    const opts = keep ? all.filter((o) => keep.has(String(o.id)) || have.has(String(o.id))) : all;
    return opts.map((o) => ({ id: String(o.id), title: String(o[td.titleField] ?? o.id), checked: have.has(String(o.id)) }));
  });
}

export async function pickSave(ctx: Ctx, objectId: string, id: string, lineObject: string, ids: string[]): Promise<{ added: number; removed: number }> {
  const { line, pick } = spec(objectId, lineObject);
  const allowed = new Set((await pickOptions(ctx, objectId, id, lineObject)).map((o) => o.id));
  const want = new Set(ids.filter((x) => allowed.has(x)));
  return inTenant(ctx, async (s) => {
    const rows = await s.find(lineObject, { [line.field]: id }, 5000);
    const have = new Set(rows.map((r) => String(r[pick.field] ?? "")));
    let removed = 0;
    for (const r of rows)
      if (!want.has(String(r[pick.field] ?? ""))) {
        await s.remove(lineObject, String(r.id));
        removed++;
      }
    let added = 0;
    for (const x of want)
      if (!have.has(x)) {
        await s.save(lineObject, null, { [line.field]: id, [pick.field]: x });
        added++;
      }
    return { added, removed };
  });
}
