/**
 * CRM Attio (napojení druhu „crm“, ovladač `attio`): jen čtení přes REST API v2.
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
  opts: { object: string; keyAttr?: string | null; onlyWithKey?: boolean; changedAttr?: string | null; since?: Date | null },
): Promise<AttioRecord[]> {
  const parts: RecordData[] = [];
  // číselný klíč (HX App ID): „vyplněno“ = ≥ 0
  if (opts.onlyWithKey && opts.keyAttr) parts.push({ [opts.keyAttr]: { $gte: 0 } });
  if (opts.since && opts.changedAttr) parts.push({ [opts.changedAttr]: { $gte: opts.since.toISOString() } });
  const filter = parts.length === 0 ? null : parts.length === 1 ? parts[0] : { $and: parts };
  const out: AttioRecord[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = (await call(token, `/objects/${encodeURIComponent(opts.object)}/records/query`, {
      method: "POST",
      body: JSON.stringify({
        limit: PAGE,
        offset: page * PAGE,
        sorts: [{ attribute: opts.changedAttr && opts.since ? opts.changedAttr : "created_at", direction: "asc" }],
        ...(filter ? { filter } : {}),
      }),
    })) as { data?: AttioRecord[] };
    const batch = Array.isArray(r.data) ? r.data : [];
    out.push(...batch);
    if (batch.length < PAGE) break;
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
