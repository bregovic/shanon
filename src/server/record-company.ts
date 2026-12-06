/**
 * Odkaz na záznam jiné firmy (upozornění, úkol, e-mail): ve které firmě záznam je. Detail záznamu podle toho přepne
 * aktuální firmu, když do ní uživatel smí — jinak by se záznam „nenašel“.
 */
import "server-only";
import { registry } from "@/registry";
import { withTenant } from "./db";
import type { AppSession } from "./auth";

/** Firma záznamu objektu s rozsahem firmy, kterou uživatel má (a není aktuální); jinak null. Jeden dotaz podle id. */
export async function otherCompanyOf(s: AppSession, objectId: string, id: string): Promise<string | null> {
  const def = registry.objects.get(objectId);
  if (!def || def.scope !== "company" || !/^[0-9a-f-]{36}$/i.test(id) || !/^[a-z0-9_]+$/.test(def.table)) return null;
  const rows = await withTenant(s.ctx.tenantId, (tx) =>
    tx.$queryRawUnsafe<{ company_id: string }[]>(`SELECT company_id::text AS company_id FROM "${def.table}" WHERE id::text = $1 AND tenant_id::text = $2 LIMIT 1`, id, s.ctx.tenantId),
  ).catch(() => []);
  const owner = rows[0]?.company_id ?? null;
  return owner && owner !== s.ctx.companyId && s.companies.some((c) => c.id === owner) ? owner : null;
}
