/**
 * Finanční dimenze (obdoba Financial dimensions v D365).
 *
 * - Dimenze jsou sdílené v tenantovi, max. 6 (pořadí = sloupec dim1…dim6 na
 *   zápisech, deníku a řádcích dokladů). Popisky polí jsou názvy dimenzí,
 *   nepoužité sloupce se nezobrazují (src/server/ui.ts).
 * - Hodnoty: vlastní seznam (středisko, zakázka…), nebo partner (číslo
 *   odběratele / dodavatele — doklad modulu ho doplní sám).
 * - Pravidla firmy podle začátku čísla účtu (5, 518, 518100…) určí, zda je
 *   dimenze na účtu povinná, nepovolená, nebo volitelná; nejdelší shoda vyhrává.
 *   Účty si nastavení drží v polích dimNReq — pravidla se do nich propíšou samy.
 */
import { UserError, type DataApi, type JobDef, type ObjectHandlers, type RecordData } from "@/core/module";

export const DIM_SLOTS = [1, 2, 3, 4, 5, 6] as const;
export const dimField = (n: number) => `dim${n}`;
export const reqField = (n: number) => `dim${n}Req`;
export type Dims = Partial<Record<string, string | null>>;

export interface DimDef {
  id: string;
  slot: number;
  code: string;
  name: string;
  source: "custom" | "partner" | "subject";
}

/** Aktivní dimenze tenanta podle pořadí. */
export async function activeDimensions(data: DataApi): Promise<DimDef[]> {
  let rows: RecordData[];
  try {
    rows = await data.find("gl.dimension", { active: true }, { take: 6, orderBy: { position: "asc" } });
  } catch {
    return [];
  }
  return rows.map((r) => ({ id: String(r.id), slot: Number(r.position), code: String(r.code), name: String(r.name), source: r.source === "partner" ? "partner" : r.source === "subject" ? "subject" : "custom" }));
}

/** Dimenze řádku (dim1…dim6) jako prosté hodnoty. */
export const dimsOf = (r: RecordData): Dims => Object.fromEntries(DIM_SLOTS.map((n) => [dimField(n), (r[dimField(n)] as string) || null]));
/** odkaz účtu / protiúčtu řádku deníku podle druhu */
export const LINE_REF_FIELDS: Record<string, { main: string; offset: string }> = {
  ledger: { main: "accountId", offset: "offsetAccountId" },
  customer: { main: "customerId", offset: "offsetCustomerId" },
  vendor: { main: "vendorId", offset: "offsetVendorId" },
  bank: { main: "bankAccountId", offset: "offsetBankAccountId" },
  cash: { main: "cashDeskId", offset: "offsetCashDeskId" },
};

/**
 * Výchozí dimenze účtu řádku podle druhu: účet hlavní knihy, odběratel / dodavatel (dimenze partnera),
 * bankovní účet a pokladna (dimenze jejich účtu hlavní knihy). `notAllowed` = účet dimenzi zakazuje.
 */
export async function defaultDimsOf(data: DataApi, type: unknown, refId: unknown): Promise<{ dims: Dims; notAllowed: Set<string> }> {
  const out = { dims: {} as Dims, notAllowed: new Set<string>() };
  if (!type || !refId) return out;
  const get = async (obj: string, id: unknown) => {
    try {
      return id ? await data.get(obj, String(id)) : null;
    } catch {
      return null; // modul vypnutý
    }
  };
  const t = String(type);
  let src: RecordData | null = null;
  let acc: RecordData | null = null;
  if (t === "ledger") acc = src = await get("gl.account", refId);
  else if (t === "customer") src = await get("ar.customer", refId);
  else if (t === "vendor") src = await get("ap.vendor", refId);
  else if (t === "bank") acc = src = await get("gl.account", (await get("bank.account", refId))?.glAccountId);
  else if (t === "cash") acc = src = await get("gl.account", (await get("cash.desk", refId))?.accountId);
  for (const n of DIM_SLOTS) {
    const f = dimField(n);
    if (acc?.[`dim${n}Req`] === "notAllowed") out.notAllowed.add(f);
    else if (src?.[f]) out.dims[f] = String(src[f]);
  }
  // dimenze se zdrojem Partner: hodnota = číslo odběratele / dodavatele řádku (vidět už v deníku, ne až v zápisech)
  if ((t === "customer" || t === "vendor") && src?.accountNum)
    for (const d of await activeDimensions(data).catch(() => [] as DimDef[])) {
      const f = dimField(d.slot);
      if (d.source === "partner" && !out.dims[f]) out.dims[f] = String(src.accountNum);
    }
  return out;
}

