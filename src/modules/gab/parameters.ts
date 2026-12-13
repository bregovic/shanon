/**
 * Parametry adresáře (Adresář → Nastavení → Parametry): výchozí hodnoty nové akce pro vyúčtování jízd —
 * výpočet jízdného, sazby za km a cena paliva. Akce si při založení doplní, co nemá vyplněné (`eventDefaults`).
 */
import { Edts, enumEdt, refEdt } from "@/core/edt";
import type { DataApi, RecordData } from "@/core/module";
import { defineObject } from "@/core/object";
import { SettleType, TravelMode } from "./expenses";
import { postingAccount } from "@/modules/gl/setup";

export const parameters = defineObject({
  id: "gab.parameters",
  table: "gab_parameters",
  label: "@GAB:Parameters",
  labelPlural: "@GAB:Parameters",
  scope: "company",
  fields: {
    code: { edt: Edts.Code, mandatory: true, default: "ADRESAR", readOnly: true },
    travelMode: { edt: enumEdt(TravelMode), mandatory: true, default: "law", help: "@GAB:TravelModeHelp" },
    carRate: { edt: Edts.Price, label: "@GAB:EventCarRate", help: "@GAB:EventCarRateHelp" },
    wearRate: { edt: Edts.Price, label: "@GAB:EventWearRate", help: "@GAB:EventWearRateHelp", default: "1.00" },
    fuelPrice: { edt: Edts.Price, label: "@GAB:EventFuelPrice", help: "@GAB:EventFuelPriceHelp" },
    settleType: { edt: enumEdt(SettleType), mandatory: true, default: "invoice", help: "@GAB:SettleTypeHelp" },
    /** Deník: protiúčet rozdílů účastníků (vnitřní zúčtování 395) */
    clearingAccountId: { edt: refEdt("gl.account", "@GAB:ClearingAccount"), optionalRef: true, module: "gl", help: "@GAB:ClearingAccountHelp" },
    /** účet, na který účastníci posílají doplatek (QR ve vyúčtování); prázdné = výchozí účet firmy */
    bankAccountId: { edt: refEdt("bank.account", "@GAB:SettleBankAccount"), optionalRef: true, module: "bank", help: "@GAB:SettleBankAccountHelp" },
  },
  titleField: "code",
  list: ["code", "settleType", "travelMode", "carRate", "wearRate", "fuelPrice"],
  form: [{ label: "@GAB:EventExpenses", fields: ["settleType", "clearingAccountId", "bankAccountId", "travelMode", "carRate", "wearRate", "fuelPrice"] }],
});

export async function gabParams(data: DataApi): Promise<RecordData | null> {
  return ((await data.find("gab.parameters", {}, { take: 1 })) as RecordData[])[0] ?? null;
}

export async function parametersSetup(data: DataApi): Promise<void> {
  const p = await gabParams(data);
  const clearing = async () => {
    try {
      return await postingAccount(data, "395");
    } catch {
      return null;
    }
  };
  if (!p) await data.create("gab.parameters", { code: "ADRESAR", travelMode: "law", wearRate: "1.00", settleType: "invoice", clearingAccountId: await clearing() });
  else if (!p.clearingAccountId) {
    const acc = await clearing();
    if (acc) await data.update("gab.parameters", String(p.id), { clearingAccountId: acc });
  }
}

/** Nová akce: prázdný výpočet jízdného, sazby a cenu paliva doplní z parametrů (výpočet jinak Podle zákona). */
export async function eventDefaults(data: DataApi, d: RecordData): Promise<void> {
  const p = await gabParams(data);
  const empty = (v: unknown) => v === null || v === undefined || v === "";
  for (const f of ["travelMode", "carRate", "wearRate", "fuelPrice", "settleType"]) if (empty(d[f]) && p && !empty(p[f])) d[f] = p[f];
  if (empty(d.travelMode)) d.travelMode = "law";
  if (empty(d.settleType)) d.settleType = "invoice";
}
