/**
 * Obsluha DMS: složky (cesta a úroveň ze stromu, limit úrovní), dokumenty (výchozí typ ze složky, řádky metadat
 * podle typu, typ propsaný k příloze dokladu) a hodnoty metadat (kontrola podle druhu údaje, text pro hledání).
 */
import { UserError, type DataApi, type ObjectHandlers } from "@/core/module";
import { normalizeValue, refreshMetaText } from "./meta";
import { fillFromSource } from "./sync";

async function maxLevel(data: DataApi): Promise<number> {
  const levels = await data.find("dms.folderLevel", {});
  return levels.reduce((m, l) => Math.max(m, Number(l.position) || 0), 0);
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

/** dokumenty, které se právě mažou: jejich řádky metadat se mažou s nimi, text pro hledání se nepřepočítává */
const deleting = new Set<string>();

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
    actions: {
      async refreshSource(ctx, record) {
        await fillFromSource(ctx.data, [record]);
      },
    },
    async beforeDelete(ctx, data) {
      // příloha dokladu se maže u dokladu (dokument pak zmizí sám)
      if (data.linked && data.sourceFileId && ctx.data.files && (await ctx.data.files({ ids: [String(data.sourceFileId)] })).length) return "@DMS:DeleteInSource";
      deleting.add(String(data.id));
    },
    afterDelete(ctx, data) {
      deleting.delete(String(data.id));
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
      // hodnota z dokladu ve stejném tvaru (ručně změněnou pak obnova pozná)
      if (data.autoValue) {
        const a = normalizeValue(String(f.kind ?? "text"), String(data.autoValue));
        data.autoValue = a instanceof UserError ? null : a || null;
      }
    },
    async afterSave(ctx, data) {
      await refreshMetaText(ctx.data, String(data.documentId));
    },
    async afterDelete(ctx, data) {
      if (!deleting.has(String(data.documentId))) await refreshMetaText(ctx.data, String(data.documentId));
    },
  },
};
