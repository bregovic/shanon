/**
 * Parametry adresáře (Adresář → Nastavení → Parametry): výchozí hodnoty nové akce pro vyúčtování jízd —
 * výpočet jízdného, sazby za km a cena paliva. Akce si při založení doplní, co nemá vyplněné (`eventDefaults`).
 */
import { Edts, enumEdt, refEdt } from "@/core/edt";
import type { DataApi, RecordData } from "@/core/module";
import { defineObject } from "@/core/object";
import { SettlePayment, SettleType, TravelMode } from "./expenses";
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
    /** saldo účastníků ve vyúčtování deníkem: jiné pohledávky / závazky (378 / 379), ne obchodní 311 / 321 */
    settleReceivableId: { edt: refEdt("gl.account", "@GAB:SettleReceivable"), optionalRef: true, module: "gl", help: "@GAB:SettleReceivableHelp" },
    settlePayableId: { edt: refEdt("gl.account", "@GAB:SettlePayable"), optionalRef: true, module: "gl", help: "@GAB:SettlePayableHelp" },
    settlePayment: { edt: enumEdt(SettlePayment), mandatory: true, default: "org", help: "@GAB:SettlePaymentHelp" },
    /** účet, na který účastníci posílají doplatek (QR ve vyúčtování); prázdné = výchozí účet firmy */
    bankAccountId: { edt: refEdt("bank.account", "@GAB:SettleBankAccount"), optionalRef: true, module: "bank", help: "@GAB:SettleBankAccountHelp" },
  },
  titleField: "code",
  list: ["code", "settleType", "travelMode", "carRate", "wearRate", "fuelPrice"],
  form: [{ label: "@GAB:EventExpenses", fields: ["settleType", "settlePayment", "clearingAccountId", "settleReceivableId", "settlePayableId", "bankAccountId", "travelMode", "carRate", "wearRate", "fuelPrice"] }],
});

export async function gabParams(data: DataApi): Promise<RecordData | null> {
  return ((await data.find("gab.parameters", {}, { take: 1 })) as RecordData[])[0] ?? null;
}

/**
 * Účty vyúčtování deníkem z parametrů; prázdné doplní z účtového rozvrhu (395, 378, 379) a uloží — výchozí
 * nastavení adresáře běží u nové firmy dřív než účtový rozvrh.
 */
export async function settleAccounts(data: DataApi): Promise<{ clearing: string | null; receivable: string | null; payable: string | null }> {
  const p = await gabParams(data);
  const acc = async (num: string) => {
    try {
      return await postingAccount(data, num);
    } catch {
      return null;
    }
  };
  const out = {
    clearing: (p?.clearingAccountId as string) ?? (await acc("395")),
    receivable: (p?.settleReceivableId as string) ?? (await acc("378")),
    payable: (p?.settlePayableId as string) ?? (await acc("379")),
  };
  const fill = { clearingAccountId: out.clearing, settleReceivableId: out.receivable, settlePayableId: out.payable };
  if (p && Object.entries(fill).some(([k, v]) => v && !p[k])) await data.update("gab.parameters", String(p.id), Object.fromEntries(Object.entries(fill).filter(([k, v]) => v && !p[k])));
  return out;
}

export async function parametersSetup(data: DataApi): Promise<void> {
  const p = await gabParams(data);
  const acc = async (num: string) => {
    try {
      return await postingAccount(data, num);
    } catch {
      return null;
    }
  };
  if (!p) {
    await data.create("gab.parameters", { code: "ADRESAR", travelMode: "law", wearRate: "1.00", settleType: "invoice", settlePayment: "org", clearingAccountId: await acc("395"), settleReceivableId: await acc("378"), settlePayableId: await acc("379") });
    return;
  }
  // doplnit jen prázdné (účty zvolené organizací zůstanou)
  const fill: RecordData = {};
  for (const [f, num] of [["clearingAccountId", "395"], ["settleReceivableId", "378"], ["settlePayableId", "379"]] as const) if (!p[f]) fill[f] = await acc(num);
  if (Object.values(fill).some(Boolean)) await data.update("gab.parameters", String(p.id), Object.fromEntries(Object.entries(fill).filter(([, v]) => v)));
}

/** Nová akce: prázdný výpočet jízdného, sazby a cenu paliva doplní z parametrů (výpočet jinak Podle zákona). */
export async function eventDefaults(data: DataApi, d: RecordData): Promise<void> {
  const p = await gabParams(data);
  const empty = (v: unknown) => v === null || v === undefined || v === "";
  for (const f of ["travelMode", "carRate", "wearRate", "fuelPrice", "settleType", "settlePayment"]) if (empty(d[f]) && p && !empty(p[f])) d[f] = p[f];
  if (empty(d.travelMode)) d.travelMode = "law";
  if (empty(d.settleType)) d.settleType = "invoice";
  if (empty(d.settlePayment)) d.settlePayment = "org";
}
