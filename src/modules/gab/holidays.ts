/**
 * Státní svátky (modul Adresář → Nastavení → Svátky): číselník podle země, společný celé organizaci.
 * Kalendář je ukazuje podle země firmy a opakování „Stejně ke svátku“ podle nich počítá posun (i Velikonoce).
 * Výpočet je v `src/lib/holidays.ts`; nová organizace dostane české svátky (`DEFAULT_HOLIDAYS`).
 */
import { Edts } from "@/core/edt";
import type { DataApi, ObjectHandlers, RecordData, ValidationErrors } from "@/core/module";
import { defineObject } from "@/core/object";
import { DEFAULT_HOLIDAYS, type HolidayRule } from "@/lib/holidays";

export const holiday = defineObject({
  id: "gab.holiday",
  table: "gab_holiday",
  label: "@GAB:Holiday",
  labelPlural: "@GAB:Holidays",
  scope: "tenant",
  fields: {
    country: { edt: Edts.CountryCode, mandatory: true, default: "CZ" },
    name: { edt: Edts.Name, mandatory: true },
    month: { edt: Edts.Int, label: "@GAB:HolidayMonth" },
    day: { edt: Edts.Int, label: "@GAB:HolidayDay" },
    easterOffset: { edt: Edts.Int, label: "@GAB:EasterOffset", help: "@GAB:EasterOffsetHelp" },
    fromYear: { edt: Edts.Int, label: "@GAB:FromYear" },
    toYear: { edt: Edts.Int, label: "@GAB:ToYear" },
    active: { edt: Edts.NoYes, default: true },
  },
  titleField: "name",
  list: ["country", "name", "month", "day", "easterOffset", "fromYear", "toYear", "active"],
  form: [{ label: "@GAB:Holiday", fields: ["country", "name", "month", "day", "easterOffset", "fromYear", "toYear", "active"] }],
  defaultSort: { field: "month", dir: "asc" },
});

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/** Záznam → pravidlo pro výpočet. */
export const toHolidayRule = (r: RecordData): HolidayRule => ({
  name: String(r.name ?? ""),
  country: String(r.country ?? ""),
  month: num(r.month),
  day: num(r.day),
  easterOffset: num(r.easterOffset),
  fromYear: num(r.fromYear),
  toYear: num(r.toYear),
});

/** Platné svátky země firmy (firma bez země = CZ). */
export async function companyHolidays(data: DataApi): Promise<HolidayRule[]> {
  const company = data.companyId ? await data.get("sys.company", data.companyId) : null;
  const country = String(company?.country || "CZ");
  return (await data.find("gab.holiday", { country, active: true }, { take: 500 })).map(toHolidayRule);
}

/** Nastavení modulu: organizace bez svátků dostane české. */
export async function holidaySetup(data: DataApi) {
  if ((await data.find("gab.holiday", {}, { take: 1 })).length) return;
  for (const h of DEFAULT_HOLIDAYS) await data.create("gab.holiday", { ...h, active: true });
}

export const holidayHandlers: Record<string, ObjectHandlers> = {
  "gab.holiday": {
    beforeSave(_ctx, d): ValidationErrors | void {
      const fixed = num(d.month) !== null && num(d.day) !== null;
      if (!fixed && num(d.easterOffset) === null) return { month: "@GAB:HolidayNeedsDate" };
      if (fixed && (Number(d.month) < 1 || Number(d.month) > 12)) return { month: "@SYS:InvalidValue" };
      if (fixed && (Number(d.day) < 1 || Number(d.day) > 31)) return { day: "@SYS:InvalidValue" };
    },
  },
};
