/**
 * Účastníci akce (gab.eventAttendee): kdo byl pozván, co odpověděl z pozvánky (Účast / Částečná účast / Neúčast)
 * a kdo skutečně přišel. Odpověď zapisuje veřejná stránka z odkazu v pozvánce (`src/server/event-rsvp.ts`, klíč `token`),
 * skutečnou účast doplní pořadatel (při vyúčtování akce) — Účast podle odpovědí ji předvyplní.
 */
import { randomBytes } from "node:crypto";
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { UserError, type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";
import { defineObject } from "@/core/object";
import { createPartner } from "./registry-lookup";
import { pragueDay } from "@/lib/prague";

export const EventResponse = defineEnum({
  id: "GabEventResponse",
  label: "@GAB:AttResponse",
  values: [
    { value: "none", label: "@GAB:AttNone" },
    { value: "yes", label: "@GAB:AttYes", color: "success" },
    { value: "partial", label: "@GAB:AttPartial", color: "warning" },
    { value: "no", label: "@GAB:AttNo", color: "danger" },
  ],
});

export const EventPresence = defineEnum({
  id: "GabEventPresence",
  label: "@GAB:AttAttended",
  values: [
    { value: "unknown", label: "@GAB:AttUnknown" },
    { value: "yes", label: "@GAB:AttWas", color: "success" },
    { value: "partial", label: "@GAB:AttWasPartly", color: "warning" },
    { value: "no", label: "@GAB:AttWasNot", color: "danger" },
  ],
});

export const InviteStatus = defineEnum({
  id: "GabInviteStatus",
  label: "@GAB:AttInviteStatus",
  values: [
    { value: "none", label: "@GAB:AttNotSent" },
    { value: "sent", label: "@GAB:AttSent", color: "success" },
    { value: "changed", label: "@GAB:AttChanged", color: "warning" },
  ],
});

const RsvpToken = defineEdt({ id: "GabRsvpToken", kind: "string", label: "@GAB:AttToken", maxLength: 40 });
/** podíl účastníka na výdajích akce (1 = celý, student 0,75…); jízdenky a vstupné „Všichni stejně“ ho nepoužijí */
const SettleVs = defineEdt({ id: "GabSettleVs", kind: "string", label: "@GAB:SettleVs", maxLength: 10 });
const CostWeight = defineEdt({ id: "GabCostWeight", kind: "decimal", label: "@GAB:CostWeight", precision: 5, scale: 2, align: "right", noTotal: true });

export const eventAttendee = defineObject({
  id: "gab.eventAttendee",
  table: "gab_event_attendee",
  label: "@GAB:Attendee",
  labelPlural: "@GAB:Attendees",
  scope: "company",
  fields: {
    eventId: { edt: refEdt("gab.event", "@GAB:Event"), mandatory: true },
    subjectId: { edt: refEdt("gab.subject", "@GAB:AttSubject"), help: "@GAB:AttSubjectHelp" },
    /** kdo účastníka zastupuje (rodič dítěte): dostává jeho poštu a platí za něj */
    contactId: { edt: refEdt("gab.subject", "@GAB:AttContact"), help: "@GAB:AttContactHelp" },
    name: { edt: Edts.Name },
    email: { edt: Edts.Email },
    // stav pozvánky a odpověď se do kopie akce nepřenášejí — kopie se teprve rozesílá
    inviteStatus: { edt: enumEdt(InviteStatus), mandatory: true, default: "none", help: "@GAB:AttInviteStatusHelp", noCopy: true },
    response: { edt: enumEdt(EventResponse), mandatory: true, default: "none", noCopy: true },
    arriveDate: { edt: Edts.TransDate, label: "@GAB:AttArrive", noCopy: true },
    leaveDate: { edt: Edts.TransDate, label: "@GAB:AttLeave", noCopy: true },
    responseNote: { edt: Edts.Description, label: "@GAB:AttResponseNote", gridNote: true, noCopy: true },
    respondedAt: { edt: Edts.DateTime, label: "@GAB:AttRespondedAt", readOnly: true },
    attended: { edt: enumEdt(EventPresence), mandatory: true, default: "unknown", noCopy: true, help: "@GAB:AttAttendedHelp" },
    note: { edt: Edts.Description, gridNote: true },
    costWeight: { edt: CostWeight, mandatory: true, default: "1.00", help: "@GAB:CostWeightHelp" },
    invitedAt: { edt: Edts.DateTime, label: "@GAB:EventInvitedAt", readOnly: true },
    // klíč odkazu v pozvánce (odpověď bez přihlášení)
    token: { edt: RsvpToken, readOnly: true },
    /** odkaz na pozvánku k ruční rozeslání (účastník bez e-mailu — poslat zprávou) */
    rsvpLink: {
      edt: defineEdt({ id: "GabRsvpLink", kind: "string", label: "@GAB:AttLink", maxLength: 80 }),
      readOnly: true,
      help: "@GAB:AttLinkHelp",
      share: { subject: "@GAB:AttLinkSubject", body: "@GAB:AttLinkBody", chat: true },
    },
    // vyúčtování akce (Rozúčtovat): zaplatil, podíl na výdajích, rozdíl (+ dostane, − doplatí); pohledávka na podíl
    expPaid: { edt: Edts.Amount, label: "@GAB:ExpPaid", readOnly: true },
    expShare: { edt: Edts.Amount, label: "@GAB:ExpShare", readOnly: true },
    expBalance: { edt: Edts.Amount, label: "@GAB:ExpBalance", readOnly: true, help: "@GAB:ExpBalanceHelp" },
    claimInvoiceId: { edt: refEdt("ar.invoice", "@GAB:ClaimInvoice"), readOnly: true, optionalRef: true, module: "ar" },
    /** variabilní symbol doplatku / výplaty (vyúčtování deníkem): páruje platbu z výpisu */
    settleVs: { edt: SettleVs, readOnly: true },
  },
  titleField: "name",
  list: ["eventId", "name", "contactId", "email", "inviteStatus", "response", "arriveDate", "leaveDate", "attended", "responseNote", "note"],
  form: [
    { label: "@GAB:Attendee", fields: ["eventId", "subjectId", "name", "email", "contactId", "inviteStatus", "invitedAt", "rsvpLink"] },
    { label: "@GAB:AttResponse", fields: ["response", "arriveDate", "leaveDate", "responseNote", "respondedAt"] },
    { label: "@GAB:AttAttended", fields: ["attended", "note"] },
    { label: "@GAB:EventExpenses", fields: ["costWeight", "expPaid", "expShare", "expBalance", "settleVs", "claimInvoiceId"] },
  ],
  indexes: [["eventId", "email"], ["token"]],
  // vybraným poslat pozvánku znovu (aktualizaci) při dalším Poslat pozvánky
  actions: [
    { id: "resend", label: "@GAB:AttResend", icon: "send", bulk: true },
    // osobní stránka účastníka (pozvánka, výdaje, vyúčtování) — odkaz ke zkopírování je i v detailu
    { id: "openLink", label: "@GAB:AttOpenLink", icon: "open" },
    // vyúčtování jen vybraným (celé akci najednou se posílá z pozvánky)
    { id: "sendSettlement", label: "@GAB:SendSettlement", icon: "mail", outside: true, bulk: true },
    // vyúčtování: skutečnou účast vybraným najednou (příjezd a odjezd se doplní z akce)
    { id: "markAttended", label: "@GAB:AttMarkYes", icon: "check", bulk: true },
    { id: "markAbsent", label: "@GAB:AttMarkNo", bulk: true },
  ],
  // pořadí zadávání (šipkou dolů se přidává další řádek) — abeceda podle křestního jména nedává smysl
  defaultSort: { field: "createdAt", dir: "asc" },
});

export const newRsvpToken = () => randomBytes(18).toString("base64url");

/**
 * Pozvaní akce → účastníci: chybějící adresy se založí (subjekt podle e-mailu ze seznamu nebo z adresáře),
 * vrátí adresa → klíč odkazu jen pro ty, komu se má poslat (nový, neodesláno, změna k odeslání).
 * Dotazy hromadně, bez čtení za adresáta.
 */
export async function inviteAttendees(data: DataApi, eventId: string, people: { email: string; name?: string | null; subjectId?: string | null }[]): Promise<Map<string, string>> {
  const have = await data.find("gab.eventAttendee", { eventId }, { take: 5000 });
  // jedna adresa patří zmocněnci i těm, které zastupuje (dědí jeho e-mail): klíč v pozvánce
  // musí dostat on sám, jinak mu přijde zpráva jen „za syna“ a chybí v ní jeho vlastní účast
  const byEmail = new Map<string, RecordData>();
  for (const a of have) {
    if (!a.email) continue;
    const key = String(a.email).toLowerCase();
    const cur = byEmail.get(key);
    if (!cur || (cur.contactId && !a.contactId)) byEmail.set(key, a);
  }
  const missing = people.filter((p) => !byEmail.has(p.email));
  // adresát bez subjektu: subjekt s tímto e-mailem (subjekt nebo jeho kontakt), jen jednoznačně
  const look = missing.filter((p) => !p.subjectId).map((p) => p.email);
  const subj = new Map<string, Set<string>>();
  const names = new Map<string, string>();
  if (look.length) {
    const add = (email: string, id: string) => subj.set(email, (subj.get(email) ?? new Set()).add(id));
    for (const s of await data.find("gab.subject", { email: { in: look } }, { take: 5000 })) add(String(s.email).toLowerCase(), String(s.id));
    for (const c of await data.find("gab.contact", { kind: "email", value: { in: look } }, { take: 5000 })) add(String(c.value).toLowerCase(), String(c.subjectId));
    const ids = [...new Set([...subj.values()].flatMap((x) => [...x]))];
    if (ids.length) for (const s of await data.find("gab.subject", { id: { in: ids } }, { take: ids.length })) names.set(String(s.id), String(s.name ?? ""));
  }
  const out = new Map<string, string>();
  for (const p of people) {
    const a = byEmail.get(p.email);
    if (a) {
      // Odesláno bez času odeslání nic neodeslalo (stav z importu nebo zadaný ručně) → poslat
      if (a.inviteStatus === "sent" && a.invitedAt) continue;
      const token = String(a.token ?? "") || newRsvpToken();
      if (token !== a.token) await data.update("gab.eventAttendee", String(a.id), { token });
      out.set(p.email, token);
      continue;
    }
    const found = subj.get(p.email);
    const subjectId = p.subjectId ?? (found?.size === 1 ? [...found][0] : null);
    const token = newRsvpToken();
    await data.create("gab.eventAttendee", { eventId, email: p.email, subjectId, name: p.name || (subjectId ? names.get(subjectId) : null) || p.email, token } as RecordData);
    out.set(p.email, token);
  }
  return out;
}

/**
 * Karta partnera subjektu (odběratel / dodavatel); chybějící založí s účtovacím profilem ZAM, pokud ho firma má.
 * Jedno místo pro akci Dodavatelé a odběratelé i pro vyúčtování akce (fakturovat lze jen na kartu).
 */
export async function ensurePartner(data: DataApi, subjectId: string, objectId: "ap.vendor" | "ar.customer"): Promise<{ partner: RecordData; created: boolean }> {
  const [found] = await data.find(objectId, { subjectId }, { take: 1 });
  if (found) return { partner: found, created: false };
  const partner = await createPartner(data, subjectId, objectId);
  const [prof] = await data.find(objectId === "ap.vendor" ? "ap.postingProfile" : "ar.postingProfile", { code: "ZAM" }, { take: 1 });
  if (prof) await data.update(objectId, String(partner.id), { postingProfileId: prof.id });
  return { partner, created: true };
}

/**
 * Účastníkům akce založí kartu dodavatele i odběratele (proplácení výdajů a vyúčtování akce) s účtovacím profilem
 * ZAM, pokud ho firma má, a dodavateli přístup do Portálu (Kontakt portálu s e-mailem). Účastník bez subjektu
 * dostane subjekt podle e-mailu (jednoznačně), jinak nový. Zastupuje-li účastníka kontaktní osoba (rodič), dostane
 * kartu odběratele i ona — faktura za podíl jde na ni. Co už existuje, se nemění. Vrací počty založených.
 */
export async function attendeePartners(data: DataApi, eventId: string, modules?: ReadonlySet<string>): Promise<{ vendors: number; customers: number; portal: number; skipped: string[] }> {
  const out = { vendors: 0, customers: 0, portal: 0, skipped: [] as string[] };
  const on = (m: string) => !modules || modules.has(m);
  const attendees = await data.find("gab.eventAttendee", { eventId }, { take: 5000 });
  for (const a of attendees) {
    const email = String(a.email ?? "").trim().toLowerCase();
    // starší účastníci bez vazby (vznikli před samočinným napojením) — stejná pravidla jako při uložení
    const subjectId = a.subjectId ? String(a.subjectId) : await linkSubject(data, a);
    if (!subjectId) {
      out.skipped.push(String(a.id));
      continue;
    }
    if (!a.subjectId) await data.update("gab.eventAttendee", String(a.id), { subjectId });
    let vendorId: string | null = null;
    for (const obj of ["ap.vendor", "ar.customer"] as const) {
      if (!on(obj.split(".")[0])) continue;
      const { partner, created } = await ensurePartner(data, subjectId, obj);
      if (created) {
        if (obj === "ap.vendor") out.vendors++;
        else out.customers++;
      }
      if (obj === "ap.vendor") vendorId = String(partner.id);
    }
    if (vendorId && email && on("int") && !(await data.find("int.portalContact", { email }, { take: 1 })).length) {
      await data.create("int.portalContact", { email, name: a.name ?? null, vendorId });
      out.portal++;
    }
  }
  // zástupci (kontaktní osoba účastníka): saldo zastoupených nese plátce, takže potřebuje obě karty —
  // odběratele, když rodina doplácí (faktura, pohledávka), dodavatele, když se jí vrací
  for (const contactId of new Set(attendees.map((a) => String(a.contactId ?? "")).filter(Boolean))) {
    for (const obj of ["ap.vendor", "ar.customer"] as const) {
      if (!on(obj.split(".")[0])) continue;
      const { created } = await ensurePartner(data, contactId, obj);
      if (created) {
        if (obj === "ap.vendor") out.vendors++;
        else out.customers++;
      }
    }
  }
  return out;
}

/**
 * Po odeslání: komu pozvánka odešla, má stav Odesláno a čas pozvání. Odesláno dostanou i ti,
 * za které odpovídá kontaktní osoba na té adrese — pozvánka na ně byla v její zprávě
 * (`byContact` = klíče účastníků zastoupených úspěšně odeslanými adresami). `skip` = účastníci se stejnou
 * adresou, kterým se e-mail neposílá (způsob komunikace).
 */
export async function markInvited(data: DataApi, eventId: string, emails: string[], byContact: string[] = [], skip?: ReadonlySet<string>) {
  if (!emails.length && !byContact.length) return;
  const now = new Date().toISOString();
  const rows = [
    ...(emails.length ? await data.find("gab.eventAttendee", { eventId, email: { in: emails } }, { take: 5000 }) : []).filter((a) => !skip?.has(String(a.id))),
    ...(byContact.length ? await data.find("gab.eventAttendee", { eventId, token: { in: byContact } }, { take: 5000 }) : []),
  ];
  for (const a of new Map(rows.map((a) => [String(a.id), a])).values())
    await data.update("gab.eventAttendee", String(a.id), { inviteStatus: "sent", invitedAt: now });
}

/** Skutečná účast podle odpovědí: jen u účastníků, kterým ji ještě nikdo nezadal. Vrátí počet doplněných. */
export async function presenceFromResponses(data: DataApi, eventId: string): Promise<number> {
  let n = 0;
  for (const a of await data.find("gab.eventAttendee", { eventId, attended: "unknown" }, { take: 5000 })) {
    if (a.response === "none") continue;
    await data.update("gab.eventAttendee", String(a.id), { attended: a.response });
    n++;
  }
  return n;
}

/**
 * Kdo účastníka zastupuje: kontaktní osoba, jinak on sám. Jeden zdroj pravdy pro poštu i fakturaci,
 * ať pozvánka, vyúčtování a pohledávka nemůžou skončit u někoho jiného.
 *
 * Vrací subjekt adresáře (podle něj se hledá odběratel) a e-mail, na který se píše. E-mail kontaktní
 * osoby se bere z adresáře — účastník má svůj vlastní, ale ten je při zastupování k ničemu
 * (dítě e-mail nemá, nebo ho nečte).
 */
export interface Representative {
  /** subjekt adresáře, který platí a kterému se fakturuje */
  subjectId: string | null;
  email: string;
  name: string;
  /** zastupuje ho někdo jiný (rodič) — e-mail nese podíly víc účastníků */
  byContact: boolean;
}

/** Zástupci účastníků jedním dotazem na adresář (ne dotaz za účastníka). */
export async function representativesOf(data: DataApi, attendees: RecordData[]): Promise<Map<string, Representative>> {
  const ids = [...new Set(attendees.map((a) => String(a.contactId ?? "")).filter(Boolean))];
  const contacts = new Map((ids.length ? await data.find("gab.subject", { id: { in: ids } }, { take: ids.length }) : []).map((c) => [String(c.id), c]));
  const out = new Map<string, Representative>();
  for (const a of attendees) {
    const c = a.contactId ? contacts.get(String(a.contactId)) : undefined;
    out.set(
      String(a.id),
      c
        ? { subjectId: String(c.id), email: String(c.email ?? "").trim().toLowerCase(), name: String(c.name ?? ""), byContact: true }
        : { subjectId: a.subjectId ? String(a.subjectId) : null, email: String(a.email ?? "").trim().toLowerCase(), name: String(a.name ?? a.email ?? ""), byContact: false },
    );
  }
  return out;
}

/**
 * Vazba účastníka na adresář: účastníka jde zadat volným jménem, subjekt se k němu najde
 * nebo založí sám při uložení (účastník pak funguje jako partner — faktury, vyúčtování).
 *
 * Hledá nejdřív podle e-mailu (spolehlivý klíč), pak podle přesného jména. Víc shod =
 * nehádat a nechat nenapojené (jako u párování plateb): vazba na cizího člověka je horší
 * než chybějící a třetí stejný subjekt taky. Nenajde-li nic, subjekt založí.
 *
 * V náhledu před uložením nezakládá — transakce se vrací a odkaz by vedl na nic.
 */
/** E-mail subjektu: pole E-mail, jinak první kontakt druhu e-mail. */
export async function subjectEmail(data: DataApi, subjectId: string): Promise<string | null> {
  const s = await data.get("gab.subject", subjectId);
  if (s?.email) return String(s.email).toLowerCase();
  const [c] = await data.find("gab.contact", { subjectId, kind: "email" }, { take: 1, orderBy: { createdAt: "asc" } });
  return c?.value ? String(c.value).toLowerCase() : null;
}

/** porovnání jmen bez ohledu na diakritiku, velikost písmen a mezery („Tomas Kral“ = „Tomáš Král“) */
const foldName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

async function linkSubject(data: DataApi, d: RecordData, preview = false): Promise<string | null> {
  const email = String(d.email ?? "").trim().toLowerCase();
  const name = String(d.name ?? "").trim();
  for (const where of [...(email ? [{ email }] : []), ...(name && name !== email ? [{ name }] : [])]) {
    const hits = await data.find("gab.subject", where, { take: 2 });
    // adresa zmocněnce: subjekt kontaktní osoby je někdo jiný než účastník
    if (hits.length === 1 && String(hits[0].id) !== String(d.contactId ?? "")) return String(hits[0].id);
    if (hits.length === 1) continue;
    if (hits.length > 1) return null;
  }
  if (preview || (!name && !email)) return null;
  // jméno bez diakritiky („Tomas Kral“) nesmí založit druhý subjekt vedle „Tomáš Král“:
  // kandidáti podle začátku jména (ASCII část, Prisma neumí porovnat bez diakritiky) a shoda
  // se bere jen jednoznačná — hádat se nesmí
  if (name) {
    const stem = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/^[A-Za-z]{3,}/)?.[0];
    if (stem) {
      const near = (await data.find("gab.subject", { name: { startsWith: stem, mode: "insensitive" } }, { take: 50 })).filter((x) => foldName(String(x.name ?? "")) === foldName(name));
      if (near.length === 1 && String(near[0].id) !== String(d.contactId ?? "")) return String(near[0].id);
      if (near.length > 0) return null;
    }
  }
  return String((await data.create("gab.subject", { name: (name || email).slice(0, 120), type: "person", ...(email ? { email } : {}) })).id);
}

