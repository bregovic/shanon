/**
 * Evidence příloh agend v DMS: soubor přílohy záznamu, jehož agenda má složku s pravidlem (agenda + podmínka),
 * dostane dokument v té složce (odkaz `sourceFileId`, soubor se nekopíruje). Hned při nahrání / smazání / změně
 * druhu přílohy (`ModuleDef.onFiles`) a dávkou `dms.syncFiles` (hromadné cesty: import, sloučení, zalistování).
 * Počet dotazů nezávisí na počtu souborů (hromadná čtení), zakládání po `SYNC_BATCH` za běh.
 */
import { parseCondition } from "@/core/filter";
import type { DataApi, FileInfo, RecordData } from "@/core/module";
import { appRegistry } from "@/core/registry-ref";

const SYNC_BATCH = 200;

interface Rule {
  folderId: string;
  typeId: string | null;
  objectId: string;
  pairs: [string, string][];
}

async function rules(data: DataApi): Promise<Rule[]> {
  const folders = await data.find("dms.folder", { blocked: false, sourceObject: { not: null } }, { orderBy: { path: "asc" } });
  return (
    folders
      .filter((f) => f.sourceObject && appRegistry().objects.has(String(f.sourceObject)))
      .map((f) => ({ folderId: String(f.id), typeId: (f.typeId as string) ?? null, objectId: String(f.sourceObject), pairs: parseCondition(f.sourceCondition) }))
      // pravidla s podmínkou mají přednost (Poskytnuté dary před Přijatými fakturami)
      .sort((a, b) => Number(!a.pairs.length) - Number(!b.pairs.length))
  );
}

const baseName = (name: string) => name.replace(/\.[^.]{1,8}$/, "") || name;

/**
 * Srovná evidenci: `ids` = jen tyto přílohy (okamžitá změna), jinak všechny přílohy agend s pravidlem.
 * Vrací počty založených, odebraných a upravených dokumentů.
 */
export async function syncFiles(data: DataApi, ids?: string[]): Promise<{ created: number; removed: number; updated: number }> {
  const out = { created: 0, removed: 0, updated: 0 };
  if (!data.files || !data.companyId) return out;
  const all = await rules(data);
  const objects = [...new Set(all.map((r) => r.objectId))];
  const files = ids ? (await data.files({ ids })).filter((f) => objects.includes(f.objectId)) : await data.files({ objects });
  const byId = new Map(files.map((f) => [f.id, f]));
  const existing = await data.find("dms.document", ids ? { sourceFileId: { in: ids } } : { linked: true });

  // soubor u dokladu už není → dokument pryč (pravidlo zrušené = dokument zůstane, soubor pořád existuje)
  const gone = existing.filter((d) => !byId.has(String(d.sourceFileId)));
  const still = gone.length ? new Set((await data.files({ ids: gone.map((d) => String(d.sourceFileId)) })).map((f) => f.id)) : new Set<string>();
  for (const d of gone) {
    if (still.has(String(d.sourceFileId))) continue;
    await data.remove("dms.document", String(d.id));
    out.removed++;
  }

  // druh přílohy změněný u dokladu → typ dokumentu
  const types = await data.find("org.attachmentType", {});
  const typeByCode = new Map(types.map((t) => [String(t.code), String(t.id)]));
  for (const d of existing) {
    const f = byId.get(String(d.sourceFileId));
    if (!f) continue;
    const typeId = f.docType ? typeByCode.get(f.docType) : undefined;
    const patch: RecordData = {};
    if (typeId && typeId !== d.typeId) patch.typeId = typeId;
    if (f.name !== d.fileName) patch.fileName = f.name;
    if (Object.keys(patch).length) {
      await data.update("dms.document", String(d.id), patch);
      out.updated++;
    }
  }

  const have = new Set(existing.map((d) => String(d.sourceFileId)));
  const missing = files.filter((f) => !have.has(f.id)).slice(0, SYNC_BATCH);
  if (!missing.length) return out;

  // záznamy a podmínky pravidel po agendách — jeden dotaz na agendu a pravidlo, ne na soubor
  const byObject = new Map<string, FileInfo[]>();
  for (const f of missing) byObject.set(f.objectId, [...(byObject.get(f.objectId) ?? []), f]);
  for (const [objectId, list] of byObject) {
    const def = appRegistry().objects.get(objectId)!;
    const recIds = [...new Set(list.map((f) => f.recordId))];
    const recs = new Map((await data.find(objectId, { id: { in: recIds } })).map((r) => [String(r.id), r]));
    const matched = new Map<Rule, Set<string>>();
    for (const r of all.filter((x) => x.objectId === objectId)) matched.set(r, r.pairs.length && data.matching ? await data.matching(objectId, recIds, r.pairs) : new Set(recIds));
    for (const f of list) {
      const rule = [...matched].find(([, set]) => set.has(f.recordId))?.[0];
      const rec = recs.get(f.recordId);
      if (!rule || !rec) continue;
      await data.create("dms.document", {
        name: baseName(f.name),
        folderId: rule.folderId,
        typeId: (f.docType && typeByCode.get(f.docType)) || rule.typeId,
        linked: true,
        sourceFileId: f.id,
        fileName: f.name,
        mime: f.mime,
        size: f.size,
        addedAt: f.createdAt,
        addedBy: f.createdBy,
        sourceObject: objectId,
        sourceId: f.recordId,
        sourceTitle: String(rec[def.titleField] ?? "").slice(0, 200),
      });
      out.created++;
    }
  }
  return out;
}

/** Výchozí nastavení: úrovně složek, základní složky s pravidly pro faktury a dary, první evidence příloh. */
export async function dmsSetup(data: DataApi) {
  if (!data.companyId) return;
  if (!(await data.find("dms.folderLevel", {}, { take: 1 })).length) {
    for (const [position, name] of [
      [1, "Kategorie"],
      [2, "Podkategorie"],
      [3, "Složka"],
    ] as const)
      await data.create("dms.folderLevel", { position, name });
  }
  if (!(await data.find("dms.folder", {}, { take: 1 })).length) {
    const type = new Map((await data.find("org.attachmentType", {})).map((t) => [String(t.code), String(t.id)]));
    const has = (objectId: string) => appRegistry().objects.has(objectId);
    const add = async (code: string, name: string, sortOrder: number, extra: RecordData = {}, parentId?: string) =>
      String((await data.create("dms.folder", { code, name, sortOrder, parentId: parentId ?? null, ...extra })).id);
    await add("SMLOUVY", "Smlouvy", 10, { typeId: type.get("SMLOUVA") ?? null });
    await add("ZDRAVI", "Zdravotní dokumenty", 20, { typeId: type.get("ZDRAVI") ?? null });
    const fak = await add("FAKTURY", "Faktury", 30, { typeId: type.get("FAKTURA") ?? null });
    if (has("ar.invoice")) await add("VYDANE", "Vystavené faktury", 10, { typeId: type.get("FAKTURA") ?? null, sourceObject: "ar.invoice" }, fak);
    if (has("ap.invoice")) {
      await add("PRIJATE", "Přijaté faktury", 20, { typeId: type.get("FAKTURA") ?? null, sourceObject: "ap.invoice" }, fak);
      await add("DARY", "Poskytnuté dary", 40, { typeId: type.get("DAR") ?? null, sourceObject: "ap.invoice", sourceCondition: "docType: donation" });
    }
    await add("OSTATNI", "Ostatní", 90, { typeId: type.get("OSTATNI") ?? null });
  }
  await syncFiles(data);
}
