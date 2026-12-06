/**
 * Založení subjektu z veřejného registru: české IČO (nebo DIČ CZ + 8 číslic)
 * z ARES, zahraniční DIČ z VIES (registr plátců DPH v EU). Obě služby jdou
 * přes napojení v Integraci (log, vypnutí). Volitelně hned dodavatel a odběratel.
 */
import { UserError, type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";
import { withService } from "@/modules/int/services";
import { aresByIco, fillFromAres } from "./ares";
import { checkSubjectVat } from "./vat-registry";
import { ibanFor } from "@/core/print";

export interface RegistryHit {
  source: "ares" | "vies";
  name: string;
  regNo: string | null;
  vatId: string | null;
  person: boolean;
  street: string | null;
  /** ARES: ulice a čísla zvlášť (údaje organizace) */
  streetName?: string | null;
  houseNo?: string | null;
  orientNo?: string | null;
  city: string | null;
  zipCode: string | null;
  country: string;
  /** ARES: spisová značka ve veřejném rejstříku („C 94735/MSPH“) */
  fileRef?: string | null;
  /** subjekt se stejným IČO / DIČ už v adresáři je */
  existingId: string | null;
}

const VIES = "https://ec.europa.eu/taxation_customs/vies/rest-api/ms";

/** VIES: platnost DIČ v EU, název a adresa (pokud je stát zveřejňuje). */
export async function viesLookup(cc: string, num: string, data?: DataApi): Promise<RecordData | null> {
  const call = async () => {
    const res = await fetch(`${VIES}/${cc}/vat/${encodeURIComponent(num)}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new UserError("@GAB:ViesUnavailable", { status: String(res.status) });
    const d = (await res.json()) as RecordData;
    if (d.userError && !["VALID", "INVALID"].includes(String(d.userError))) throw new UserError("@GAB:ViesUnavailable", { status: String(d.userError) });
    return d.isValid ? d : null;
  };
  return data ? withService(data, "vies", "vies.vat", call, (r) => (r ? `${cc}${num} ${r.name ?? ""}` : `${cc}${num}: neplatné`)) : call();
}

/** Rozpozná vstup a najde subjekt v ARES nebo VIES. */
export async function lookupRegistry(data: DataApi, query: string, target: "subject" | "company" = "subject"): Promise<RegistryHit | null> {
  const q = query.replace(/\s+/g, "").toUpperCase();
  const ico = /^\d{1,8}$/.test(q) ? q : /^CZ\d{8}$/.test(q) ? q.slice(2) : null;
  let hit: Omit<RegistryHit, "existingId"> | null = null;
  if (ico) {
    const a = await aresByIco(ico, data);
    if (a) hit = { source: "ares", name: a.name, regNo: a.ico, vatId: a.vatId, person: a.person, street: a.street, streetName: a.streetName, houseNo: a.houseNo, orientNo: a.orientNo, city: a.city, zipCode: a.zipCode, country: a.country, fileRef: a.fileRef ?? null };
  } else {
    const m = /^([A-Z]{2})([0-9A-Z+*.]{2,14})$/.exec(q);
    if (!m) throw new UserError("@GAB:LookupFormat");
    const cc = m[1] === "GR" ? "EL" : m[1];
    const v = await viesLookup(cc, m[2], data);
    if (v) {
      const lines = String(v.address ?? "")
        .split(/\n|,/)
        .map((x) => x.trim())
        .filter((x) => x && x !== "---");
      // poslední řádek bývá název státu (Slovensko) — bez číslic ho přeskočit
      if (lines.length > 1 && !/\d/.test(lines[lines.length - 1])) lines.pop();
      const last = lines.pop() ?? "";
      const zc = /^(\S*\d\S*)\s+(.+)$/.exec(last);
      const name = String(v.name ?? "").trim();
      hit = {
        source: "vies",
        name: name && name !== "---" ? name : `${m[1]}${m[2]}`,
        regNo: null,
        vatId: `${m[1]}${m[2]}`,
        person: false,
        street: lines.join(", ") || null,
        city: zc ? zc[2] : last || null,
        zipCode: zc ? zc[1] : null,
        country: m[1] === "EL" ? "GR" : m[1],
      };
    }
  }
  if (!hit) return null;
  // duplicita: v adresáři (subjekt), nebo mezi firmami (`target: "company"`)
  const obj = target === "company" ? "sys.company" : "gab.subject";
  let byReg: RecordData | undefined;
  let byVat: RecordData | undefined;
  try {
    [byReg] = hit.regNo ? await data.find(obj, { regNo: hit.regNo }, { take: 1 }) : [];
    [byVat] = !byReg && hit.vatId ? await data.find(obj, { vatId: hit.vatId }, { take: 1 }) : [];
  } catch {
    /* adresář není zapnutý */
  }
  return { ...hit, existingId: ((byReg ?? byVat)?.id as string) ?? null };
}

/** Dodavatel / odběratel subjektu (výchozí skupina, číslo z řady). */
/** členské státy EU (kódy DIČ; Řecko EL) */
const EU = new Set(["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "EL", "GR", "ES", "FI", "FR", "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK"]);

/**
 * Skupina DPH partnera ze země subjektu (stát z DIČ, jinak země): plátce z jiného státu EU → EU, odběratel z EU bez DIČ →
 * EUNP, mimo EU → ZAH; tuzemsko nic (skupina partnerů). Jen když skupina s tím kódem ve firmě je (výchozí sada daní).
 */
async function partnerTaxGroup(data: DataApi, subjectId: string, objectId: "ap.vendor" | "ar.customer"): Promise<string | null> {
  const s = await data.get("gab.subject", subjectId);
  const vat = String(s?.vatId ?? "").toUpperCase();
  const cc = (/^[A-Z]{2}/.test(vat) ? vat.slice(0, 2) : String(s?.country ?? "CZ").toUpperCase()) || "CZ";
  if (cc === "CZ") return null;
  // dodavatel – firma z EU: pořízení z EU i bez DIČ v adresáři (DIČ má, jen chybí); odběratel bez DIČ = osoba bez registrace
  const code = !EU.has(cc) ? "ZAH" : vat || (objectId === "ap.vendor" && s?.type !== "person") ? "EU" : objectId === "ar.customer" ? "EUNP" : null;
  if (!code) return null;
  try {
    const [g] = await data.find("tax.taxGroup", { code }, { take: 1 });
    return g ? String(g.id) : null;
  } catch {
    return null; // modul Daně ve firmě není
  }
}

export async function createPartner(data: DataApi, subjectId: string, objectId: "ap.vendor" | "ar.customer"): Promise<RecordData> {
  if ((await data.find(objectId, { subjectId }, { take: 1 })).length) throw new UserError("@GAB:PartnerExists");
  const [group] = await data.find(objectId === "ap.vendor" ? "ap.group" : "ar.group", {}, { take: 1 });
  if (!group) throw new UserError("@GAB:NoPartnerGroup");
  const taxGroupId = await partnerTaxGroup(data, subjectId, objectId);
  return data.create(objectId, { subjectId, groupId: group.id, ...(taxGroupId ? { taxGroupId } : {}) });
}

/** Údaje subjektu a sídlo z nálezu registru (aktualizace existujícího subjektu). */
async function updateSubjectFromHit(data: DataApi, id: string, hit: RegistryHit) {
  await data.update("gab.subject", id, { name: hit.name.slice(0, 120), type: hit.person ? "person" : "organization", regNo: hit.regNo, vatId: hit.vatId, country: hit.country });
  if (hit.city || hit.street) {
    const [addr] = await data.find("gab.address", { subjectId: id, kind: "registered" }, { take: 1 });
    const values = { subjectId: id, kind: "registered", street: hit.street, city: hit.city, zipCode: hit.zipCode, country: hit.country };
    if (addr) await data.update("gab.address", String(addr.id), values);
    else await data.create("gab.address", values);
  }
}

/**
 * Založí subjekt z nálezu v registru (a sídlo), případně dodavatele a odběratele.
 * Subjekt už v adresáři je → údaje se z registru aktualizují (a doplní účty z registru DPH).
 */
export async function createFromRegistry(data: DataApi, query: string, opts: { vendor?: boolean; customer?: boolean }): Promise<string> {
  const hit = await lookupRegistry(data, query);
  if (!hit) throw new UserError("@GAB:AresNotFound", { query });
  if (hit.existingId) {
    await updateSubjectFromHit(data, hit.existingId, hit);
    if (hit.vatId && /^CZ/i.test(String(hit.vatId))) {
      await checkSubjectVat(data, hit.existingId).catch(() => null);
    }
    if (opts.vendor && !(await data.find("ap.vendor", { subjectId: hit.existingId }, { take: 1 })).length) await createPartner(data, hit.existingId, "ap.vendor");
    if (opts.customer && !(await data.find("ar.customer", { subjectId: hit.existingId }, { take: 1 })).length) await createPartner(data, hit.existingId, "ar.customer");
    return hit.existingId;
  }
  const s = await data.create("gab.subject", {
    name: hit.name.slice(0, 120),
    type: hit.person ? "person" : "organization",
    regNo: hit.regNo,
    vatId: hit.vatId,
    country: hit.country,
  });
  if (hit.city || hit.street) {
    await data.create("gab.address", { subjectId: s.id, kind: "registered", street: hit.street, city: hit.city, zipCode: hit.zipCode, country: hit.country });
  }
  // plátce DPH: spolehlivost a zveřejněné účty
  if (hit.vatId && /^CZ/i.test(String(hit.vatId))) {
    await checkSubjectVat(data, String(s.id)).catch(() => null);
  }
  if (opts.vendor) await createPartner(data, String(s.id), "ap.vendor");
  if (opts.customer) await createPartner(data, String(s.id), "ar.customer");
  return String(s.id);
}

// obsluha akcí subjektu (tady, ne v ares.ts: ares ← registry-lookup, ne naopak)
/** Vytvořit dodavatele / odběratele ze záznamu adresáře. */
const partnerActions: ObjectHandlers["actions"] = {
  createVendor: async (ctx, s) => void (await createPartner(ctx.data, String(s.id), "ap.vendor")),
  createCustomer: async (ctx, s) => void (await createPartner(ctx.data, String(s.id), "ar.customer")),
};

/** Příznak Dodavatel / Odběratel na subjektu: chybějící kartu založí (formulář i import adresáře). */
async function ensurePartners(ctx: Parameters<NonNullable<ObjectHandlers["afterSave"]>>[0], d: RecordData) {
  const id = String(d.id);
  for (const [flag, objectId, mod] of [["isVendor", "ap.vendor", "ap"], ["isCustomer", "ar.customer", "ar"]] as const) {
    if (!d[flag] || (ctx.modules && !ctx.modules.has(mod))) continue;
    if (!(await ctx.data.find(objectId, { subjectId: id }, { take: 1 })).length) await createPartner(ctx.data, id, objectId);
  }
}

/** Karta založená / smazaná jinou cestou (akce, import partnerů, registr) → příznak na subjektu sedí s tím, co existuje. */
const partnerFlag = (flag: "isVendor" | "isCustomer", objectId: string): ObjectHandlers => ({
  async afterSave(ctx, d, isNew) {
    if (!isNew || !d.subjectId) return;
    const s = await ctx.data.get("gab.subject", String(d.subjectId));
    if (s && !s[flag]) await ctx.data.update("gab.subject", String(s.id), { [flag]: true });
  },
  async afterDelete(ctx, d) {
    if (!d.subjectId || (await ctx.data.find(objectId, { subjectId: d.subjectId }, { take: 1 })).length) return;
    const s = await ctx.data.get("gab.subject", String(d.subjectId));
    if (s?.[flag]) await ctx.data.update("gab.subject", String(s.id), { [flag]: false });
  },
});

export const aresHandlers: Record<string, ObjectHandlers> = {
  "ap.vendor": partnerFlag("isVendor", "ap.vendor"),
  "ar.customer": partnerFlag("isCustomer", "ar.customer"),
  "gab.bankAccount": {
    async beforeSave(ctx, d) {
      if (!d.accountNum && !d.iban) return { accountNum: "@GAB:AccountRequired" };
      // české číslo účtu → IBAN (dopočítá se sám, při změně čísla znovu)
      d.iban = ibanFor(d, d.id ? await ctx.data.get("gab.bankAccount", String(d.id)) : null);
    },
  },
  "gab.subject": {
    async afterSave(ctx, d) {
      await ensurePartners(ctx, d);
    },
    actions: {
      async ares(ctx, subj) {
        await fillFromAres(ctx.data, String(subj.id));
      },
      async vatCheck(ctx, subj) {
        await checkSubjectVat(ctx.data, String(subj.id));
      },
      ...partnerActions,
    },
  },
};