/** dimenze protiúčtu řádku deníku (offsetDim1…6); prázdné = jako účet */
export const offsetDimsOf = (r: RecordData): Dims => {
  const own = Object.fromEntries(DIM_SLOTS.map((n) => [dimField(n), (r[`offsetDim${n}`] as string) || null])) as Dims;
  return Object.values(own).some(Boolean) ? own : dimsOf(r);
};

/** Nastavení dimenzí pro účet podle pravidel (nejdelší shoda začátku čísla). */
export async function requirementsFor(data: DataApi, accountNum: string, dims?: DimDef[]): Promise<Record<string, string>> {
  const defs = dims ?? (await activeDimensions(data));
  const rules = await data.find("gl.dimensionRule", {}, { take: 5000 });
  const out: Record<string, string> = {};
  for (const n of DIM_SLOTS) {
    const d = defs.find((x) => x.slot === n);
    const best = d
      ? rules
          .filter((r) => r.dimensionId === d.id && accountNum.startsWith(String(r.accountMask)))
          .sort((a, b) => String(b.accountMask).length - String(a.accountMask).length)[0]
      : undefined;
    out[reqField(n)] = (best?.requirement as string) ?? "optional";
  }
  return out;
}

/** Propíše pravidla do všech účtů firmy. Vrací počet změněných účtů. */
export async function applyDimensionRules(data: DataApi): Promise<number> {
  const defs = await activeDimensions(data);
  let n = 0;
  for (const acc of await data.find("gl.account", {}, { take: 10000 })) {
    const req = await requirementsFor(data, String(acc.accountNum), defs);
    if (Object.entries(req).some(([k, v]) => acc[k] !== v)) {
      await data.update("gl.account", String(acc.id), req);
      n++;
    }
  }
  return n;
}

/**
 * Kontrola a úprava dimenzí řádku účtování.
 * - partner se doplní z dokladu (když ho účet nezakazuje)
 * - ruční zápis: nepovolená dimenze s hodnotou = chyba; doklad modulu ji vynechá
 * - povinná bez hodnoty = chyba; hodnota musí existovat
 */
export async function resolveDims(
  data: DataApi,
  account: RecordData,
  dims: Dims,
  opts: { manual: boolean; partner?: string | null; defs?: DimDef[]; known?: Map<string, boolean> },
): Promise<Dims> {
  const defs = opts.defs ?? (await activeDimensions(data));
  const out: Dims = {};
  const acc = `${account.accountNum} ${account.name}`;
  for (const n of DIM_SLOTS) {
    const f = dimField(n);
    const d = defs.find((x) => x.slot === n);
    let v = dims[f] ? String(dims[f]).trim().toUpperCase() : null;
    if (!d) {
      out[f] = null;
      continue;
    }
    const req = String(account[reqField(n)] ?? "optional");
    if (!v && d.source === "partner" && opts.partner && req !== "notAllowed") v = opts.partner;
    if (req === "notAllowed" && v) {
      if (opts.manual) throw new UserError("@GL:DimNotAllowed", { dim: d.name, account: acc });
      v = null;
    }
    if (req === "mandatory" && !v) throw new UserError("@GL:DimMandatory", { dim: d.name, account: acc });
    // hodnoty celého dokladu ověřuje `knownDimValues` jedním dotazem na dimenzi; jinak dotaz za hodnotu
    if (v) {
      const known = opts.known?.get(`${d.slot}|${v}`);
      if (!(known ?? (await dimValueExists(data, d, v)))) throw new UserError("@GL:DimValueUnknown", { dim: d.name, value: v });
    }
    out[f] = v;
  }
  return out;
}

/**
 * Existence hodnot dimenzí pro celý doklad: jeden dotaz na dimenzi, ne na řádek (zaúčtování stovek
 * řádků se jinak ptá za každý řádek znovu). Klíč mapy je „pořadí|HODNOTA“.
 */
