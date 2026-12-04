/**
 * Rozšíření FGT (soukromé): u záznamu adresáře Hodnost (vlastní číselník) a Oddíl (Vydra / Bobr).
 * Pole jsou v `ext` subjektu — tabulka adresáře ani core se nemění, vše je v tomto souboru.
 * Kdo z Vydry dosáhne 18 let (datum narození v adresáři), přejde do Bobrů: při uložení a denní úlohou.
 */
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { defineExtension, type DataApi, type RecordData } from "@/core/module";
import { defineObject } from "@/core/object";
import { pragueDay } from "@/lib/prague";

/** Vlastník = organizace (tenant) s firmou FGT — jinde se rozšíření v nabídce neukáže. */
const OWNER = "TODO-FGT-TENANT";

const ADULT_AGE = 18;

/** Roky registrace („2022, 2024“); při uložení seřazené bez opakování. */
const Years = defineEdt({ id: "XfgtYears", kind: "string", label: "@XFGT:Registrations", maxLength: 200, pattern: /^\d{4}(\s*[,;]?\s*\d{4})*$/, patternMessage: "@XFGT:RegistrationsHelp" });

/** „2024;2022, 2022“ → „2022, 2024“ */
export const normalizeYears = (v: unknown) => [...new Set(String(v ?? "").match(/\d{4}/g) ?? [])].sort().join(", ") || null;

export const Troop = defineEnum({
  id: "XfgtTroop",
  label: "@XFGT:Troop",
  values: [
    { value: "vydra", label: "@XFGT:TroopVydra", color: "brand" },
    { value: "bobr", label: "@XFGT:TroopBobr", color: "success" },
  ],
});

/** Číselník hodností (Nováček, Plavčík…) — po firmách, sdílet jde virtuální společností. */
const rank = defineObject({
  id: "xfgt.rank",
  table: "xfgt_rank",
  label: "@XFGT:Rank",
  labelPlural: "@XFGT:Ranks",
  scope: "company",
  shareable: true,
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    sortOrder: { edt: Edts.SortOrder, default: 0 },
    active: { edt: Edts.NoYes, default: true },
  },
  titleField: "code",
  list: ["code", "name", "sortOrder", "active"],
  form: [{ label: "@SYS:General", fields: ["code", "name", "sortOrder", "active"] }],
  unique: [["code"]],
  defaultSort: { field: "sortOrder", dir: "asc" },
});

/** Datum narození, od kterého je člověk dnes dospělý (pražský dnešek − 18 let). */
export function adultBornBy(today = pragueDay(new Date())): string {
  const [y, m, d] = today.split("-");
  return `${Number(y) - ADULT_AGE}-${m}-${d}`;
}

const isAdult = (birthDate: unknown, today?: string) => !!birthDate && String(birthDate).slice(0, 10) <= adultBornBy(today);

/**
 * Vydry, které dosáhly 18 let → Bobr. Vrací počet přesunutých. Stačí 18. narozeniny za poslední měsíc
 * (starší přesune už uložení záznamu, `beforeSave`), aby dávka nečetla celý adresář.
 */
export async function promoteAdults(data: DataApi, today?: string): Promise<number> {
  const born = adultBornBy(today);
  const from = new Date(Date.parse(`${born}T12:00:00Z`) - 31 * 86_400_000).toISOString().slice(0, 10);
  let n = 0;
  for (const s of await data.find("gab.subject", { birthDate: { gte: from, lte: born } }, { take: 100_000 })) {
    if ((s.ext as RecordData | undefined)?.xfgtTroop !== "vydra") continue;
    await data.update("gab.subject", String(s.id), { xfgtTroop: "bobr" });
    n++;
  }
  return n;
}

