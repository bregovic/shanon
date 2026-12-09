/**
 * Evidence příloh agend v DMS: soubor přílohy záznamu, jehož agenda má složku s pravidlem (agenda + podmínka),
 * dostane dokument v té složce (odkaz `sourceFileId`, soubor se nekopíruje). Hned při nahrání / smazání / změně
 * druhu přílohy (`ModuleDef.onFiles`) a dávkou `dms.syncFiles` (hromadné cesty: import, sloučení, zalistování).
 * Počet dotazů nezávisí na počtu souborů (hromadná čtení), zakládání po `SYNC_BATCH` za běh.
 */
import { parseCondition } from "@/core/filter";
import type { DataApi, FileInfo, RecordData } from "@/core/module";
import { UserError } from "@/core/module";
import { appRegistry } from "@/core/registry-ref";
import { normalizeValue, refreshMetaText } from "./meta";

const SYNC_BATCH = 200;
/** nejvýš tolik dokumentů se při obnově údajů z dokladů upraví za běh (limit transakce), zbytek příště */
const FILL_BATCH = 200;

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
  const made: RecordData[] = [];
  // údaje z dokladů: nové dokumenty, při okamžité změně dotčené, v dávce všechny (doklad se mezitím mohl změnit)
  const fill = async () => {
    out.updated += await fillFromSource(data, [...made, ...existing.filter((d) => byId.has(String(d.sourceFileId)))]);
  };
  if (!missing.length) {
    await fill();
    return out;
  }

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
      const doc = await data.create("dms.document", {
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
      made.push(doc);
      out.created++;
    }
  }
  await fill();
  return out;
}

/**
 * Údaje z dokladu u příloh dokladů (`dms.sourceField`): text Údaje dokladu (hledání), Protistrana a metadata podle
 * kódu údaje typu přílohy. Ručně změněnou hodnotu metadat nepřepíše (porovnání s `autoValue`). Bez `docs` = všechny
 * přílohy dokladů (dávka: změny dokladů po nahrání souboru). Hromadně: jeden dotaz na agendu, typy a hodnoty.
 */
export async function fillFromSource(data: DataApi, docs?: RecordData[]): Promise<number> {
  if (!data.display || !data.companyId) return 0;
  const maps = (await data.find("dms.sourceField", { blocked: false })).sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0));
  const list = (docs ?? (await data.find("dms.document", { linked: true }))).filter((d) => d.linked && d.sourceObject && d.sourceId);
  if (!maps.length || !list.length) return 0;
  const typeIds = [...new Set(list.map((d) => d.typeId).filter(Boolean).map(String))];
  const typeFields = typeIds.length ? await data.find("org.attachmentTypeField", { typeId: { in: typeIds } }) : [];
  const values = await data.find("dms.documentValue", { documentId: { in: list.map((d) => String(d.id)) } });
  const t = (ref: string) => (data.t ? data.t(ref) : ref);
  let changed = 0;
  const byObject = new Map<string, RecordData[]>();
  for (const d of list) byObject.set(String(d.sourceObject), [...(byObject.get(String(d.sourceObject)) ?? []), d]);
  for (const [objectId, ds] of byObject) {
    const def = appRegistry().objects.get(objectId);
    const m = maps.filter((x) => x.sourceObject === objectId && def?.fields[String(x.field)]);
    if (!def || !m.length) continue;
    const shown = await data.display(objectId, [...new Set(ds.map((d) => String(d.sourceId)))], [...new Set(m.map((x) => String(x.field)))]);
    for (const d of ds) {
      if (changed >= FILL_BATCH) return changed;
      const v = shown.get(String(d.sourceId)) ?? {};
      const label = (n: string) => t(def.fields[n].label ?? def.fields[n].edt.label);
      const seen = new Set<string>();
      const info = m
        .map((x) => String(x.field))
        .filter((n) => v[n] && !seen.has(n) && seen.add(n))
        .map((n) => `${label(n)}: ${v[n]}`)
        .join(" · ")
        .slice(0, 2000);
      const cp = m.find((x) => x.target === "counterparty" && v[String(x.field)]);
      const patch: RecordData = {};
      if ((d.sourceInfo ?? "") !== info) patch.sourceInfo = info || null;
      if (cp && d.counterparty !== v[String(cp.field)].slice(0, 120)) patch.counterparty = v[String(cp.field)].slice(0, 120);
      let touched = false;
      // metadata podle kódu údaje (jen typ, který údaj má; ručně změněná hodnota zůstane)
      for (const x of m.filter((y) => y.target === "meta" && y.metaCode)) {
        const tf = typeFields.find((f) => f.typeId === d.typeId && f.code === x.metaCode);
        if (!tf) continue;
        const nv = normalizeValue(String(tf.kind ?? "text"), v[String(x.field)] ?? "");
        if (nv instanceof UserError) continue;
        const row = values.find((r) => r.documentId === d.id && r.fieldId === tf.id);
        if (!row) {
          if (nv) await data.create("dms.documentValue", { documentId: d.id, fieldId: tf.id, value: nv, autoValue: nv });
          touched = !!nv || touched;
        } else if ((!row.value || row.value === row.autoValue) && (row.value ?? "") !== nv) {
          await data.update("dms.documentValue", String(row.id), { value: nv || null, autoValue: nv || null });
          touched = true;
        }
      }
      if (Object.keys(patch).length) {
        await data.update("dms.document", String(d.id), patch);
        touched = true;
      }
      if (touched) {
        // údaje dokladu jsou i ve sloupci Metadata
        if (patch.sourceInfo !== undefined) await refreshMetaText(data, String(d.id));
        changed++;
      }
    }
  }
  return changed;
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
    const sml = await add("SMLOUVY", "Smlouvy", 10, { typeId: type.get("SMLOUVA") ?? null });
    if (has("ar.agreement")) await add("ODBERATELE", "Smlouvy s odběrateli", 10, { sourceObject: "ar.agreement" }, sml);
    if (has("ap.agreement")) await add("DODAVATELE", "Smlouvy s dodavateli", 20, { sourceObject: "ap.agreement" }, sml);
    await add("ZDRAVI", "Zdravotní dokumenty", 20, { typeId: type.get("ZDRAVI") ?? null });
    const fak = await add("FAKTURY", "Faktury", 30, { typeId: type.get("FAKTURA") ?? null });
    if (has("ar.invoice")) await add("VYDANE", "Vystavené faktury", 10, { typeId: type.get("FAKTURA") ?? null, sourceObject: "ar.invoice" }, fak);
    if (has("ap.invoice")) {
      await add("PRIJATE", "Přijaté faktury", 20, { typeId: type.get("FAKTURA") ?? null, sourceObject: "ap.invoice" }, fak);
      await add("UCTENKY", "Účtenky a pokladní lístky", 30, { typeId: type.get("SKEN") ?? null, sourceObject: "ap.invoice", sourceCondition: "docType: receipt" }, fak);
      await add("DARY", "Poskytnuté dary", 40, { typeId: type.get("DAR") ?? null, sourceObject: "ap.invoice", sourceCondition: "docType: donation" });
    }
    if (has("cash.voucher")) await add("POKLADNA", "Pokladní doklady", 50, { typeId: type.get("SKEN") ?? null, sourceObject: "cash.voucher" });
    await add("OSTATNI", "Ostatní", 90, { typeId: type.get("OSTATNI") ?? null });
  }
  await sourceFieldSetup(data);
  await syncFiles(data);
}

