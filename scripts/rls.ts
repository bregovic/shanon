/**
 * Row Level Security pro všechny tabulky objektů. Idempotentní, spouští se
 * po každé migraci (npm run db:deploy).
 *
 * Aplikace přistupuje k datům objektů vždy v transakci s
 *   SET LOCAL ROLE shanon_app; set_config('app.tenant_id', …, true)
 * (src/server/db.ts). Role shanon_app není vlastník tabulek ani superuser,
 * takže na ni politiky platí — ani chyba v kódu nevrátí data jiného tenanta.
 */
import "dotenv/config";
import { Client } from "pg";
import { registry } from "../src/registry";

export const APP_ROLE = "shanon_app";

export function rlsStatements(): string[] {
  const tables = [...[...registry.objects.values()].map((o) => o.table), "sys_audit", "sys_docuref", "sys_file_blob"];
  const sql: string[] = [
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
         CREATE ROLE ${APP_ROLE} NOLOGIN;
       END IF;
     END $$;`,
    `GRANT USAGE ON SCHEMA public TO ${APP_ROLE};`,
    // jedinečné klíče napříč tenanty (veřejné zkratky adres) — bez RLS, kód mění jen klíče svého tenanta
    `GRANT SELECT, INSERT, UPDATE, DELETE ON "sys_global_key" TO ${APP_ROLE};`,
    // moduly po firmách — bez RLS (čte se i před výběrem tenanta při přihlášení), kód filtruje tenant_id
    `GRANT SELECT, INSERT, UPDATE, DELETE ON "sys_company_module" TO ${APP_ROLE};`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON "sys_company_extension" TO ${APP_ROLE};`,
    // uživatelé: jen čtení neškodných sloupců (pole typu uživatel, jména), nikdy heslo / PIN; jen vlastní tenant.
    // RLS bez FORCE — přihlášení (vlastník tabulky) čte dál bez omezení.
    `REVOKE ALL ON "sys_user" FROM ${APP_ROLE};`,
    `GRANT SELECT (id, tenant_id, name, email, active, role) ON "sys_user" TO ${APP_ROLE};`,
    `ALTER TABLE "sys_user" ENABLE ROW LEVEL SECURITY;`,
    `DROP POLICY IF EXISTS tenant_isolation ON "sys_user";`,
    `CREATE POLICY tenant_isolation ON "sys_user" FOR SELECT TO ${APP_ROLE}
       USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);`,
  ];
  for (const t of tables) {
    sql.push(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON "${t}" TO ${APP_ROLE};`,
      `ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`,
      `ALTER TABLE "${t}" FORCE ROW LEVEL SECURITY;`,
      `DROP POLICY IF EXISTS tenant_isolation ON "${t}";`,
      `CREATE POLICY tenant_isolation ON "${t}"
         USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
         WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);`,
    );
  }
  return sql;
}

async function main() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    for (const s of rlsStatements()) await client.query(s);
    await client.query("COMMIT");
    console.log(`RLS: ${registry.objects.size + 3} tabulek`);
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
