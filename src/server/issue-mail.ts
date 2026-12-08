/**
 * E-mail zadavateli požadavku (dávka `qa.issueMail`, mimo transakci): požadavek přešel do stavu K vyzkoušení (UAT)
 * nebo Hotovo → `qa.issue.mailPending`. Příjemci = autoři námětů požadavku (`qa.feedback.authorUserId`) a uživatel,
 * jehož jméno nebo e-mail je v Zadal. Kopie z PRODu (zrcadlo na TESTu) se neposílají.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { prisma } from "./db";
import { inTenant, type Ctx } from "./data";
import { getT } from "./i18n";
import { issueMail } from "./mail-templates";
import { envUrls, publicUrl, sendSystemMail, systemMailConfigured } from "./system-mail";
import { objectHref } from "@/lib/meta";

export async function sendIssueMails(ctx: Ctx, client: PrismaClient = prisma): Promise<string> {
  if (!systemMailConfigured()) return "";
  const work = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const issues = (await api.find("qa.issue", { mailPending: { in: ["uat", "done"] } }, { take: 50 })).filter((r) => !r.mirrored);
      if (!issues.length) return [];
      const ids = issues.map((r) => String(r.id));
      const fbs = await api.find("qa.feedback", { issueId: { in: ids } }, { take: 500 });
      const userIds = [...new Set(fbs.map((f) => f.authorUserId).filter(Boolean).map(String))];
      const names = [...new Set(issues.map((r) => String(r.reportedBy ?? "").trim()).filter(Boolean))];
      const users = await s.tx.sysUser.findMany({
        where: { tenantId: ctx.tenantId, active: true, OR: [{ id: { in: userIds } }, { name: { in: names } }, { email: { in: names } }] },
        select: { id: true, name: true, email: true },
      });
      // odeslání zabere hned (dvojí běh dávky nepošle dvakrát); selhání pošty se jen zapíše do výsledku dávky
      for (const r of issues) await api.update("qa.issue", String(r.id), { mailPending: null });
      return issues.map((r) => {
        const reporter = String(r.reportedBy ?? "").trim();
        const authors = fbs.filter((f) => f.issueId === r.id).map((f) => String(f.authorUserId ?? ""));
        const to = users.filter((u) => authors.includes(u.id) || (reporter && (u.name === reporter || u.email === reporter))).map((u) => u.email);
        return { id: String(r.id), num: String(r.issueNum), title: String(r.title ?? ""), testPath: String(r.testPath ?? "").trim(), kind: r.mailPending === "done" ? ("done" as const) : ("uat" as const), to: [...new Set(to.filter(Boolean))] };
      });
    },
    client,
  );
  if (!work.length) return "";
  const t = await getT("cs", ctx.tenantId);
  const out: string[] = [];
  for (const w of work) {
    if (!w.to.length) continue;
    // K vyzkoušení = na TESTu (požadavek tam má stejné id, kopie z PRODu); bez adresy TESTu toto prostředí
    const base = w.kind === "uat" ? envUrls().test || publicUrl() : publicUrl();
    const path = w.testPath.startsWith("/") ? w.testPath : w.testPath ? `/${w.testPath}` : "";
    const mail = issueMail(t, { kind: w.kind, num: w.num, title: w.title, link: `${base}${objectHref("qa.issue", w.id)}`, tryLink: path ? `${base}${path}` : null });
    for (const to of w.to) {
      const ok = await sendSystemMail({ to, ...mail, log: { tenantId: ctx.tenantId, companyId: ctx.companyId, kind: "issue", sourceObject: "qa.issue", sourceId: w.id } }).catch(() => false);
      out.push(`${w.num} → ${to}${ok ? "" : " (!)"}`);
    }
  }
  return out.join(", ");
}
