/**
 * Žádost o přístup do aplikace Portál: podání z přihlašovací stránky (bez přihlášení, limit z adresy, opakovaná žádost
 * se stejným e-mailem upraví tu čekající) a schválení správcem (založení v modulu, pak pozvánka — síť mimo transakci).
 */
import "server-only";
import { createHash } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type ActionOutcome } from "@/core/module";
import { EMAIL_PATTERN } from "@/core/edt";
import { createFromRegistration, regAccount } from "@/modules/int/registration";
import { createWorkItem } from "@/modules/wf/work";
import { inTenant, type Ctx } from "./data";
import { prisma } from "./db";
import { getT } from "./i18n";
import { inviteToPortal } from "./portal-app";
import { appPortalToken, loadPortal } from "./supplier-portal";

export interface RegistrationInput {
  kind: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  regNo: string;
  companyName: string;
  street: string;
  city: string;
  zipCode: string;
  bankAccount: string;
  note: string;
}

// brzda: žádosti z jedné adresy za hodinu (na instanci)
const hits = new Map<string, number[]>();
function tooMany(key: string, max: number) {
  const now = Date.now();
  const h = (hits.get(key) ?? []).filter((x) => x > now - 3_600_000);
  h.push(now);
  hits.set(key, h);
  return h.length > max;
}

const cut = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

/** Podání žádosti. Vrací null při úspěchu, jinak label chyby. */
export async function submitRegistration(tenantCode: string, portalId: string, input: RegistrationInput, ip: string, client: PrismaClient = prisma): Promise<string | null> {
  const t = await client.sysTenant.findUnique({ where: { code: tenantCode.toLowerCase() } });
  const token = t && /^[0-9a-f-]{36}$/i.test(portalId) ? await appPortalToken(t.id, portalId, client) : null;
  const l = t && token ? await loadPortal(t.id, token, client) : null;
  const p = l?.portal;
  if (!l || !p || p.appRegistration !== true) return "@INT:AppError";
  if (tooMany(createHash("sha256").update(`${t!.id}|${ip}`).digest("hex"), 5)) return "@INT:AppRegRate";
  const kind = input.kind === "vendor" ? "vendor" : "employee";
  if ((kind === "vendor" && !p.appVendors) || (kind === "employee" && !p.appEmployees)) return "@INT:AppError";
  const email = cut(input.email, 120).toLowerCase();
  const d = {
    portalId: p.id,
    kind,
    firstName: cut(input.firstName, 60),
    lastName: cut(input.lastName, 60),
    email,
    phone: cut(input.phone, 30) || null,
    regNo: cut(input.regNo, 12).replace(/\s/g, "") || null,
    companyName: cut(input.companyName, 120) || null,
    street: cut(input.street, 120) || null,
    city: cut(input.city, 120) || null,
    zipCode: cut(input.zipCode, 10) || null,
    bankAccount: cut(input.bankAccount, 60) || null,
    note: cut(input.note, 1000) || null,
  };
  if (!d.firstName || !d.lastName || !EMAIL_PATTERN.test(email) || (kind === "vendor" && !d.regNo)) return "@INT:AppRegMissing";
  if (regAccount(d.bankAccount) === false) return "@INT:AppRegBadAccount";
  const tr = await getT("cs", l.ctx.tenantId);
  await inTenant(
    l.ctx,
    async (s) => {
      const api = s.sys().api();
      // čekající žádost se stejným e-mailem se jen upraví (žádné duplicity)
      const [old] = await api.find("int.portalRegistration", { email, status: "new" }, { take: 1 });
      const rec = old ? await api.update("int.portalRegistration", String(old.id), d) : await api.create("int.portalRegistration", d);
      await createWorkItem(api, {
        title: tr("@INT:RegTask", { name: `${d.firstName} ${d.lastName}` }),
        kind: "approval",
        // zpráva žadatele do popisu úkolu (vidět hned v Mých úkolech)
        description: d.note,
        assignedTo: (p.responsible as string) ?? null,
        ref: { object: "int.portalRegistration", id: String(rec.id), title: String(rec.name ?? "") },
        sourceKey: `int.portalRegistration:${rec.id}`,
      });
    },
    client,
  );
  return null;
}

/** Schválit a pozvat (akce mimo transakci): založení v jedné transakci, pak pozvánka. */
export async function approveRegistration(ctx: Ctx, id: string, client: PrismaClient = prisma): Promise<ActionOutcome> {
  const t = await getT(ctx.lang ?? "cs", ctx.tenantId);
  const made = await inTenant(ctx, (s) => createFromRegistration(s.sys().api(), id, ctx.userId), client);
  const reg = (await inTenant(ctx, (s) => s.sys().api().get("int.portalRegistration", id), client))!;
  try {
    await inviteToPortal(ctx, made.object, made.id, client);
  } catch (e) {
    return { message: t("@INT:RegApprovedNoMail", { error: e instanceof UserError ? t(e.label, e.params) : String((e as Error).message ?? e) }), open: { object: made.object, id: made.id } };
  }
  return { message: t("@INT:RegApproved2", { email: String(reg.email) }), open: { object: made.object, id: made.id } };
}
