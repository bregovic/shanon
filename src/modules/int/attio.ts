/**
 * CRM Attio (napojení druhu API, ovladač `attio`, směr IN): jen čtení přes REST API v2.
 * Bez databáze — volá ho test napojení (`drivers.ts`) a dávka stažení kontaktů (`src/server/crm-pull.ts`).
 */
import { UserError, type RecordData } from "@/core/module";

const BASE = "https://api.attio.com/v2";
const PAGE = 500;
const MAX_PAGES = 60;

type Entry = Record<string, unknown>;
export type AttioRecord = { id?: { record_id?: string }; values?: Record<string, Entry[] | undefined> };

/** údaje osoby z CRM pro kartu adresáře */
export type CrmPerson = { recordId: string; key: string | null; name: string; email: string | null; phone: string | null };

async function call(token: string, path: string, init: RequestInit = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new UserError("@INT:CrmFailed", { reason: e instanceof Error ? e.message : String(e) });
  }
  const body = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new UserError("@INT:CrmFailed", { reason: `HTTP ${res.status} ${body.message ?? ""}`.trim() });
  return body;
}

/** test napojení: název pracovního prostoru, ke kterému klíč patří */
export async function attioWorkspace(token: string): Promise<string> {
  const r = (await call(token, "/self")) as { workspace_name?: string; active?: boolean };
  if (r.active === false) throw new UserError("@INT:CrmFailed", { reason: "token inactive" });
  return String(r.workspace_name ?? "?");
}

/**
 * Záznamy objektu: volitelně jen s vyplněným klíčovým atributem a jen změněné od `since`
 * (atribut času změny — `updated_at` Attio filtrovat neumí). Filtr běží na serveru Attia.
 */
export async function attioQuery(
  token: string,
  opts: { object: string; keyAttr?: string | null; onlyWithKey?: boolean; changedAttr?: string | null; since?: Date | null; conditions?: CrmCondition[]; limit?: number },
): Promise<AttioRecord[]> {
  const parts: RecordData[] = (opts.conditions ?? []).map(attioCondition);
  // číselný klíč (HX App ID): „vyplněno“ = ≥ 0
  if (opts.onlyWithKey && opts.keyAttr) parts.push({ [opts.keyAttr]: { $gte: 0 } });
  if (opts.since && opts.changedAttr) parts.push({ [opts.changedAttr]: { $gte: opts.since.toISOString() } });
  const filter = parts.length === 0 ? null : parts.length === 1 ? parts[0] : { $and: parts };
  const out: AttioRecord[] = [];
  const size = Math.min(opts.limit ?? PAGE, PAGE);
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = (await call(token, `/objects/${encodeURIComponent(opts.object)}/records/query`, {
      method: "POST",
      body: JSON.stringify({
        limit: size,
        offset: page * size,
        sorts: [{ attribute: opts.changedAttr && opts.since ? opts.changedAttr : "created_at", direction: "asc" }],
        ...(filter ? { filter } : {}),
      }),
    })) as { data?: AttioRecord[] };
    const batch = Array.isArray(r.data) ? r.data : [];
    out.push(...batch);
    if (batch.length < size || (opts.limit && out.length >= opts.limit)) break;
  }
  return out;
}

/** podmínka napojení (řádek `int.crmFilter`) */
export type CrmCondition = { attribute: string; op: string; value?: string | null };

/** hodnota podmínky: číslo a true/false jako typ, jinak text */
function typed(v: string | null | undefined): unknown {
  const s = String(v ?? "").trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === "true" || s === "false") return s === "true";
  return s;
}

/** podmínka → filtr Attia (atribut s tečkou = vlastnost hodnoty: name.last_name, primary_location.locality) */
export function attioCondition(c: CrmCondition): RecordData {
  const [attr, prop] = c.attribute.trim().split(".", 2);
  const v = typed(c.value);
  const wrap = (cond: unknown): RecordData => ({ [attr]: prop ? { [prop]: cond } : cond });
  switch (c.op) {
    case "ne":
      return { $not: wrap({ $eq: v }) };
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return wrap({ [`$${c.op}`]: v });
    case "contains":
      return wrap({ $contains: String(v) });
    case "startsWith":
      return wrap({ $starts_with: String(v) });
    case "filled":
      return wrap({ $not_empty: true });
    case "empty":
      return { $not: wrap({ $not_empty: true }) };
    default:
      return wrap({ $eq: v });
  }
}

/**
 * Záznam → plochá tabulka pro mapování: atribut = text první hodnoty (volba / stav = název, odkaz = id záznamu),
 * atribut.vlastnost = jednotlivé vlastnosti hodnoty (name.first_name, primary_location.locality).
 */
export function attioFlat(rec: AttioRecord): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slug, arr] of Object.entries(rec.values ?? {})) {
    const e = arr?.[0];
    if (!e) continue;
    const titled = (e.option as { title?: string } | undefined)?.title ?? (e.status as { title?: string } | undefined)?.title;
    const main = titled ?? e.value ?? e.full_name ?? e.email_address ?? e.phone_number ?? e.domain ?? e.target_record_id ?? e.line_1;
    if (main != null && typeof main !== "object") out[slug] = String(main);
    for (const [k, v] of Object.entries(e)) if (v != null && typeof v !== "object" && !k.startsWith("active_") && k !== "attribute_type") out[`${slug}.${k}`] = String(v);
  }
  return out;
}

const first = (rec: AttioRecord, slug: string): Entry | undefined => rec.values?.[slug]?.[0];
const text = (x: unknown) => (x != null && String(x).trim() !== "" ? String(x).trim() : null);

/** osoba Attia → údaje karty adresáře (standardní atributy name, email_addresses, phone_numbers + klíčový atribut) */
export function attioPerson(rec: AttioRecord, keyAttr: string | null): CrmPerson | null {
  const recordId = rec.id?.record_id;
  if (!recordId) return null;
  const n = first(rec, "name");
  const name = text(n?.full_name) ?? [text(n?.first_name), text(n?.last_name)].filter(Boolean).join(" ");
  const email = text(first(rec, "email_addresses")?.email_address);
  const phone = text(first(rec, "phone_numbers")?.phone_number) ?? text(first(rec, "phone_numbers")?.original_phone_number);
  const k = keyAttr ? first(rec, keyAttr) : undefined;
  const key = text(k?.value ?? (k?.option as { title?: string } | undefined)?.title);
  return { recordId, key, name: name || email || recordId, email: email?.toLowerCase() ?? null, phone };
}
