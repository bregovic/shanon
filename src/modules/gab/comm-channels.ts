/**
 * Způsob komunikace se subjektem (gab.commChannel): číselník E-mail, WhatsApp, Pošta… s příznakem Odesílat e-mailem.
 * Subjekt bez způsobu e-maily dostává; se způsobem bez příznaku mu události e-mail neposílají (pozvánka,
 * vyúčtování) — pořadatel mu odkaz pošle sám. Rozhoduje adresát zprávy, u zastoupeného tedy jeho kontaktní osoba.
 */
import { Edts } from "@/core/edt";
import type { DataApi, RecordData } from "@/core/module";
import { defineObject } from "@/core/object";

export const commChannel = defineObject({
  id: "gab.commChannel",
  table: "gab_comm_channel",
  label: "@GAB:CommChannel",
  labelPlural: "@GAB:CommChannels",
  scope: "company",
  dataKind: "setup",
  shareable: true,
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    sendEmail: { edt: Edts.NoYes, label: "@GAB:CommSendEmail", help: "@GAB:CommSendEmailHelp" },
  },
  titleField: "code",
  list: ["code", "name", "sendEmail"],
  form: [{ label: "@SYS:General", fields: ["code", "name", "sendEmail"] }],
  unique: [["code"]],
  defaultSort: { field: "code", dir: "asc" },
});

/** Výchozí způsoby (stejné zakládá stávajícím firmám migrace `zpusob_komunikace`). */
const CHANNELS = [
  { code: "EMAIL", name: "E-mail", sendEmail: true },
  { code: "WHATSAPP", name: "WhatsApp", sendEmail: false },
  { code: "SMS", name: "SMS", sendEmail: false },
  { code: "POSTA", name: "Pošta", sendEmail: false },
  { code: "OSOBNE", name: "Osobně", sendEmail: false },
];

/** Nastavení modulu: jen firma s prázdným číselníkem (smazané způsoby se nevrací). */
export async function commChannelSetup(data: DataApi) {
  if ((await data.find("gab.commChannel", {}, { take: 1 })).length) return;
  for (const c of CHANNELS) await data.create("gab.commChannel", c);
}

/** Subjekty, kterým se e-mail neposílá (jejich způsob komunikace nemá Odesílat e-mailem): id → subjekt. */
export async function noMailSubjects(data: DataApi, subjectIds: Iterable<unknown>): Promise<Map<string, RecordData>> {
  const ids = [...new Set([...subjectIds].map((x) => String(x ?? "")).filter(Boolean))];
  if (!ids.length) return new Map();
  const off = (await data.find("gab.commChannel", { sendEmail: false }, { take: 500 })).map((c) => String(c.id));
  if (!off.length) return new Map();
  return new Map((await data.find("gab.subject", { id: { in: ids }, commChannelId: { in: off } }, { take: ids.length })).map((s) => [String(s.id), s]));
}

/** Účastníci akce, které pozvánka e-mailem mine. */
export interface NoMailAttendees {
  /** id účastníků, na jejichž vlastní adresu se neposílá */
  ids: Set<string>;
  /** kontaktní osoby, kterým se neposílá */
  contacts: Set<string>;
  /** jména těch, kdo pozvánku nedostanou vůbec a ještě ji nemají (odkaz jim pošle pořadatel) */
  names: string[];
}

export async function noMailAttendees(data: DataApi, attendees: RecordData[]): Promise<NoMailAttendees> {
  const off = await noMailSubjects(data, attendees.flatMap((a) => [a.subjectId, a.contactId]));
  const out: NoMailAttendees = { ids: new Set(), contacts: new Set(), names: [] };
  if (!off.size) return out;
  for (const a of attendees) {
    const contact = a.contactId ? off.get(String(a.contactId)) : undefined;
    if (contact) out.contacts.add(String(contact.id));
    const email = String(a.email ?? "").trim().toLowerCase();
    // adresa kontaktní osoby patří jí; vlastní adresa účastníka se řídí jeho způsobem
    const viaContact = !!contact && (!email || email === String(contact.email ?? "").trim().toLowerCase());
    if (!viaContact && !off.has(String(a.subjectId ?? ""))) continue;
    out.ids.add(String(a.id));
    // zastoupenému přijde pozvánka přes kontaktní osobu, která e-maily dostává
    if (a.inviteStatus !== "sent" && (!a.contactId || contact)) out.names.push(String(a.name || a.email || ""));
  }
  return out;
}

/** Jména do hlášky: nejvýš deset, pak „…“. */
export const nameList = (names: string[]) => names.slice(0, 10).join(", ") + (names.length > 10 ? "…" : "");
