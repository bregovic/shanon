/**
 * Výchozí nastavení hlavní knihy pro novou firmu (nebo po zapnutí modulu).
 * Zakládá jen to, co chybí — účtový rozvrh, jen když je úplně prázdný.
 */
import type { DataApi, RecordData } from "@/core/module";
import { createPeriods } from "./posting";

/** Výchozí účty podle české osnovy (syntetika → první účet / xxx000). */
export const SYSTEM_DEFAULTS: Record<string, string> = {
  roundingGain: "648",
  roundingLoss: "548",
  pennyGain: "648",
  pennyLoss: "548",
  realizedGain: "663",
  realizedLoss: "563",
  unrealizedGain: "663",
  unrealizedLoss: "563",
  error: "395",
  profitLoss: "431",
  retainedEarnings: "428",
  opening: "701",
  closing: "702",
};


type Acc = [num: string, name: string, type: string, postingType?: string, noManualEntry?: boolean];

/**
 * Výřez směrné účtové osnovy pro malou firmu — účty 6místné (syntetika + 000,
 * analytiky si firma doplní). Peněžní, saldokontní a daňové účty mají zákaz
 * ručního zápisu — účtují na ně jen doklady modulů.
 */
export const DEFAULT_ACCOUNTS: Acc[] = [
  ["013000", "Software", "asset", "fixedAsset"],
  ["018000", "Drobný dlouhodobý nehmotný majetek", "asset", "fixedAsset"],
  ["021000", "Stavby", "asset", "fixedAsset"],
  ["022000", "Hmotné movité věci a jejich soubory", "asset", "fixedAsset"],
  ["028000", "Drobný dlouhodobý hmotný majetek", "asset", "fixedAsset"],
  ["031000", "Pozemky", "asset", "fixedAsset"],
  ["042000", "Nedokončený dlouhodobý hmotný majetek", "asset", "fixedAsset"],
  ["073000", "Oprávky k softwaru", "asset", "fixedAsset"],
  ["081000", "Oprávky ke stavbám", "asset", "fixedAsset"],
  ["082000", "Oprávky k hmotným movitým věcem", "asset", "fixedAsset"],
  ["111000", "Pořízení materiálu", "asset", "inventory"],
  ["112000", "Materiál na skladě", "asset", "inventory"],
  ["131000", "Pořízení zboží", "asset", "inventory"],
  ["132000", "Zboží na skladě", "asset", "inventory"],
  ["211000", "Pokladna", "asset", "cash", true],
  ["213000", "Ceniny", "asset", "cash"],
  ["221000", "Bankovní účty", "asset", "bank", true],
  ["231000", "Krátkodobé úvěry", "liability"],
  ["261000", "Peníze na cestě", "asset", "cashInTransit"],
  ["311000", "Odběratelé", "asset", "customer", true],
  ["314000", "Poskytnuté zálohy", "asset", "vendor"],
  ["315000", "Ostatní pohledávky", "asset"],
  ["321000", "Dodavatelé", "liability", "vendor", true],
  ["324000", "Přijaté zálohy", "liability", "customer"],
  ["325000", "Ostatní závazky", "liability"],
  ["331000", "Zaměstnanci", "liability", "employee"],
  ["333000", "Ostatní závazky vůči zaměstnancům", "liability", "employee"],
  ["335000", "Pohledávky za zaměstnanci", "asset", "employee"],
  ["336000", "Zúčtování s institucemi sociálního a zdravotního pojištění", "liability"],
  ["341000", "Daň z příjmů", "liability"],
  ["342000", "Ostatní přímé daně", "liability"],
  ["343000", "Daň z přidané hodnoty", "liability", "vat", true],
  ["343900", "DPH – zúčtování s finančním úřadem", "liability", "vendor", true],
  ["345000", "Ostatní daně a poplatky", "liability"],
  ["365000", "Ostatní závazky ke společníkům", "liability"],
  ["378000", "Jiné pohledávky", "asset"],
  ["379000", "Jiné závazky", "liability"],
  ["381000", "Náklady příštích období", "asset"],
  ["383000", "Výdaje příštích období", "liability"],
  ["384000", "Výnosy příštích období", "liability"],
  ["388000", "Dohadné účty aktivní", "asset"],
  ["389000", "Dohadné účty pasivní", "liability"],
  ["395000", "Vnitřní zúčtování", "asset"],
  ["411000", "Základní kapitál", "equity"],
  ["413000", "Ostatní kapitálové fondy", "equity"],
  ["428000", "Nerozdělený zisk minulých let", "equity"],
  ["429000", "Neuhrazená ztráta minulých let", "equity"],
  ["431000", "Výsledek hospodaření ve schvalovacím řízení", "equity"],
  ["461000", "Dlouhodobé úvěry", "liability"],
  ["491000", "Účet individuálního podnikatele", "equity"],
  ["501000", "Spotřeba materiálu", "expense"],
  ["502000", "Spotřeba energie", "expense"],
  ["503000", "Spotřeba ostatních neskladovatelných dodávek", "expense"],
  ["504000", "Prodané zboží", "expense"],
  ["511000", "Opravy a udržování", "expense"],
  ["512000", "Cestovné", "expense"],
  ["513000", "Náklady na reprezentaci", "expense"],
  ["518000", "Ostatní služby", "expense"],
  ["518100", "Nájemné", "expense"],
  ["518200", "Telefony a internet", "expense"],
  ["518300", "Účetní a poradenské služby", "expense"],
  ["518400", "Software a licence", "expense"],
  ["521000", "Mzdové náklady", "expense"],
  ["524000", "Zákonné sociální a zdravotní pojištění", "expense"],
  ["527000", "Zákonné sociální náklady", "expense"],
  ["531000", "Daň silniční", "expense"],
  ["538000", "Ostatní daně a poplatky", "expense"],
  ["543000", "Dary", "expense"],
  ["543100", "Dary – odčitatelné od základu daně", "expense"],
  ["543900", "Dary – ostatní", "expense"],
  ["544000", "Smluvní pokuty a úroky z prodlení", "expense"],
  ["545000", "Ostatní pokuty a penále", "expense"],
  ["546000", "Odpis pohledávky", "expense"],
  ["548000", "Ostatní provozní náklady", "expense"],
  ["549000", "Manka a škody", "expense"],
  ["551000", "Odpisy dlouhodobého majetku", "expense"],
  ["562000", "Úroky", "expense"],
  ["563000", "Kurzové ztráty", "expense"],
  ["568000", "Ostatní finanční náklady", "expense"],
  ["591000", "Daň z příjmů splatná", "expense"],
  ["601000", "Tržby za vlastní výrobky", "revenue"],
  ["602000", "Tržby z prodeje služeb", "revenue"],
  ["604000", "Tržby za zboží", "revenue"],
  ["641000", "Tržby z prodeje dlouhodobého majetku", "revenue"],
  ["644000", "Smluvní pokuty a úroky z prodlení", "revenue"],
  ["648000", "Ostatní provozní výnosy", "revenue"],
  ["662000", "Úroky", "revenue"],
  ["663000", "Kurzové zisky", "revenue"],
  ["668000", "Ostatní finanční výnosy", "revenue"],
  ["701000", "Počáteční účet rozvažný", "equity"],
  ["702000", "Konečný účet rozvažný", "equity"],
  ["710000", "Účet zisků a ztrát", "equity"],
];

