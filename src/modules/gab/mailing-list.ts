/**
 * Distribuční seznamy (modul Adresář): pojmenovaný seznam e-mailových adres (newsletter, vedoucí, rodiče…).
 * Člen je e-mail, volitelně s odkazem na záznam adresáře (prázdný e-mail se doplní z jeho kontaktů).
 * Rozesílá se z Odeslané pošty, pozvánkami z kalendáře a z portálu; odhlášení členové nic nedostanou.
 */
import { Edts, isEmail, refEdt } from "@/core/edt";
import { type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";
import { defineObject } from "@/core/object";

export const mailingList = defineObject({
  id: "gab.mailingList",
  table: "gab_mailing_list",
  label: "@GAB:MailingList",
  labelPlural: "@GAB:MailingLists",
  scope: "company",
  fields: {
    name: { edt: Edts.Name, mandatory: true },
    description: { edt: Edts.Notes },
    active: { edt: Edts.NoYes, default: true },
  },
  titleField: "name",
  list: ["name", "active"],
  form: [{ label: "@GAB:MailingList", fields: ["name", "active", "description"] }],
  unique: [["name"]],
  defaultSort: { field: "name", dir: "asc" },
  // členové patří seznamu: přidat, upravit i importovat (Excel / CSV) přímo tady, smažou se se seznamem
  lines: [{ object: "gab.mailingListMember", field: "listId", label: "@GAB:MailingListMembers", columns: ["email", "name", "subjectId", "unsubscribed"] }],
});

export const mailingListMember = defineObject({
  id: "gab.mailingListMember",
  table: "gab_mailing_list_member",
  label: "@GAB:MailingListMember",
  labelPlural: "@GAB:MailingListMembers",
  scope: "company",
  fields: {
    listId: { edt: refEdt("gab.mailingList", "@GAB:MailingList"), mandatory: true },
    email: { edt: Edts.Email, help: "@GAB:MemberEmailHelp" },
    name: { edt: Edts.Name },
    subjectId: { edt: refEdt("gab.subject", "@GAB:Subject"), optionalRef: true, help: "@GAB:MemberSubjectHelp" },
    unsubscribed: { edt: Edts.NoYes, label: "@GAB:Unsubscribed", help: "@GAB:UnsubscribedHelp" },
  },
  titleField: "email",
  list: ["listId", "email", "name", "subjectId", "unsubscribed"],
  form: [{ label: "@GAB:MailingListMember", fields: ["listId", "email", "name", "subjectId", "unsubscribed"] }],
  unique: [["listId", "email"]],
  defaultSort: { field: "email", dir: "asc" },
});


/** První e-mail záznamu adresáře (pole E-mail, jinak hlavní / první e-mailový kontakt). */
async function subjectEmail(data: DataApi, subjectId: string): Promise<string> {
  const s = await data.get("gab.subject", subjectId);
  if (s?.email) return String(s.email);
  const contacts = await data.find("gab.contact", { subjectId, kind: "email" }, { take: 50 });
  const c = contacts.find((x) => x.isPrimary) ?? contacts[0];
  return c ? String(c.value) : "";
}

/** Adresy seznamu bez odhlášených (malými písmeny, bez duplicit); neaktivní seznam nemá žádné. */
export async function mailingListEmails(data: DataApi, listId: string): Promise<{ name: string; emails: string[] }> {
  const list = await data.get("gab.mailingList", listId);
  if (!list || list.active === false) return { name: String(list?.name ?? ""), emails: [] };
  const members = await data.find("gab.mailingListMember", { listId, unsubscribed: false }, { take: 100_000 });
  const emails = members.map((m) => String(m.email ?? "").trim().toLowerCase()).filter(isEmail);
  return { name: String(list.name ?? ""), emails: [...new Set(emails)] };
}

export const mailingListHandlers: Record<string, ObjectHandlers> = {
  "gab.mailingListMember": {
    async beforeSave(ctx, d: RecordData) {
      if (!d.email && d.subjectId) d.email = await subjectEmail(ctx.data, String(d.subjectId));
      if (!d.name && d.subjectId) d.name = String((await ctx.data.get("gab.subject", String(d.subjectId)))?.name ?? "") || null;
      d.email = String(d.email ?? "").trim().toLowerCase();
      if (!d.email) return { email: "@GAB:MemberNoEmail" };
    },
  },
};