/** Výchozí zajímavá pole agend (protistrana, číslo, částka, data) — jen firmě, která žádná nemá. */
const DEFAULT_FIELDS: Record<string, [string, "info" | "meta" | "counterparty", string?][]> = {
  "ap.invoice": [["vendorId", "counterparty"], ["vendorId", "meta", "PARTNER"], ["externalNum", "meta", "CISLO"], ["invoiceNum", "info"], ["invoiceDate", "info"], ["amountGross", "meta", "CASTKA"], ["dueDate", "meta", "SPLATNOST"], ["description", "info"]],
  "ar.invoice": [["customerId", "counterparty"], ["customerId", "meta", "PARTNER"], ["invoiceNum", "meta", "CISLO"], ["invoiceDate", "info"], ["amountGross", "meta", "CASTKA"], ["dueDate", "meta", "SPLATNOST"], ["description", "info"]],
  "ar.agreement": [["customerId", "counterparty"], ["customerId", "meta", "STRANA"], ["agreementNum", "meta", "CISLO"], ["startDate", "meta", "OD"], ["endDate", "meta", "DO"], ["description", "info"]],
  "ap.agreement": [["vendorId", "counterparty"], ["vendorId", "meta", "STRANA"], ["agreementNum", "meta", "CISLO"], ["startDate", "meta", "OD"], ["endDate", "meta", "DO"], ["description", "info"]],
  "cash.voucher": [["partnerName", "counterparty"], ["subjectId", "counterparty"], ["docNum", "info"], ["date", "info"], ["amount", "info"], ["description", "info"]],
  "pos.receipt": [["customerId", "counterparty"], ["buyerName", "counterparty"], ["receiptNum", "info"], ["date", "info"], ["amountGross", "info"]],
};

async function sourceFieldSetup(data: DataApi) {
  if ((await data.find("dms.sourceField", {}, { take: 1 })).length) return;
  for (const [objectId, rows] of Object.entries(DEFAULT_FIELDS)) {
    const def = appRegistry().objects.get(objectId);
    if (!def) continue;
    let n = 0;
    for (const [field, target, metaCode] of rows) if (def.fields[field]) await data.create("dms.sourceField", { sourceObject: objectId, field, target, metaCode: metaCode ?? null, sortOrder: (n += 10) });
  }
}