export async function knownDimValues(data: DataApi, defs: DimDef[], lines: Dims[], partner?: string | null): Promise<Map<string, boolean>> {
  const map = new Map<string, boolean>();
  for (const d of defs) {
    const f = dimField(d.slot);
    const codes = [...new Set([...lines.map((l) => (l[f] ? String(l[f]).trim().toUpperCase() : "")), d.source === "partner" && partner ? String(partner).trim().toUpperCase() : ""].filter(Boolean))];
    if (!codes.length) continue;
    const have = new Set<string>();
    if (d.source !== "partner") {
      for (const r of await data.find("gl.dimensionValue", { dimensionId: d.id, code: { in: codes }, blocked: false }, { take: 1000 })) have.add(String(r.code));
    } else {
      for (const obj of ["ar.customer", "ap.vendor"]) {
        try {
          for (const r of await data.find(obj, { accountNum: { in: codes } }, { take: 1000 })) have.add(String(r.accountNum));
        } catch {
          /* modul není zapnutý */
        }
      }
    }
    for (const c of codes) map.set(`${d.slot}|${c}`, have.has(c));
  }
  return map;
}

async function dimValueExists(data: DataApi, d: DimDef, v: string): Promise<boolean> {
  if (d.source !== "partner") return (await data.find("gl.dimensionValue", { dimensionId: d.id, code: v, blocked: false }, { take: 1 })).length > 0;
  for (const obj of ["ar.customer", "ap.vendor"]) {
    try {
      if ((await data.find(obj, { accountNum: v }, { take: 1 })).length) return true;
    } catch {
      /* modul není zapnutý */
    }
  }
  return false;
}

/** Hodnota dimenze pro subjekt adresáře (založí, pokud chybí) a výchozí na jeho partnerech. */
async function subjectValue(data: DataApi, dim: RecordData, subject: RecordData): Promise<string> {
  const [have] = await data.find("gl.dimensionValue", { dimensionId: dim.id, subjectId: subject.id }, { take: 1 });
  let code = have ? String(have.code) : "";
  if (!have) {
    // další volné číslo (přeskočí ručně založené kódy)
    let n = Number(dim.nextValue ?? 1) || 1;
    const fmt = (x: number) => `${String(dim.valuePrefix ?? "")}${String(x).padStart(Number(dim.valueDigits ?? 5) || 1, "0")}`;
    while ((await data.find("gl.dimensionValue", { dimensionId: dim.id, code: fmt(n) }, { take: 1 })).length) n++;
    code = fmt(n);
    await data.create("gl.dimensionValue", { dimensionId: dim.id, code, name: String(subject.name).slice(0, 120), subjectId: subject.id });
    await data.update("gl.dimension", String(dim.id), { nextValue: n + 1 });
  }
  // dodavatel, odběratel a zaměstnanec subjektu bez hodnoty ji dostanou jako výchozí
  const f = dimField(Number(dim.position));
  for (const obj of ["ap.vendor", "ar.customer", "hr.employee"]) {
    try {
      for (const p of await data.find(obj, { subjectId: subject.id }, { take: 5 })) if (!p[f]) await data.update(obj, String(p.id), { [f]: code });
    } catch {
      /* modul není zapnutý */
    }
  }
  return code;
}

/**
 * Nový dodavatel / odběratel / zaměstnanec: výchozí dimenze ze subjektu adresáře.
 *
 * Dimenze „z adresáře“ (source subject) doplní hodnotu toho subjektu — číslo partnera.
 * U ostatních dimenzí se zdědí, co je na subjektu vyplněné v jeho výchozích dimenzích:
 * středisko se tak zadá jednou v adresáři a karty ho dostanou samy. Ručně zadaná hodnota
 * má přednost a dědí se jen při založení — pozdější změna v adresáři karty nepřepisuje.
 */
async function partnerDefaults(data: DataApi, d: RecordData, isNew: boolean) {
  if (!isNew || !d.subjectId) return;
  const dims = await data.find("gl.dimension", { active: true }, { take: 6 });
  const subject = dims.some((x) => x.source !== "subject") ? await data.get("gab.subject", String(d.subjectId)) : null;
  for (const dim of dims) {
    const f = dimField(Number(dim.position));
    if (d[f]) continue;
    if (dim.source === "subject") {
      const [v] = await data.find("gl.dimensionValue", { dimensionId: dim.id, subjectId: d.subjectId }, { take: 1 });
      if (v) d[f] = v.code;
    } else if (subject?.[f]) d[f] = subject[f];
  }
}

