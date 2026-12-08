/**
 * Zpráva vývoje (`qa.devReport`) e-mailem superuživatelům organizace — akce „Odeslat e-mailem“ mimo transakci
 * (noční vývojový agent ji zakládá a odesílá přes REST API). Odkaz vede na zprávu v aplikaci.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError } from "@/core/module";
import { prisma } from "./db";
import { getRecord, inTenant, type Ctx } from "./data";
import { getT } from "./i18n";
import { devReportMail } from "./mail-templates";
import { publicUrl, sendSystemMail } from "./system-mail";
import { objectHref } from "@/lib/meta";

export async function sendDevReport(ctx: Ctx, id: string, client: PrismaClient = prisma): Promise<{ message: string }> {
  const r = await getRecord(ctx, "qa.devReport", id, client);
  if (!r) throw new UserError("@SYS:NotFound");
  // superuživatelé organizace (role admin) — aplikační role čte ze sys_user jen e-mail, jméno, roli
  const admins = await inTenant(ctx, (s) => s.tx.sysUser.findMany({ where: { tenantId: ctx.tenantId, role: "admin", active: true }, select: { email: true } }), client);
  const to = [...new Set(admins.map((a) => a.email).filter(Boolean))];
  if (!to.length) throw new UserError("@QA:DevNoRecipients");
  const t = await getT("cs", ctx.tenantId);
  const date = String(r.runDate ?? "").slice(0, 10);
  const mail = devReportMail(t, {
    title: String(r.title ?? ""),
    date: date ? new Date(`${date}T12:00:00Z`).toLocaleDateString("cs-CZ") : "",
    summary: String(r.summary ?? ""),
    questions: String(r.questions ?? ""),
    link: `${publicUrl()}${objectHref("qa.devReport", id)}`,
  });
  for (const email of to) await sendSystemMail({ to: email, ...mail, log: { tenantId: ctx.tenantId, companyId: ctx.companyId, userId: ctx.userId, kind: "devReport", sourceObject: "qa.devReport", sourceId: id } });
  await inTenant(ctx, (s) => s.sys().save("qa.devReport", id, { sentAt: new Date().toISOString() }, { system: true }), client);
  return { message: `${t("@QA:SentAt")}: ${to.length}` };
}
