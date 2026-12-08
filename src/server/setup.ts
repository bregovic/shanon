/**
 * Výchozí nastavení firmy: číselné řady a další výchozí data zapnutých
 * modulů (ModuleDef.numberSeqs, ModuleDef.setup). Zakládá jen to, co chybí —
 * úpravy tenanta nikdy nepřepíše, lze ho tedy spouštět opakovaně.
 *
 * Spouští se samo: při založení firmy a při zapnutí modulu; ručně v
 * Systém → Výchozí nastavení.
 */
import { setupJobs } from "@/modules/sys/batch";
import { setupPrintTemplates } from "@/modules/prt";
import { resolveLabel, type Lang } from "@/core/labels";
import type { DataApi } from "@/core/module";
import { labelTable, modules } from "@/registry";

/** Vrací počty založených záznamů podle objektu. */
/** Moduly v pořadí registru, ale každý až za svými závislostmi (stabilní topologické řazení). */
export function byDependencies<M extends { id: string; dependsOn: string[] }>(list: M[]): M[] {
  const byId = new Map(list.map((m) => [m.id, m]));
  const out: M[] = [];
  const seen = new Set<string>();
  const visit = (m: M) => {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    for (const d of m.dependsOn) {
      const dep = byId.get(d);
      if (dep) visit(dep);
    }
    out.push(m);
  };
  list.forEach(visit);
  return out;
}

export async function setupCompany(api: DataApi, enabled: Set<string>, lang: Lang = "cs"): Promise<Record<string, number>> {
  const created: Record<string, number> = {};
  const counting: DataApi = {
    ...api,
    create: async (o, d) => {
      const r = await api.create(o, d);
      created[o] = (created[o] ?? 0) + 1;
      return r;
    },
  };
  // pořadí závislostí: modul až po modulech, na kterých závisí (registr je seřazený pro menu — int je před wf)
  for (const m of byDependencies(modules)) {
    if (!enabled.has(m.id)) continue;
    for (const s of m.numberSeqs ?? []) {
      // Použití jen pokud ho ještě nemá jiná řada (tenant si mohl určit vlastní)
      const usedFor = s.usedFor && !(await api.find("sys.numberSeq", { usedFor: s.usedFor }, { take: 1 })).length ? s.usedFor : null;
      const [existing] = await api.find("sys.numberSeq", { code: s.code }, { take: 1 });
      if (existing) {
        // existující řadě jen doplnit prázdné Použití, nic nepřepisovat
        if (usedFor && !existing.usedFor) await api.update("sys.numberSeq", String(existing.id), { usedFor });
        continue;
      }
      await counting.create("sys.numberSeq", {
        code: s.code,
        name: resolveLabel(labelTable, s.name, lang),
        format: s.format,
        nextNumber: 1,
        usedFor,
        continuous: !!s.continuous,
      });
    }
    await m.setup?.(counting);
    // výchozí dávkové úlohy modulu (název v jazyce uživatele)
    if (m.jobs?.length) await setupJobs(counting, m.jobs.map((j) => ({ ...j, label: resolveLabel(labelTable, j.label, lang) })));
    // výchozí tiskové šablony dokladů modulu
    if (m.printables?.length) await setupPrintTemplates(counting, m.printables.map((p) => ({ ...p, name: resolveLabel(labelTable, p.label, lang), extraTemplates: p.extraTemplates?.map((x) => ({ ...x, label: resolveLabel(labelTable, x.name, lang) })) })));
  }
  return created;
}
