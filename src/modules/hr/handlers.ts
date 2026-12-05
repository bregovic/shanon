/** Zaměstnanci — dopočet celého jména z jména a příjmení, založení ze záznamu adresáře. */
import { UserError, type ObjectHandlers, type RecordData } from "@/core/module";
import { employeeVendor } from "@/modules/int/documents";

/** Jméno a příjmení podle poslední mezery, e-mail a telefon ze záznamu adresáře (vyplněné hodnoty zůstanou). */
function fillFromSubject(subj: RecordData, d: RecordData) {
  const parts = String(subj.name ?? "").trim().split(/\s+/).filter(Boolean);
  const last = parts.pop() ?? "";
  if (!d.lastName) d.lastName = last;
  if (!d.firstName) d.firstName = parts.join(" ") || last;
  if (!d.email && subj.email) d.email = subj.email;
  if (!d.phone && subj.phone) d.phone = subj.phone;
}

export const hrHandlers: Record<string, ObjectHandlers> = {
  "hr.employee": {
    beforeSave(_ctx, d) {
      d.name = [d.firstName, d.lastName].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ").slice(0, 120);
      if (d.validFrom && d.validTo && String(d.validTo) < String(d.validFrom)) return { validTo: "@SYS:InvalidValue" };
    },
    /** import adresáře (sloupec Osobní číslo): jméno a příjmení podle poslední mezery, e-mail a telefon ze subjektu */
    fromParent(_ctx, subj, d) {
      fillFromSubject(subj, d);
    },
    actions: {
      // osoba v adresáři + dodavatel s účtovacím profilem ZAM, přiřazený zaměstnanci
      async createVendor(ctx, emp) {
        await employeeVendor(ctx.data, String(emp.id));
      },
    },
  },
  "gab.subject": {
    actions: {
      /**
       * Adresář → Vytvořit zaměstnance (i hromadně): osobní číslo z řady, jméno ze záznamu. Portál vypnutý —
       * stejné osobní číslo v jiné firmě = tentýž člověk s jedním přihlášením, správce ho zapne po kontrole čísla.
       */
      async createEmployee(ctx, subj) {
        if ((await ctx.data.find("hr.employee", { subjectId: subj.id }, { take: 1 })).length) throw new UserError("@HR:EmployeeExists", { name: String(subj.name ?? "") });
        const d: RecordData = { subjectId: subj.id, portalAccess: false }; // osobní číslo z řady
        fillFromSubject(subj, d);
        await ctx.data.create("hr.employee", d);
      },
    },
  },
};
