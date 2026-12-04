/**
 * Najít osobu v adresáři podle údajů z formuláře (přihláška, členství): jméno + datum narození, jinak jméno + e-mail
 * (i v kontaktech — dítě mívá e-mail rodiče jen jako kontakt). Shoda platí jen jednoznačná a bez rozporu v datu narození;
 * jinak null (raději nový záznam než cizí člověk). Doplnění chybějících údajů je na volajícím (`fillPerson`).
 */
import type { DataApi, RecordData } from "@/core/module";
import { fold } from "@/lib/menu-search";

export interface PersonQuery {
  name: string;
  birthDate?: string | null;
  email?: string | null;
}

const sameName = (a: unknown, b: string) => fold(String(a ?? "")).replace(/\s+/g, " ").trim() === fold(b).replace(/\s+/g, " ").trim();
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : "");
const fits = (r: RecordData, q: PersonQuery) => !q.birthDate || !day(r.birthDate) || day(r.birthDate) === day(q.birthDate);

export async function findPerson(data: DataApi, q: PersonQuery): Promise<RecordData | null> {
  const name = q.name.trim();
  if (!name) return null;
  const one = (rows: RecordData[]) => (rows.length === 1 ? rows[0] : null);
  if (q.birthDate) {
    const hit = one((await data.find("gab.subject", { birthDate: day(q.birthDate) }, { take: 200 })).filter((r) => sameName(r.name, name)));
    if (hit) return hit;
  }
  const email = String(q.email ?? "").trim().toLowerCase();
  if (email) {
    const direct = await data.find("gab.subject", { email }, { take: 50 });
    const viaContact = await data.find("gab.contact", { kind: "email", value: email }, { take: 200 });
    const ids = [...new Set([...direct.map((r) => String(r.id)), ...viaContact.map((c) => String(c.subjectId))])];
    const rows = ids.length ? await data.find("gab.subject", { id: { in: ids } }, { take: 250 }) : [];
    const hit = one(rows.filter((r) => sameName(r.name, name) && fits(r, q)));
    if (hit) return hit;
  }
  return null;
}

/** Doplnit nalezené osobě, co chybí: datum narození; e-mail a telefon jako kontakty (s popisem, např. „Zákonný zástupce …“). */
export async function fillPerson(data: DataApi, person: RecordData, add: { birthDate?: string | null; email?: string | null; phone?: string | null; description?: string | null }) {
  if (add.birthDate && !person.birthDate) await data.update("gab.subject", String(person.id), { birthDate: add.birthDate });
  const have = await data.find("gab.contact", { subjectId: person.id }, { take: 500 });
  const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-9);
  const email = String(add.email ?? "").trim().toLowerCase();
  if (email && String(person.email ?? "").toLowerCase() !== email && !have.some((c) => String(c.value).toLowerCase() === email))
    await data.create("gab.contact", { subjectId: person.id, kind: "email", value: email, description: add.description ?? null });
  if (add.phone && digits(add.phone).length === 9 && !have.some((c) => digits(c.value) === digits(add.phone)))
    await data.create("gab.contact", { subjectId: person.id, kind: /^[67]/.test(digits(add.phone)) ? "mobile" : "phone", value: add.phone, description: add.description ?? null });
}