export const dimensionHandlers: Record<string, ObjectHandlers> = {
  "gl.dimensionRule": {
    beforeSave(_ctx, d) {
      if (!/^\d{1,6}$/.test(String(d.accountMask ?? ""))) return { accountMask: "@GL:DimMaskHelp" };
    },
    // pravidla se hned propíšou do účtů (i nově založených — viz gl.account)
    async afterSave(ctx) {
      await applyDimensionRules(ctx.data);
    },
    async afterDelete(ctx) {
      await applyDimensionRules(ctx.data);
    },
  },
  "gl.dimension": {
    async beforeSave(ctx, d, isNew) {
      if (!(Number(d.position) >= 1 && Number(d.position) <= 6)) return { position: "@GL:DimPosition" };
      if ((await ctx.data.find("gl.dimension", { position: Number(d.position) }, { take: 2 })).some((x) => String(x.id) !== String(d.id ?? ""))) return { position: "@GL:DimPositionTaken" };
      // jiná pozice: hodnoty na kartách, dokladech a zápisech jdou s dimenzí (dim3 → dim1), jinak by zůstaly ve skrytém poli
      const before = isNew ? null : await ctx.data.get("gl.dimension", String(d.id));
      if (before && Number(before.position) !== Number(d.position) && ctx.data.moveField) {
        const [a, b] = [Number(before.position), Number(d.position)];
        await ctx.data.moveField(`dim${a}`, `dim${b}`);
        await ctx.data.moveField(`offsetDim${a}`, `offsetDim${b}`);
        ctx.data.defer?.("gl.dimensionRules", async () => void (await applyDimensionRules(ctx.data)));
      }
    },
    actions: {
      /** hodnoty pro subjekty adresáře, které ještě žádnou nemají, a výchozí na jejich partnerech */
      async createSubjectValues(ctx, dim) {
        for (const s of await ctx.data.find("gab.subject", {}, { take: 100000, orderBy: { name: "asc" } })) await subjectValue(ctx.data, dim, s);
      },
    },
  },
  "gab.subject": {
    // nový subjekt → hodnota v každé dimenzi „z adresáře“; přejmenování → název hodnoty
    async afterSave(ctx, d, isNew) {
      // firma jen s Adresářem (bez hlavní knihy) dimenze nemá
      if (ctx.modules && !ctx.modules.has("gl")) return;
      for (const dim of await ctx.data.find("gl.dimension", { source: "subject", active: true }, { take: 6 })) {
        if (isNew) await subjectValue(ctx.data, dim, d);
        else
          for (const v of await ctx.data.find("gl.dimensionValue", { dimensionId: dim.id, subjectId: d.id }, { take: 1 }))
            if (v.name !== d.name) await ctx.data.update("gl.dimensionValue", String(v.id), { name: d.name });
      }
    },
    // smazání subjektu: jeho hodnoty dimenzí z adresáře pryč (zápisy drží kód hodnoty jako text)
    async beforeDelete(ctx, d) {
      if (ctx.modules && !ctx.modules.has("gl")) return;
      for (const v of await ctx.data.find("gl.dimensionValue", { subjectId: d.id }, { take: 20 })) await ctx.data.remove("gl.dimensionValue", String(v.id));
    },
  },
  "ap.vendor": { beforeSave: (ctx, d, isNew) => partnerDefaults(ctx.data, d, isNew) },
  "ar.customer": { beforeSave: (ctx, d, isNew) => partnerDefaults(ctx.data, d, isNew) },
  "hr.employee": { beforeSave: (ctx, d, isNew) => partnerDefaults(ctx.data, d, isNew) },
  "gl.dimensionValue": {
    beforeSave(_ctx, d) {
      if (d.code) d.code = String(d.code).trim().toUpperCase();
    },
  },
};

/** Dávka: propsat pravidla dimenzí do účtů (např. po importu účtového rozvrhu). */
export const dimensionJobs: JobDef[] = [
  {
    id: "gl.dimensionRules",
    label: "@GL:JobDimensionRules",
    default: { recurrence: "days", every: 1, at: "02:00" },
    async run(ctx) {
      return ctx.t("@GL:DimRulesApplied", { n: String(await applyDimensionRules(ctx.data)) });
    },
  },
];
