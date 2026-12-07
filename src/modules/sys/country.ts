/**
 * Číselník států (ISO 3166-1 alfa-2) pro celou organizaci: název česky a anglicky a výchozí jazyk dokladů.
 * Kód země na adrese / subjektu zůstává textem (`Edts.CountryCode`); jazyk dokladů partnera bez vlastního nastavení
 * se bere podle země (`docLanguageFor`). Výchozí nastavení doplní chybějící státy (názvy z ICU), nic nepřepisuje.
 */
import { Edts, enumEdt } from "@/core/edt";
import type { DataApi } from "@/core/module";
import { defineObject } from "@/core/object";
import { DocLanguage } from "./doc-language";

export const country = defineObject({
  id: "sys.country",
  table: "sys_country",
  label: "@SYS:CountryObj",
  labelPlural: "@SYS:Countries",
  scope: "tenant",
  fields: {
    code: { edt: Edts.CountryCode, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    nameEn: { edt: Edts.Name, label: "@SYS:NameEn" },
    docLanguage: { edt: enumEdt(DocLanguage), help: "@SYS:CountryLanguageHelp" },
  },
  titleField: "code",
  list: ["code", "name", "nameEn", "docLanguage"],
  form: [{ label: "@SYS:General", fields: ["code", "name", "nameEn", "docLanguage"] }],
  unique: [["code"]],
  defaultSort: { field: "code", dir: "asc" },
});

/** ISO 3166-1 alfa-2 (platné kódy, bez zrušených a technických). */
const CODES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW".split(
    " ",
  );
/** výchozí jazyk dokladů podle země (ostatní = angličtina) */
const LANG: Record<string, string> = { CZ: "cs", SK: "cs" };

export async function setupCountries(data: DataApi) {
  const have = new Set((await data.find("sys.country", {}, { take: 1000 })).map((c) => String(c.code)));
  const cs = new Intl.DisplayNames(["cs"], { type: "region" });
  const en = new Intl.DisplayNames(["en"], { type: "region" });
  for (const code of CODES) {
    if (have.has(code)) continue;
    await data.create("sys.country", { code, name: cs.of(code) ?? code, nameEn: en.of(code) ?? code, docLanguage: LANG[code] ?? "en" });
  }
}

/**
 * Jazyk dokladů subjektu adresáře: vlastní nastavení, jinak podle země první adresy (jinak země subjektu)
 * z číselníku států. Prázdné = nevíme (výchozí šablona).
 */
export async function docLanguageFor(data: DataApi, subjectId: string | null | undefined): Promise<string | null> {
  if (!subjectId) return null;
  const subj = await data.get("gab.subject", String(subjectId)).catch(() => null);
  if (!subj) return null;
  if (subj.docLanguage) return String(subj.docLanguage);
  const [addr] = await data.find("gab.address", { subjectId: subj.id }, { take: 1, orderBy: { createdAt: "asc" } }).catch(() => []);
  const code = String(addr?.country ?? subj.country ?? "");
  if (!code) return null;
  const [c] = await data.find("sys.country", { code }, { take: 1 }).catch(() => []);
  return c?.docLanguage ? String(c.docLanguage) : null;
}
