/**
 * Sloučit subjekty adresáře (obecné `mergeable`, tlačítko Sloučit v seznamu): ponechaný záznam doplní prázdné údaje
 * z ostatních, adresy a kontakty, které už má (stejná ulice a PSČ, stejný e-mail / telefon), se nepřenesou — smažou se
 * dřív, než jádro přepojí zbytek. Dodavatel / odběratel na obou subjektech = střet, sloučení se odmítne (`MergeConflict`).
 */
import type { DataApi, ObjectHandlers, RecordData } from "@/core/module";
import { fold } from "@/lib/menu-search";

const FILL = ["regNo", "vatId", "email", "phone", "birthDate", "country", "commChannelId"];

const addressKey = (a: RecordData) => `${a.kind}|${fold(String(a.street || a.city || "")).replace(/[^a-z0-9]/g, "")}|${String(a.zipCode ?? "").replace(/\D/g, "")}`;
const contactKey = (c: RecordData) => {
  const v = String(c.value ?? "").trim();
  return c.kind === "phone" || c.kind === "mobile" || c.kind === "fax" ? `tel|${v.replace(/\D/g, "").slice(-9)}` : `${c.kind}|${v.toLowerCase()}`;
};

/** Smaže z ostatních záznamy, které ponechaný (nebo dřívější z ostatních) už má; chybějící účel doplní. */
async function dropDuplicates(data: DataApi, objectId: string, targetId: string, otherIds: string[], key: (r: RecordData) => string, fill: string[]) {
  const all = await data.find(objectId, { subjectId: { in: [targetId, ...otherIds] } }, { take: 5000 });
  const order = (r: RecordData) => (String(r.subjectId) === targetId ? 0 : 1 + otherIds.indexOf(String(r.subjectId)));
  const kept = new Map<string, RecordData>();
  for (const r of all.sort((a, b) => order(a) - order(b))) {
    const k = key(r);
    const have = kept.get(k);
    if (!have) {
      kept.set(k, r);
      continue;
    }
    const patch = Object.fromEntries(fill.filter((f) => !have[f] && r[f]).map((f) => [f, r[f]]));
    if (Object.keys(patch).length) Object.assign(have, await data.update(objectId, String(have.id), patch));
    await data.remove(objectId, String(r.id));
  }
}

export const subjectMergeHandlers: Record<string, ObjectHandlers> = {
  "gab.subject": {
    async merge(ctx, target, others) {
      const ids = others.map((o) => String(o.id));
      await dropDuplicates(ctx.data, "gab.address", String(target.id), ids, addressKey, ["street", "zipCode"]);
      await dropDuplicates(ctx.data, "gab.contact", String(target.id), ids, contactKey, ["contactPurposeId", "description"]);
      // jiný e-mail slučovaného subjektu nezmizí: zůstane jako e-mailový kontakt ponechaného
      const have = new Set([target.email, ...(await ctx.data.find("gab.contact", { subjectId: { in: [String(target.id), ...ids] }, kind: "email" }, { take: 500 })).map((c) => c.value)].map((v) => String(v ?? "").trim().toLowerCase()));
      for (const o of others) {
        const e = String(o.email ?? "").trim();
        if (!e || !target.email || have.has(e.toLowerCase())) continue;
        await ctx.data.create("gab.contact", { subjectId: target.id, kind: "email", value: e });
        have.add(e.toLowerCase());
      }
      const patch: RecordData = {};
      for (const f of FILL) if (!target[f]) patch[f] = others.map((o) => o[f]).find(Boolean) ?? target[f] ?? null;
      const notes = [...new Set([target, ...others].map((o) => String(o.notes ?? "").trim()).filter(Boolean))];
      if (notes.length > 1) patch.notes = notes.join("\n");
      return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null && v !== undefined));
    },
  },
};