export default defineExtension({
  id: "fgt",
  label: "@XFGT:Name",
  description: "@XFGT:Desc",
  help: "@XFGT:Help",
  keywords: ["hodnost", "oddíl", "vydra", "bobr", "nováček", "plavčík", "registrace"],
  visibility: "private",
  owner: OWNER,
  dependsOn: ["gab"],
  labelPrefix: "XFGT",
  fields: {
    "gab.subject": {
      xfgtRankId: { edt: refEdt("xfgt.rank", "@XFGT:Rank"), aliases: ["hodnost", "rank"] },
      xfgtTroop: { edt: enumEdt(Troop), aliases: ["oddíl", "oddil", "troop"], help: "@XFGT:TroopHelp" },
      xfgtRegistrations: { edt: Years, aliases: ["registrace", "registrations"], help: "@XFGT:RegistrationsHelp" },
    },
  },
  handlers: {
    "gab.subject": {
      beforeSave(_ctx, d) {
        const x = { ...((d.ext ?? {}) as RecordData) };
        if (x.xfgtTroop === "vydra" && isAdult(d.birthDate)) x.xfgtTroop = "bobr";
        if ("xfgtRegistrations" in x) x.xfgtRegistrations = normalizeYears(x.xfgtRegistrations);
        d.ext = x;
      },
    },
  },
  module: {
    icon: "People",
    dependsOn: ["gab"],
    enums: [Troop],
    objects: [rank],
    menu: [{ label: "@SYS:Setup", items: [{ object: "xfgt.rank" }] }],
    jobs: [
      {
        id: "xfgt.adults",
        label: "@XFGT:JobAdults",
        run: async (ctx) => ctx.t("@XFGT:JobAdultsDone", { n: String(await promoteAdults(ctx.data)) }),
        default: { recurrence: "days", every: 1, at: "03:30" },
      },
    ],
    setup: async (data) => {
      // výchozí hodnosti (chybějící; další si firma doplní sama)
      const have = new Set((await data.find("xfgt.rank", {}, { take: 1000 })).map((r) => String(r.code)));
      const DEFAULT_RANKS = [
        ["NOVACEK", "Nováček", 10],
        ["PLAVCIK", "Plavčík", 20],
        ["LODNIK", "Lodník", 30],
        ["BOCMAN", "Bocman", 40],
        ["KAPITAN", "Kapitán", 50],
        ["KORMIDELNIK", "Kormidelník", 60],
        ["DUSTOJNIK", "Důstojník", 70],
      ] as const;
      for (const [code, name, sortOrder] of DEFAULT_RANKS)
        if (!have.has(code)) await data.create("xfgt.rank", { code, name, sortOrder, active: true });
    },
  },
  labels: {
    cs: {
      Name: "FGT – hodnosti a oddíly",
      Desc: "Hodnost a oddíl (Vydra, Bobr) u záznamů adresáře, s přechodem do Bobrů v 18 letech.",
      Help:
        "Na záznamu adresáře přibudou pole Hodnost (číselník Hodnosti, výchozí Nováček až Důstojník), Oddíl (Vydra, Bobr) a Registrace (roky, např. 2022, 2024).\n" +
        "• Kdo je ve Vydrách a podle data narození mu je 18 let, přejde do Bobrů – při uložení záznamu a každou noc (úloha Přechod do Bobrů).\n" +
        "• Prázdný oddíl se nemění.\n" +
        "• Pole jsou v importu, šabloně a exportu adresáře do Excelu.",
      Rank: "Hodnost",
      Ranks: "Hodnosti",
      Troop: "Oddíl",
      TroopVydra: "Vydra",
      TroopBobr: "Bobr",
      TroopHelp: "Z Vydry se v 18 letech (podle data narození) přejde do Bobrů samo.",
      Registrations: "Registrace",
      RegistrationsHelp: "Roky registrace oddělené čárkou, např. 2022, 2024.",
      JobAdults: "Přechod do Bobrů (18 let)",
      JobAdultsDone: "Do Bobrů přešlo: {n}.",
    },
    en: {
      Name: "FGT – ranks and troops",
      Desc: "Rank and troop (Otter, Beaver) on directory records, moving to Beavers at 18.",
      Help:
        "Directory records get a Rank field (Ranks list, default Newcomer to Officer), a Troop field (Otter, Beaver) and Registrations (years, e.g. 2022, 2024).\n" +
        "• Otters who are 18 by their date of birth move to Beavers – on save and every night (job Move to Beavers).\n" +
        "• An empty troop is not changed.\n" +
        "• The fields are in the directory import, template and Excel export.",
      Rank: "Rank",
      Ranks: "Ranks",
      Troop: "Troop",
      TroopVydra: "Otter",
      TroopBobr: "Beaver",
      TroopHelp: "An Otter moves to Beavers automatically at 18 (by date of birth).",
      Registrations: "Registrations",
      RegistrationsHelp: "Registration years separated by commas, e.g. 2022, 2024.",
      JobAdults: "Move to Beavers (age 18)",
      JobAdultsDone: "Moved to Beavers: {n}.",
    },
  },
});
