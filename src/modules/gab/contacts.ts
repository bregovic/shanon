/**
 * Kontakty subjektu (jako elektronické adresy v AX): druh (e-mail, telefon, mobil, web, fax, jiné), účel a příznak
 * Hlavní. Hlavní e-mail / telefon se propisuje do subjektu (`gab.subject.email` / `phone` – z něj berou adresu doklady,
 * pošta a portály) a naopak: e-mail nebo telefon zadaný na subjektu (ručně, importem, z portálu) založí kontakt.
 */
import { UserError, type DataApi, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";

/** Skupina druhu pro pole subjektu: e-mail → email, telefon / mobil → phone. */
const groupOf = (kind: unknown): "email" | "phone" | null => (kind === "email" ? "email" : kind === "phone" || kind === "mobile" ? "phone" : null);
const kindsOf = (g: "email" | "phone") => (g === "email" ? ["email"] : ["phone", "mobile"]);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalize(kind: unknown, v: unknown): string {
  const s = String(v ?? "").trim();
  if (kind === "email") return s.toLowerCase();
  if (kind === "phone" || kind === "mobile" || kind === "fax") return s.replace(/\s+/g, " ");
  return s;
}

/** Hodnota pole subjektu z hlavního kontaktu skupiny (jinak prvního), nebo null. */
async function syncSubject(data: DataApi, subjectId: string, g: "email" | "phone") {
  const list = await data.find("gab.contact", { subjectId, kind: { in: kindsOf(g) } }, { take: 50, orderBy: { createdAt: "asc" } });
  const main = list.find((c) => c.isPrimary) ?? list[0] ?? null;
  const subj = await data.get("gab.subject", subjectId);
  if (!subj) return;
  const v = main ? String(main.value) : null;
  if ((subj[g] ?? null) !== v) await data.update("gab.subject", subjectId, { [g]: v });
}

/** Kontakt pro e-mail / telefon subjektu, když ještě není (subjekt z importu, portálu, ARES). */
export async function ensureSubjectContacts(data: DataApi, subj: RecordData) {
  for (const g of ["email", "phone"] as const) {
    const v = normalize(g, subj[g]);
    if (!v) continue;
    const list = await data.find("gab.contact", { subjectId: subj.id, kind: { in: kindsOf(g) } }, { take: 50 });
    if (list.some((c) => normalize(c.kind, c.value) === v)) continue;
    await data.create("gab.contact", { subjectId: subj.id, kind: g, value: v, purpose: "business", isPrimary: true });
  }
}

/**
 * Výchozí nastavení: subjekty s e-mailem / telefonem bez kontaktu ho dostanou (jednorázově, další běh nic
 * nenajde). Hromadně: kontakty jednou za běh, ne za subjekt.
 */
/** Výchozí účely kontaktů (kód, název, kam se e-maily doplní) a převod z dřívějšího pevného účelu. */
const PURPOSES: { code: string; name: string; legacy?: string; flags?: Partial<Record<"forInvoices" | "forOrders" | "forReminders" | "forReceipts", boolean>> }[] = [
  { code: "FIREMNI", name: "Firemní", legacy: "business" },
  { code: "SOUKROMY", name: "Soukromý", legacy: "personal" },
  { code: "FAKTURACE", name: "Fakturace", legacy: "invoice", flags: { forInvoices: true, forReceipts: true } },
  { code: "DOKLADY", name: "Doklady a upomínky", legacy: "documents", flags: { forReminders: true } },
  { code: "NABIDKY", name: "Nabídky a objednávky", flags: { forOrders: true } },
  { code: "INFO", name: "Informace" },
  { code: "JINY", name: "Jiný", legacy: "other" },
];
const LEGACY = new Map(PURPOSES.filter((p) => p.legacy).map((p) => [p.legacy!, p.code]));

/** Účel podle kódu (s převodem dřívějšího pevného účelu); null = číselník ho nemá. */
async function purposeIdOf(data: DataApi, legacy: unknown): Promise<string | null> {
  const code = LEGACY.get(String(legacy ?? "")) ?? "FIREMNI";
  return ((await data.find("gab.contactPurpose", { code }, { take: 1 }))[0]?.id as string) ?? null;
}

/**
 * E-maily subjektu pro odeslání dokladu: kontakty druhu e-mail, jejichž účel má daný příznak (Fakturace → faktury).
 * Prázdné = doklad jde na e-mail pro doklady / e-mail subjektu jako dřív.
 */
export async function purposeEmails(data: DataApi, subjectId: string, flag: "forInvoices" | "forOrders" | "forReminders" | "forReceipts"): Promise<string[]> {
  const purposes = await data.find("gab.contactPurpose", { [flag]: true }, { take: 100 });
  if (!purposes.length) return [];
  const list = await data.find("gab.contact", { subjectId, kind: "email", contactPurposeId: { in: purposes.map((p) => p.id) } }, { take: 50, orderBy: { createdAt: "asc" } });
  return [...new Set(list.map((c) => String(c.value)).filter(Boolean))];
}

type PurposeFlag = "forInvoices" | "forOrders" | "forReminders" | "forReceipts";

/**
 * Příjemci dokladu partnera (odběratel / dodavatel): typ kontaktu na partnerovi (`docPurposeId`) → účel podle druhu
 * dokladu → dřívější e-mail pro doklady → e-mail subjektu.
 */
export async function partnerEmails(data: DataApi, partner: RecordData | null, subject: RecordData | null, flag: PurposeFlag): Promise<string[]> {
  if (subject && partner?.docPurposeId) {
    const list = await data.find("gab.contact", { subjectId: subject.id, kind: "email", contactPurposeId: partner.docPurposeId }, { take: 50, orderBy: { createdAt: "asc" } });
    const emails = [...new Set(list.map((c) => String(c.value)).filter(Boolean))];
    if (emails.length) return emails;
  }
  if (subject) {
    const by = await purposeEmails(data, String(subject.id), flag);
    if (by.length) return by;
  }
  const one = String(partner?.docEmail || subject?.email || "").trim();
  return one ? [one] : [];
}

/** Výchozí nastavení: „E-mail pro doklady“ partnera → kontakt subjektu s typem Fakturace a ten typ na partnerovi. */
export async function docEmailToPurpose(data: DataApi, partnerObject: string) {
  const partners = (await data.find(partnerObject, { docPurposeId: null }, { take: 50000 })).filter((p) => p.docEmail && p.subjectId);
  if (!partners.length) return;
  const [inv] = await data.find("gab.contactPurpose", { code: "FAKTURACE" }, { take: 1 });
  if (!inv) return;
  const contacts = await data.find("gab.contact", { subjectId: { in: [...new Set(partners.map((p) => String(p.subjectId)))] }, kind: "email" }, { take: 100000 });
  const have = new Set(contacts.map((c) => `${String(c.subjectId)}|${String(c.value).toLowerCase()}|${String(c.contactPurposeId ?? "")}`));
  for (const p of partners) {
    const email = String(p.docEmail).trim();
    const key = `${String(p.subjectId)}|${email.toLowerCase()}|${String(inv.id)}`;
    if (!have.has(key)) {
      await data.create("gab.contact", { subjectId: p.subjectId, kind: "email", value: email, contactPurposeId: inv.id, description: "E-mail pro doklady" });
      have.add(key);
    }
    await data.update(partnerObject, String(p.id), { docPurposeId: inv.id });
  }
}

export async function contactSetup(data: DataApi) {
  // účely kontaktů: chybějící výchozí (podle kódu), pak kontakty bez účelu převést z dřívějšího pevného účelu
  const have = new Set((await data.find("gab.contactPurpose", {}, { take: 500 })).map((p) => String(p.code)));
  for (const p of PURPOSES) if (!have.has(p.code)) await data.create("gab.contactPurpose", { code: p.code, name: p.name, ...p.flags });
  const ids = new Map((await data.find("gab.contactPurpose", { code: { in: PURPOSES.map((p) => p.code) } }, { take: 100 })).map((p) => [String(p.code), String(p.id)]));
  for (const c of await data.find("gab.contact", { contactPurposeId: null }, { take: 100000 })) {
    const id = ids.get(LEGACY.get(String(c.purpose ?? "")) ?? "FIREMNI");
    if (id) await data.update("gab.contact", String(c.id), { contactPurposeId: id });
  }
  await subjectContactsSetup(data);
}

async function subjectContactsSetup(data: DataApi) {
  const subjects = (await data.find("gab.subject", {}, { take: 50000 })).filter((x) => x.email || x.phone);
  if (!subjects.length) return;
  const have = new Map<string, Set<string>>();
  for (const c of await data.find("gab.contact", {}, { take: 100000 })) {
    const k = String(c.subjectId);
    if (!have.has(k)) have.set(k, new Set());
    have.get(k)!.add(`${groupOf(c.kind)}|${normalize(c.kind, c.value)}`);
  }
  for (const subj of subjects)
    for (const g of ["email", "phone"] as const) {
      const v = normalize(g, subj[g]);
      if (!v || have.get(String(subj.id))?.has(`${g}|${v}`)) continue;
      if (g === "email" && !EMAIL.test(v)) continue;
      if (g === "phone" && v.replace(/\D/g, "").length < 6) continue;
      await data.create("gab.contact", { subjectId: subj.id, kind: g, value: v, purpose: "business", isPrimary: true });
    }
}

export const contactHandlers: Record<string, ObjectHandlers> = {
  "gab.contact": {
    async beforeSave(ctx, d): Promise<ValidationErrors | void> {
      // bez účelu: z dřívějšího pevného účelu (import, portál, subjekt), jinak Firemní
      if (!d.contactPurposeId) d.contactPurposeId = await purposeIdOf(ctx.data, d.purpose);
      d.value = normalize(d.kind, d.value);
      if (!d.value) return { value: "@SYS:Required" };
      if (d.kind === "email" && !EMAIL.test(String(d.value))) return { value: "@SYS:InvalidEmail" };
      if ((d.kind === "phone" || d.kind === "mobile" || d.kind === "fax") && String(d.value).replace(/\D/g, "").length < 6) return { value: "@SYS:InvalidValue" };
    },
    async afterSave(ctx, d) {
      const g = groupOf(d.kind);
      // jeden hlavní kontakt ve skupině (e-mail; telefon + mobil)
      if (d.isPrimary && g)
        for (const c of await ctx.data.find("gab.contact", { subjectId: d.subjectId, kind: { in: kindsOf(g) }, isPrimary: true }, { take: 50 }))
          if (c.id !== d.id) await ctx.data.update("gab.contact", String(c.id), { isPrimary: false });
      for (const x of ["email", "phone"] as const) await syncSubject(ctx.data, String(d.subjectId), x);
    },
    async afterDelete(ctx, d) {
      const g = groupOf(d.kind);
      if (g) await syncSubject(ctx.data, String(d.subjectId), g);
    },
  },
  "gab.subject": {
    async afterSave(ctx, d) {
      try {
        await ensureSubjectContacts(ctx.data, d);
      } catch (e) {
        if (!(e instanceof UserError)) throw e; // neplatný starší údaj kontakt nezaloží
      }
    },
  },
};