export const attendeeHandlers: Record<string, ObjectHandlers> = {
  "gab.eventAttendee": {
    async beforeSave(ctx, d, isNew) {
      if (d.email) d.email = String(d.email).trim().toLowerCase();
      if (!d.subjectId) d.subjectId = await linkSubject(ctx.data, d, ctx.preview);
      // jméno, e-mail a kontaktní osobu vzít ze subjektu (u dítěte je to pořád tentýž rodič,
      // nemá smysl ho vyplňovat u každé akce znovu); ručně zadaná hodnota má přednost.
      // Jen při založení a při změně subjektu — jinak by se smazaný e-mail hned vrátil
      // a nešel by vymazat (dítě bez vlastní adresy chodí pozvánka přes kontaktní osobu).
      const before = !isNew && d.id ? await ctx.data.get("gab.eventAttendee", String(d.id)) : null;
      const fromSubject = isNew || (!!d.subjectId && String(d.subjectId) !== String(before?.subjectId ?? ""));
      if (d.subjectId && fromSubject && (!d.name || !d.email || !d.contactId)) {
        const s = await ctx.data.get("gab.subject", String(d.subjectId));
        if (!d.name) d.name = s?.name ?? null;
        if (!d.email && s?.email) d.email = String(s.email).toLowerCase();
        if (!d.contactId && s?.contactId && String(s.contactId) !== String(d.subjectId)) d.contactId = s.contactId;
      }
      // kontaktní osoba = adresa, kam pozvánka půjde: její e-mail se doplní při výběru a jde
      // přepsat i smazat (doplňuje se jen při změně kontaktní osoby, jinak by se smazaný vrátil)
      if (d.contactId && (isNew || String(d.contactId) !== String(before?.contactId ?? ""))) {
        // adresa předchozího zmocněnce patřila jemu: nahradí se adresou nového
        const wasContacts = before?.contactId && before?.email ? String(before.email) === (await subjectEmail(ctx.data, String(before.contactId))) : false;
        if (!d.email || wasContacts) {
          const mail = await subjectEmail(ctx.data, String(d.contactId));
          if (mail) d.email = mail;
        }
      }
      if (!d.name) d.name = d.email ?? (before?.name as string) ?? null;
      if (!d.token) d.token = newRsvpToken();
      d.rsvpLink = rsvpPath(ctx.tenantId, String(d.token));
      // účast Byl / Byl částečně: prázdný příjezd a odjezd = začátek a konec akce (částečnou pak stačí upravit)
      if ((d.attended === "yes" || d.attended === "partial") && (!d.arriveDate || !d.leaveDate) && d.eventId) {
        const ev = await ctx.data.get("gab.event", String(d.eventId));
        if (ev?.start) {
          if (!d.arriveDate) d.arriveDate = pragueDay(new Date(String(ev.start)));
          if (!d.leaveDate) d.leaveDate = pragueDay(new Date(String(ev.end || ev.start)));
        }
      }
      if (d.arriveDate && d.leaveDate && String(d.leaveDate).slice(0, 10) < String(d.arriveDate).slice(0, 10)) return { leaveDate: "@GAB:AttLeaveBeforeArrive" };
    },
    actions: {
      /** Poslat znovu: při dalším Poslat pozvánky dostane aktualizaci. */
      async resend(ctx, a) {
        if (a.inviteStatus === "sent") await ctx.data.update("gab.eventAttendee", String(a.id), { inviteStatus: "changed" });
      },
      /** Otevřít osobní stránku účastníka (bez přihlášení, klíč v odkazu). */
      async openLink(ctx, a) {
        if (!a.token) throw new UserError("@GAB:AttNoLink");
        return { href: rsvpPath(ctx.tenantId, String(a.token)) };
      },
      async markAttended(ctx, a) {
        if (a.attended !== "yes") await ctx.data.update("gab.eventAttendee", String(a.id), { attended: "yes" });
      },
      async markAbsent(ctx, a) {
        if (a.attended !== "no") await ctx.data.update("gab.eventAttendee", String(a.id), { attended: "no" });
      },
    },
  },
};

/** Veřejná stránka odpovědi na pozvánku (bez přihlášení, klíč účastníka). */
export const rsvpPath = (tenantId: string, token: string) => `/rsvp/${tenantId}/${token}`;
