/**
 * Žádost o přístup do aplikace Portál (registrace z přihlašovací stránky portálu s „Registrace“): člověk vyplní
 * údaje, správce žádost schválí → založí se subjekt v adresáři (+ adresa, bankovní účet pro platbu QR kódem),
 * dodavatel a karta zaměstnance / kontakt portálu, a odejde pozvánka (Schválit běží mimo transakci, pošta).
 * Zamítnout jen změní stav. Úkol ke schválení dostane odpovědná osoba portálu.
 */
import { Edts, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { UserError, type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";
import { defineObject } from "@/core/object";
import { createPartner } from "@/modules/gab/registry-lookup";
import { EmploymentKind, RateUnit } from "@/modules/hr/employment";
import { closeWorkItems } from "@/modules/wf/work";

export const RegKind = defineEnum({
  id: "IntRegKind",
  label: "@INT:RegKind",
  values: [
    { value: "employee", label: "@INT:RegKindEmployee" },
    { value: "vendor", label: "@INT:RegKindVendor" },
  ],
});

export const RegStatus = defineEnum({
  id: "IntRegStatus",
  label: "@SYS:Status",
  values: [
    { value: "new", label: "@INT:RegNew", color: "warning" },
    { value: "approved", label: "@INT:RegApproved", color: "success" },
    { value: "rejected", label: "@INT:RegRejected", color: "subtle" },
  ],
});

export const portalRegistration = defineObject({
  id: "int.portalRegistration",
  table: "int_portal_registration",
  label: "@INT:Registration",
  labelPlural: "@INT:Registrations",
  scope: "company",
  dataKind: "trans",
  fields: {
    portalId: { edt: refEdt("int.portal", "@INT:Portal"), readOnly: true },
    kind: { edt: enumEdt(RegKind), mandatory: true, default: "employee" },
    status: { edt: enumEdt(RegStatus), mandatory: true, default: "new", readOnly: true },
    name: { edt: Edts.Name, readOnly: true },
    firstName: { edt: Edts.Name, label: "@INT:RegFirstName", mandatory: true },
    lastName: { edt: Edts.Name, label: "@INT:RegLastName", mandatory: true },
    email: { edt: Edts.Email, mandatory: true },
    phone: { edt: Edts.Phone },
    regNo: { edt: Edts.RegNo },
    companyName: { edt: Edts.Name, label: "@INT:RegCompanyName" },
    street: { edt: Edts.Description, label: "@INT:RegStreet" },
    city: { edt: Edts.Description, label: "@INT:RegCity" },
    zipCode: { edt: Edts.Description, label: "@INT:RegZip" },
    bankAccount: { edt: Edts.Description, label: "@INT:RegBankAccount", help: "@INT:RegBankAccountHelp" },
    note: { edt: Edts.Notes },
    // pracovní vztah, který schválení založí (vyplní schvalovatel; prázdný druh = jen karta zaměstnance)
    employmentKind: { edt: enumEdt(EmploymentKind), module: "hr", help: "@INT:RegEmploymentHelp" },
    employmentStart: { edt: Edts.TransDate, label: "@HR:StartDate", module: "hr" },
    payRate: { edt: Edts.Price, label: "@HR:PayRate", module: "hr" },
    rateUnit: { edt: enumEdt(RateUnit), module: "hr" },
    employeeId: { edt: refEdt("hr.employee", "@HR:Employee"), optionalRef: true, module: "hr", readOnly: true },
    employmentId: { edt: refEdt("hr.employment", "@HR:Employment"), optionalRef: true, module: "hr", readOnly: true },
    contactId: { edt: refEdt("int.portalContact", "@INT:PortalContact"), optionalRef: true, readOnly: true },
    decidedBy: { edt: Edts.User, label: "@INT:RegDecidedBy", readOnly: true },
    decidedAt: { edt: Edts.DateTime, label: "@INT:RegDecidedAt", readOnly: true },
  },
  titleField: "name",
  list: ["name", "kind", "status", "email", "phone", "regNo", "companyName", "decidedAt"],
  form: [
    { label: "@INT:Registration", fields: ["kind", "status", "firstName", "lastName", "email", "phone", "portalId"] },
    { label: "@INT:RegBusiness", fields: ["regNo", "companyName", "street", "city", "zipCode", "bankAccount"] },
    { label: "@SYS:Notes", fields: ["note"] },
    { label: "@HR:Employment", fields: ["employmentKind", "employmentStart", "payRate", "rateUnit"], visibleWhen: { field: "kind", in: ["employee"] } },
    { label: "@INT:RegResult", fields: ["employeeId", "employmentId", "contactId", "decidedBy", "decidedAt"] },
  ],
  indexes: [["status"], ["email"]],
  defaultSort: { field: "createdAt", dir: "desc" },
  // úkol ke schválení v Mých úkolech vyřídí žádost
  approval: { approve: "approve", reject: "reject" },
  actions: [
    { id: "approve", label: "@INT:RegApprove", icon: "approve", outside: true, when: { field: "status", equals: "new" } },
    { id: "reject", label: "@INT:RegReject", icon: "reject", when: { field: "status", equals: "new" } },
  ],
});

const clean = (v: unknown) => String(v ?? "").trim();

/** Číslo účtu ze žádosti: tuzemské (předčíslí-číslo/kód banky) nebo IBAN; mezery pryč. null = prázdné, false = špatný tvar. */
export function regAccount(v: unknown): { accountNum: string } | { iban: string } | null | false {
  const a = clean(v).replace(/\s/g, "").toUpperCase();
  if (!a) return null;
  if (/^(\d{1,6}-)?\d{2,10}\/\d{4}$/.test(a)) return { accountNum: a };
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(a)) return { iban: a };
  return false;
}

/**
 * Schválení: subjekt (podle IČO, jinak nový), adresa a bankovní účet, dodavatel (bez IČO s profilem ZAM — proplácení),
 * karta zaměstnance s přístupem do Portálu / kontakt portálu dodavatele. Vrací, komu poslat pozvánku.
 */
export async function createFromRegistration(data: DataApi, id: string, userId: string): Promise<{ object: "hr.employee" | "int.portalContact"; id: string }> {
  const r = await data.get("int.portalRegistration", id);
  if (!r) throw new UserError("@SYS:NotFound");
  if (r.status !== "new") throw new UserError("@SYS:Locked");
  const regNo = clean(r.regNo);
  const person = [clean(r.firstName), clean(r.lastName)].filter(Boolean).join(" ");
  let subj: RecordData | undefined = regNo ? (await data.find("gab.subject", { regNo }, { take: 1 }))[0] : undefined;
  if (!subj) {
    const org = r.kind === "vendor" && clean(r.companyName);
    subj = await data.create("gab.subject", { name: (org || person).slice(0, 120), type: org ? "organization" : "person", regNo: regNo || null, email: r.email, phone: r.phone ?? null });
    if (clean(r.city)) await data.create("gab.address", { subjectId: subj.id, kind: "registered", street: clean(r.street) || null, city: clean(r.city), zipCode: clean(r.zipCode) || null });
  }
  const account = regAccount(r.bankAccount);
  if (account === false) throw new UserError("@INT:RegBadAccount");
  if (account && !(await data.find("gab.bankAccount", { subjectId: subj.id, ...account }, { take: 1 })).length)
    await data.create("gab.bankAccount", { subjectId: subj.id, ...account, isDefault: true });
  let vendor = (await data.find("ap.vendor", { subjectId: subj.id }, { take: 1 }))[0];
  if (!vendor) {
    vendor = await createPartner(data, String(subj.id), "ap.vendor");
    // bez IČO = dodavatel jen pro proplácení zaměstnanci
    const [zam] = regNo ? [] : await data.find("ap.postingProfile", { code: "ZAM" }, { take: 1 });
    if (zam) await data.update("ap.vendor", String(vendor.id), { postingProfileId: zam.id });
  }
  let out: { object: "hr.employee" | "int.portalContact"; id: string };
  if (r.kind === "vendor") {
    const [c] = await data.find("int.portalContact", { email: r.email }, { take: 1 });
    const contact = c ?? (await data.create("int.portalContact", { email: r.email, name: person.slice(0, 120), vendorId: vendor.id }));
    out = { object: "int.portalContact", id: String(contact.id) };
    await data.update("int.portalRegistration", id, { contactId: contact.id });
  } else {
    // existující karta jen při shodě e-mailu i jména (stejný e-mail může mít víc lidí, např. při zkoušení)
    const same = (x: RecordData) => clean(x.firstName).toLowerCase() === clean(r.firstName).toLowerCase() && clean(x.lastName).toLowerCase() === clean(r.lastName).toLowerCase();
    const e = (await data.find("hr.employee", { email: r.email }, { take: 20 })).find(same);
    const emp =
      e ??
      (await data.create("hr.employee", {
        firstName: r.firstName,
        lastName: r.lastName,
        email: r.email,
        phone: r.phone ?? null,
        subjectId: subj.id,
        vendorId: vendor.id,
        portalAccess: true,
      }));
    out = { object: "hr.employee", id: String(emp.id) };
    await data.update("int.portalRegistration", id, { employeeId: emp.id });
    if (r.employmentKind) {
      // pracovní vztah od data nástupu (prázdné = dnes); výchozí verzi podmínek založí obsluha, sem sazba
      const rel = await data.create("hr.employment", { employeeId: emp.id, kind: r.employmentKind, startDate: r.employmentStart || new Date().toISOString().slice(0, 10) });
      const [terms] = await data.find("hr.employmentTerms", { employmentId: String(rel.id) }, { take: 1 });
      if (terms && (r.payRate || r.rateUnit)) await data.update("hr.employmentTerms", String(terms.id), { ...(r.payRate ? { payRate: r.payRate } : {}), ...(r.rateUnit ? { rateUnit: r.rateUnit } : {}) });
      await data.update("int.portalRegistration", id, { employmentId: rel.id });
    }
  }
  await data.update("int.portalRegistration", id, { status: "approved", decidedBy: userId, decidedAt: new Date().toISOString() });
  await closeWorkItems(data, { sourceKey: `int.portalRegistration:${id}` }, "done", undefined, userId);
  return out;
}

export const registrationHandlers: Record<string, ObjectHandlers> = {
  "int.portalRegistration": {
    beforeSave(_ctx, d) {
      d.name = [d.firstName, d.lastName].map(clean).filter(Boolean).join(" ").slice(0, 120);
      const err: Record<string, string> = {};
      if (d.kind === "vendor" && !clean(d.regNo)) err.regNo = "@SYS:Required";
      if (Object.keys(err).length) return err;
    },
    actions: {
      async reject(ctx, r) {
        await ctx.data.update("int.portalRegistration", String(r.id), { status: "rejected", decidedBy: ctx.userId, decidedAt: new Date().toISOString() });
        await closeWorkItems(ctx.data, { sourceKey: `int.portalRegistration:${r.id}` }, "cancelled", undefined, ctx.userId);
      },
    },
  },
};

export const REG_CS = {
  Registration: "Žádost o přístup",
  Registrations: "Žádosti o přístup do Portálu",
  RegKind: "Kdo",
  RegKindEmployee: "Pracovník",
  RegKindVendor: "Dodavatel",
  RegNew: "Ke schválení",
  RegApproved: "Schváleno",
  RegRejected: "Zamítnuto",
  RegFirstName: "Jméno",
  RegLastName: "Příjmení",
  RegCompanyName: "Název firmy",
  RegStreet: "Ulice a číslo",
  RegCity: "Obec",
  RegZip: "PSČ",
  RegBankAccount: "Číslo účtu",
  RegBankAccountHelp: "Účet pro výplatu a proplácení (QR platba). Po schválení se uloží k subjektu v adresáři.",
  RegBusiness: "Firma, adresa a účet",
  RegResult: "Výsledek",
  RegDecidedBy: "Vyřídil",
  RegDecidedAt: "Vyřízeno",
  RegApprove: "Schválit a pozvat",
  RegReject: "Zamítnout",
  RegApproved2: "Schváleno, pozvánka odeslána na {email}.",
  RegEmploymentHelp: "Vyplňte před schválením: schválení založí i pracovní vztah se sazbou. Prázdné = jen karta zaměstnance.",
  RegBadAccount: "Číslo účtu není ve tvaru 123456789/0100 (s kódem banky) ani IBAN. Opravte ho v žádosti.",
  AppRegBadAccount: "Číslo účtu zadejte s kódem banky, např. 123456789/0100, nebo jako IBAN.",
  RegApprovedNoMail: "Schváleno a založeno, pozvánku se nepodařilo odeslat: {error}",
  RegTask: "Žádost o přístup do Portálu: {name}",
  AppRegister: "Registrace",
  AppRegisterTitle: "Žádost o přístup",
  AppRegisterHint: "Vyplňte údaje. Po schválení vám přijde e-mail s pozvánkou a nastavením hesla.",
  AppRegWorker: "Pracuji pro vás",
  AppRegVendor: "Jsem dodavatel (firma s IČO)",
  AppFirstName: "Jméno",
  AppLastName: "Příjmení",
  AppPhone: "Telefon",
  AppRegNo: "IČO",
  AppRegNoHint: "Jen pokud fakturujete jako OSVČ nebo firma.",
  AppCompanyName: "Název firmy",
  AppStreet: "Ulice a číslo",
  AppCity: "Obec",
  AppZip: "PSČ",
  AppBankAccount: "Číslo účtu",
  AppBankAccountHint: "S kódem banky, např. 123456789/0100. Sem vám budeme posílat peníze.",
  AppRegSent: "Žádost jsme přijali. Po schválení vám přijde e-mail s pozvánkou.",
  AppRegMissing: "Vyplňte jméno, příjmení a platný e-mail (dodavatel i IČO).",
  AppRegRate: "Z vaší adresy přišlo příliš mnoho žádostí. Zkuste to prosím později.",
  AppBack: "Zpět na přihlášení",
  AppHome: "Zpět",
  AppLogin: "Osobní číslo nebo e-mail",
  AppNoPasswordHint: "Bez hesla vám pošleme odkaz do e-mailu.",
  AppTileDoc: "Doklad",
  AppTileCalendar: "Kalendář",
  AppTileMyDocs: "Moje doklady",
  AppMyDocsEmpty: "Zatím jste žádný doklad neposlali.",
  AppMyDocsHint: "Posledních 50 dokladů, které jste poslali, a co se s nimi děje.",
  AppDocReceived: "Přijato, čeká na zpracování",
  AppDocReview: "Kontroluje účtárna",
  AppDocDone: "Zpracováno",
  AppDocPaid: "Proplaceno",
  AppDocRejected: "Zamítnuto",
  AppDocCancelled: "Zrušeno",
  AppDocReason: "Důvod",
  AppRefresh: "Obnovit",
  AppPayment: "Platba",
  AppPayMe: "Platil(a) jsem sám – proplatit",
  AppPayLater: "Nezaplaceno – zaplatí firma",
  AppArrival: "Příchod",
  AppDeparture: "Odchod",
  AppActivity: "Co jste dělal(a)",
  AppWhere: "Kde",
  AppReason: "Důvod",
  AppAbsenceDays: "{range}: zapsáno dní nepřítomnosti {n}",
  AppAbsenceSent: "Nepřítomnost zapsána.",
  AppCalTotal: "Odpracováno {days} dní · {hours} h",
  AppCalPlanned: "předvyplněno",
  AppCalWrite: "Zapsat docházku",
  AppCalEmpty: "Bez záznamu",
  AppWeekdays: "Po,Út,St,Čt,Pá,So,Ne",
  AgendaAbsence: "Nepřítomnost",
  AgendaAbsenceHint: "Dny, kdy nepřijdu",
  AppRegistration: "Registrace",
  AppRegistrationHelp: "Na přihlašovací stránce se nabídne „Požádat o přístup“: člověk vyplní údaje a po schválení (Integrace → Žádosti o přístup) se založí karta a odejde pozvánka.",
};

export const REG_EN: typeof REG_CS = {
  Registration: "Access request",
  Registrations: "Portal access requests",
  RegKind: "Who",
  RegKindEmployee: "Worker",
  RegKindVendor: "Supplier",
  RegNew: "To approve",
  RegApproved: "Approved",
  RegRejected: "Rejected",
  RegFirstName: "First name",
  RegLastName: "Last name",
  RegCompanyName: "Company name",
  RegStreet: "Street and number",
  RegCity: "City",
  RegZip: "ZIP code",
  RegBankAccount: "Bank account",
  RegBankAccountHelp: "Account for pay and reimbursements (QR payment). Saved to the address-book subject on approval.",
  RegBusiness: "Company, address and account",
  RegResult: "Result",
  RegDecidedBy: "Decided by",
  RegDecidedAt: "Decided",
  RegApprove: "Approve and invite",
  RegReject: "Reject",
  RegApproved2: "Approved, invitation sent to {email}.",
  RegEmploymentHelp: "Fill in before approving: approval also creates the employment with the rate. Empty = employee card only.",
  RegBadAccount: "The account number is neither in the form 123456789/0100 (with bank code) nor an IBAN. Correct it in the request.",
  AppRegBadAccount: "Enter the account with the bank code, e.g. 123456789/0100, or as an IBAN.",
  RegApprovedNoMail: "Approved and created, the invitation could not be sent: {error}",
  RegTask: "Portal access request: {name}",
  AppRegister: "Sign up",
  AppRegisterTitle: "Access request",
  AppRegisterHint: "Fill in your details. After approval you will get an e-mail with an invitation to set your password.",
  AppRegWorker: "I work for you",
  AppRegVendor: "I am a supplier (company with ID)",
  AppFirstName: "First name",
  AppLastName: "Last name",
  AppPhone: "Phone",
  AppRegNo: "Company ID",
  AppRegNoHint: "Only if you invoice as a sole trader or company.",
  AppCompanyName: "Company name",
  AppStreet: "Street and number",
  AppCity: "City",
  AppZip: "ZIP code",
  AppBankAccount: "Bank account",
  AppBankAccountHint: "With the bank code, e.g. 123456789/0100. We will send money here.",
  AppRegSent: "We have received your request. You will get an e-mail with an invitation after approval.",
  AppRegMissing: "Fill in first name, last name and a valid e-mail (supplier also the company ID).",
  AppRegRate: "Too many requests from your address. Please try again later.",
  AppBack: "Back to sign-in",
  AppHome: "Back",
  AppLogin: "Personal number or e-mail",
  AppNoPasswordHint: "Without a password we will send you a link by e-mail.",
  AppTileDoc: "Document",
  AppTileCalendar: "Calendar",
  AppTileMyDocs: "My documents",
  AppMyDocsEmpty: "You have not sent any documents yet.",
  AppMyDocsHint: "The last 50 documents you sent and what is happening with them.",
  AppDocReceived: "Received, waiting to be processed",
  AppDocReview: "Being checked by accounting",
  AppDocDone: "Processed",
  AppDocPaid: "Paid",
  AppDocRejected: "Rejected",
  AppDocCancelled: "Cancelled",
  AppDocReason: "Reason",
  AppRefresh: "Refresh",
  AppPayment: "Payment",
  AppPayMe: "I paid myself – reimburse",
  AppPayLater: "Unpaid – the company will pay",
  AppArrival: "Arrival",
  AppDeparture: "Departure",
  AppActivity: "What you did",
  AppWhere: "Where",
  AppReason: "Reason",
  AppAbsenceDays: "{range}: absence recorded for {n} days",
  AppAbsenceSent: "Absence recorded.",
  AppCalTotal: "Worked {days} days · {hours} h",
  AppCalPlanned: "prefilled",
  AppCalWrite: "Record attendance",
  AppCalEmpty: "No record",
  AppWeekdays: "Mo,Tu,We,Th,Fr,Sa,Su",
  AgendaAbsence: "Absence",
  AgendaAbsenceHint: "Days I will not come",
  AppRegistration: "Registration",
  AppRegistrationHelp: "The sign-in page offers “Request access”: the person fills in their details and after approval (Integration → Access requests) the card is created and an invitation is sent.",
};
