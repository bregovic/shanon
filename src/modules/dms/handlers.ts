/**
 * Obsluha DMS: složky (cesta a úroveň ze stromu, limit úrovní), dokumenty (výchozí typ ze složky, řádky metadat
 * podle typu, typ propsaný k příloze dokladu) a hodnoty metadat (kontrola podle druhu údaje, text pro hledání).
 */
import { parseSmartDate } from "@/core/filter";
import { UserError, type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";

async function maxLevel(data: DataApi): Promise<number> {
  const levels = await data.find("dms.folderLevel", {});
  return levels.reduce((m, l) => Math.max(m, Number(l.position) || 0), 0);
}

/** „Název: hodnota · …“ z metadat dokumentu (sloupec Metadata — filtr *text* hledá ve všech údajích). */
async function refreshMetaText(data: DataApi, documentId: string) {
  const values = (await data.find("dms.documentValue", { documentId })).filter((v) => String(v.value ?? "").trim());
  const fields = values.length ? new Map((await data.find("org.attachmentTypeField", { id: { in: values.map((v) => String(v.fieldId)) } })).map((f) => [String(f.id), f])) : new Map<string, RecordData>();
  const text = values
    .map((v) => ({ f: fields.get(String(v.fieldId)), v }))
    .sort((a, b) => Number(a.f?.sortOrder ?? 0) - Number(b.f?.sortOrder ?? 0))
    .map(({ f, v }) => `${f?.name ?? ""}: ${v.value}`)
    .join(" · ")
    .slice(0, 2000);
  const doc = await data.get("dms.document", documentId);
  if (doc && (doc.metaText ?? "") !== text) await data.update("dms.document", documentId, { metaText: text || null });
}

/** Hodnota podle druhu údaje: číslo s tečkou, datum d.m.rrrr, ano / ne. */
function normalizeValue(kind: string, raw: string): string | UserError {
  const v = raw.trim();
  if (!v) return "";
  if (kind === "number") {
    const n = v.replace(/\s/g, "").replace(",", ".");
    return /^-?\d+(\.\d+)?$/.test(n) ? n : new UserError("@DMS:ValueNumber", {}, { value: "@DMS:ValueNumber" });
  }
  if (kind === "date") {
    const d = parseSmartDate(v);
    if (!d) return new UserError("@DMS:ValueDate", {}, { value: "@DMS:ValueDate" });
    const [y, m, day] = d.split("-");
    return `${Number(day)}.${Number(m)}.${y}`;
  }
  if (kind === "bool") {
    const l = v.toLowerCase();
    if (["ano", "a", "yes", "y", "1", "true"].includes(l)) return "ano";
    if (["ne", "n", "no", "0", "false"].includes(l)) return "ne";
    return new UserError("@DMS:ValueBool", {}, { value: "@DMS:ValueBool" });
  }
  return v;
}

/** Výchozí typ složky; bez něj typ nejbližší nadřazené složky (Smlouvy → Nájem → Byt). */
export async function folderType(data: DataApi, folderId: string): Promise<string | null> {
  const f = await data.get("dms.folder", folderId);
  if (!f) return null;
  if (f.typeId) return String(f.typeId);
  const parts = String(f.path ?? "").split(".");
  const prefixes = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("."));
  if (!prefixes.length) return null;
  const up = (await data.find("dms.folder", { path: { in: prefixes } })).filter((x) => x.typeId).sort((a, b) => String(b.path).length - String(a.path).length);
  return up[0] ? String(up[0].typeId) : null;
}

