/** Metadata dokumentu: kontrola hodnoty podle druhu údaje a text pro hledání (sloupec Metadata). */
import { parseSmartDate } from "@/core/filter";
import { UserError, type DataApi, type RecordData } from "@/core/module";

/** „Název: hodnota · …“ z metadat dokumentu (sloupec Metadata — filtr *text* hledá ve všech údajích). */
export async function refreshMetaText(data: DataApi, documentId: string) {
  const values = (await data.find("dms.documentValue", { documentId })).filter((v) => String(v.value ?? "").trim());
  const fields = values.length ? new Map((await data.find("org.attachmentTypeField", { id: { in: values.map((v) => String(v.fieldId)) } })).map((f) => [String(f.id), f])) : new Map<string, RecordData>();
  const text = values
    .map((v) => ({ f: fields.get(String(v.fieldId)), v }))
    .sort((a, b) => Number(a.f?.sortOrder ?? 0) - Number(b.f?.sortOrder ?? 0))
    .map(({ f, v }) => `${f?.name ?? ""}: ${v.value}`)
    .join(" · ")
    .slice(0, 2000);
  const doc = await data.get("dms.document", documentId);
  if (!doc) return;
  // údaje dokladu (protistrana, číslo, částka…) patří do hledání taky
  const all = [text, doc.sourceInfo ? String(doc.sourceInfo) : ""].filter(Boolean).join(" · ").slice(0, 2000);
  if ((doc.metaText ?? "") !== all) await data.update("dms.document", documentId, { metaText: all || null });
}

/** Hodnota podle druhu údaje: číslo s tečkou, datum d.m.rrrr, ano / ne. */
export function normalizeValue(kind: string, raw: string): string | UserError {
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