/**
 * Analytiky, které osnova dostala později — stávajícím firmám se doplní, když chybí
 * (ostatní analytiky si firma mohla smazat záměrně, ty se nevrací).
 */
const ADDED_ACCOUNTS = ["543100", "543900", "343900"];

/**
 * Účet syntetiky, na který se účtuje: xxx000, jinak první účet té syntetiky.
 * Pro výchozí nastavení modulů (skupiny odběratelů, pokladny, banky…).
 */
export async function postingAccount(data: DataApi, synthetic: string): Promise<string | null> {
  const syn = synthetic.slice(0, 3);
  const [exact] = await data.find("gl.account", { accountNum: `${syn}000` }, { take: 1 });
  if (exact && !exact.blocked) return String(exact.id);
  const [first] = await data.find("gl.account", { synthetic: syn, blocked: false }, { take: 1, orderBy: { accountNum: "asc" } });
  return first ? String(first.id) : null;
}

export async function glSetup(data: DataApi): Promise<void> {
  const some = await data.find("gl.account", {}, { take: 5000 });
  const have = new Set(some.map((a) => String(a.accountNum)));
  // rozvrh nezaložený: žádné účty, nebo firma bez zaúčtovaných dokladů, které chybí víc než polovina osnovy
  // (firmy založené podle IČO dřív dostaly účet 221000 z registru DPH a pár účtů modulů ještě před Hlavní knihou
  // → osnova se nezaložila). Doplní se chybějící účty osnovy, existující zůstanou.
  const unfounded =
    !some.length ||
    (DEFAULT_ACCOUNTS.filter(([n]) => have.has(n)).length < DEFAULT_ACCOUNTS.length / 2 && !(await data.find("gl.voucher", {}, { take: 1 })).length);
  if (unfounded) {
    // syntetika před analytikou (analytika se k ní přiřadí)
    for (const [accountNum, name, type, postingType, noManualEntry] of DEFAULT_ACCOUNTS) {
      if (have.has(accountNum)) continue;
      await data.create("gl.account", { accountNum, name, type, postingType: postingType ?? null, noManualEntry: !!noManualEntry });
    }
    // dřívější účty (221000…) založené bez syntetiky se k ní teď přiřadí (uložení syntetiku dopočítá)
    for (const a of some) if (!a.synthetic) await data.update("gl.account", String(a.id), { accountNum: a.accountNum });
  } else {
    // stávající rozvrh: 3místné účty doplnit na 6 míst (211 → 211000), dopočítat syntetiku a třídu
    for (const a of await data.find("gl.account", { synthetic: null }, { take: 5000, orderBy: { accountNum: "asc" } })) {
      const num = String(a.accountNum);
      const padded = num.length === 3 ? `${num}000` : num;
      // 211 i 211000 zároveň (nemělo by nastat) — nechat, firma to vyřeší ručně
      if (padded !== num && (await data.find("gl.account", { accountNum: padded }, { take: 1 })).length) continue;
      await data.update("gl.account", String(a.id), { accountNum: padded });
    }
    // jen doplnit chybějící druh účtu u známých účtů (nic nepřepisovat)
    for (const [accountNum, , , postingType] of DEFAULT_ACCOUNTS) {
      if (!postingType) continue;
      const [a] = await data.find("gl.account", { accountNum }, { take: 1 });
      if (a && !a.postingType) await data.update("gl.account", String(a.id), { postingType });
    }
    for (const num of ADDED_ACCOUNTS) {
      const def = DEFAULT_ACCOUNTS.find((d) => d[0] === num);
      if (!def || (await data.find("gl.account", { accountNum: num }, { take: 1 })).length) continue;
      await data.create("gl.account", { accountNum: def[0], name: def[1], type: def[2], postingType: def[3] ?? null, noManualEntry: !!def[4] });
    }
  }
  // fiskální rok = aktuální kalendářní rok s měsíčními obdobími
  if (!(await data.find("gl.fiscalYear", {}, { take: 1 })).length) {
    const y = new Date().getUTCFullYear();
    const fy = await data.create("gl.fiscalYear", { code: String(y), startDate: `${y}-01-01`, endDate: `${y}-12-31` });
    await createPeriods(data, fy);
  }
  // parametry hlavní knihy: účetní měna firmy, účty podle osnovy
  if (!(await data.find("gl.parameters", {}, { take: 1 })).length && data.companyId) {
    const company = await data.get("sys.company", data.companyId);
    const [cur] = await data.find("sys.currency", { code: String(company?.currency ?? "CZK") }, { take: 1 });
    if (cur) {
      await data.create("gl.parameters", {
        accountingCurrencyId: cur.id,
        rateSource: cur.code === "CZK" ? "cnb" : "ecb",
        rateMaxAgeDays: 7,
      });
    }
  }
  // systémové účty: chybějící druhy podle osnovy (existující nepřepisovat)
  for (const [postingType, synthetic] of Object.entries(SYSTEM_DEFAULTS)) {
    if ((await data.find("gl.systemAccount", { postingType }, { take: 1 })).length) continue;
    let accountId = await postingAccount(data, synthetic);
    // starší rozvrh bez účtu: doplnit ho z osnovy (kurzové rozdíly, rozvažné účty…)
    const def = DEFAULT_ACCOUNTS.find((a) => a[0] === `${synthetic}000`);
    if (!accountId && def) accountId = String((await data.create("gl.account", { accountNum: def[0], name: def[1], type: def[2], postingType: def[3] ?? null, noManualEntry: !!def[4] })).id);
    if (accountId) await data.create("gl.systemAccount", { postingType, accountId });
  }
  // finanční dimenze: středisko, zakázka a partner — partner automaticky z adresáře
  // (nový subjekt dostane hodnotu P00001…, jeho dodavatelé a odběratelé ji mají jako výchozí)
  // Jen firmě, která žádnou dimenzi nemá: výchozí nastavení běží i při každém nasazení a smazanou
  // dimenzi nesmí vracet zpátky (firma, která si nechá jen Partnera, ji jinak dostane po každém nasazení).
  const dims = await data.find("gl.dimension", {}, { take: 1 });
  if (!dims.length)
    for (const [code, name, position, source] of [
      ["STR", "Středisko", 1, "custom"],
      ["ZAK", "Zakázka", 2, "custom"],
      ["PAR", "Partner", 3, "subject"],
    ] as const)
      await data.create("gl.dimension", { code, name, position, source, active: true, ...(source === "subject" ? { valuePrefix: "P", valueDigits: 5, nextValue: 1 } : {}) });
  // názvy deníků podle druhu (jen chybějící kód; tenant si je pak upraví)
  // výchozí protiúčet: platby a banka → bankovní účet, pokladna → pokladna (konkrétní účet doplní
  // řádek sám, má-li firma jediný; jinak se nastaví na názvu deníku)
  for (const [code, name, journalType, voucherAllocation, offsetType] of [
    ["GEN", "Obecný deník", "daily", "balance", null],
    ["PLDOD", "Platby dodavatelům", "vendorPayment", "line", "bank"],
    ["PLODB", "Platby odběratelů", "customerPayment", "line", "bank"],
    ["POKL", "Pokladní deník", "cash", "line", "cash"],
    ["BANKA", "Bankovní deník", "bank", "line", "bank"],
  ] as const) {
    const [have] = await data.find("gl.journalName", { code }, { take: 1 });
    if (!have) await data.create("gl.journalName", { code, name, journalType, voucherAllocation, offsetType });
    // dřív založený název bez protiúčtu (jen náš výchozí druh, nastavený protiúčet nepřepisovat)
    else if (offsetType && !have.offsetType && !have.offsetAccountId && have.journalType === journalType) await data.update("gl.journalName", String(have.id), { offsetType });
  }
}

export type { RecordData };