export const dmsHandlers: Record<string, ObjectHandlers> = {
  "dms.folder": {
    async beforeSave(ctx, data) {
      const code = String(data.code ?? "");
      let level = 1;
      let path = code;
      if (data.parentId) {
        const parent = await ctx.data.get("dms.folder", String(data.parentId));
        if (!parent) return { parentId: "@SYS:NotFound" };
        // složka nesmí viset sama pod sebou ani pod svou podsložkou
        const own = data.id ? await ctx.data.get("dms.folder", String(data.id)) : null;
        const ownPath = String(own?.path ?? "");
        if (data.id && (parent.id === data.id || (ownPath && String(parent.path).startsWith(`${ownPath}.`)))) return { parentId: "@DMS:ParentCycle" };
        level = Number(parent.level ?? 1) + 1;
        path = `${parent.path}.${code}`;
      }
      const max = await maxLevel(ctx.data);
      if (max && level > max) throw new UserError("@DMS:TooDeep", { max: String(max) }, { parentId: "@DMS:TooDeep" });
      const named = (await ctx.data.find("dms.folderLevel", { position: level }, { take: 1 }))[0];
      data.level = level;
      data.path = path;
      data.levelName = named?.name ?? null;
    },
    // cesta podsložek se přepočte (přejmenovaný kód, přesun ve stromu) — uložení podsložky přepočte její podsložky
    async afterSave(ctx, data, isNew) {
      if (isNew) return;
      for (const c of await ctx.data.find("dms.folder", { parentId: data.id })) {
        if (String(c.path) !== `${data.path}.${c.code}`) await ctx.data.update("dms.folder", String(c.id), { parentId: data.id });
      }
    },
    async beforeDelete(ctx, data) {
      const child = await ctx.data.find("dms.folder", { parentId: data.id }, { take: 1 });
      const doc = await ctx.data.find("dms.document", { folderId: data.id }, { take: 1 });
      if (child.length || doc.length) return "@DMS:FolderNotEmpty";
    },
  },

  "dms.document": {
    async beforeSave(ctx, data, isNew) {
      if (isNew && !data.typeId && data.folderId) data.typeId = await folderType(ctx.data, String(data.folderId));
    },
    async afterSave(ctx, data) {
      const id = String(data.id);
      if (data.typeId) {
        // řádky metadat podle typu: chybějící údaje se založí prázdné, prázdné údaje jiného typu zmizí
        const fields = await ctx.data.find("org.attachmentTypeField", { typeId: data.typeId }, { orderBy: { sortOrder: "asc" } });
        const values = await ctx.data.find("dms.documentValue", { documentId: id });
        const have = new Set(values.map((v) => String(v.fieldId)));
        for (const f of fields) if (!have.has(String(f.id))) await ctx.data.create("dms.documentValue", { documentId: id, fieldId: f.id, typeId: data.typeId });
        for (const v of values) if (v.typeId !== data.typeId && !String(v.value ?? "").trim()) await ctx.data.remove("dms.documentValue", String(v.id));
        const missing = fields.filter((f) => f.mandatory && !values.some((v) => String(v.fieldId) === String(f.id) && String(v.value ?? "").trim()));
        if (missing.length && values.length) ctx.data.warn?.("@DMS:MetaMissing", { fields: missing.map((f) => String(f.name)).join(", ") });
      }
      // příloha dokladu: typ dokumentu = druh přílohy (vidí ho i Přílohy dokladu)
      if (data.linked && data.sourceFileId && ctx.data.setFileType) {
        const type = data.typeId ? await ctx.data.get("org.attachmentType", String(data.typeId)) : null;
        await ctx.data.setFileType(String(data.sourceFileId), type ? String(type.code) : null);
      }
    },
    async beforeDelete(ctx, data) {
      // příloha dokladu se maže u dokladu (dokument pak zmizí sám)
      if (data.linked && data.sourceFileId && ctx.data.files && (await ctx.data.files({ ids: [String(data.sourceFileId)] })).length) return "@DMS:DeleteInSource";
    },
  },

  "dms.documentValue": {
    async beforeSave(ctx, data) {
      const f = data.fieldId ? await ctx.data.get("org.attachmentTypeField", String(data.fieldId)) : null;
      if (!f) return { fieldId: "@SYS:Required" };
      data.typeId = f.typeId;
      const v = normalizeValue(String(f.kind ?? "text"), String(data.value ?? ""));
      if (v instanceof UserError) return v.fields;
      data.value = v || null;
    },
    async afterSave(ctx, data) {
      await refreshMetaText(ctx.data, String(data.documentId));
    },
    async afterDelete(ctx, data) {
      await refreshMetaText(ctx.data, String(data.documentId));
    },
  },
};
