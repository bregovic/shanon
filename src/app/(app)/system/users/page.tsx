import { notFound } from "next/navigation";
import { UsersView } from "@/components/users-view";
import { isAnyAdmin, requireSession } from "@/server/auth";
import { inTenant } from "@/server/data";
import { prisma } from "@/server/db";
import { getT } from "@/server/i18n";

export const metadata = { title: "Uživatelé" };

export default async function UsersPage() {
  const s = await requireSession();
  if (!isAnyAdmin(s)) notFound();
  const t = await getT(s.lang, s.ctx.tenantId);
  const scope = new Set(s.adminCompanyIds);
  const [all, roles, companies] = await Promise.all([
    prisma.sysUser.findMany({
      where: { tenantId: s.ctx.tenantId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, firstName: true, lastName: true, email: true, role: true, active: true, lang: true, companies: true, invitedAt: true, passwordSetAt: true },
    }),
    inTenant(s.ctx, (sess) => sess.sys().find("sys.role", {}, 1000)),
    inTenant(s.ctx, (sess) => sess.sys().find("sys.company", {}, 1000)),
  ]);
  // správce firmy vidí jen uživatele svých firem (a ne superuživatele)
  const users = s.superUser ? all : all.filter((u) => u.role !== "admin" && u.companies.some((a) => scope.has(a.companyId)));
  const companyCode = new Map(companies.map((c) => [String(c.id), String(c.code)]));

  return (
    <UsersView
      crumbs={[{ label: t("@SYS:Module"), href: "/sys" }, { label: t("@SYS:Users") }]}
      canSuper={s.superUser}
      users={users.map((u) => ({
        id: u.id,
        name: u.name,
        // starší účty bez rozdělení: jméno = první slovo, příjmení = zbytek
        firstName: u.firstName,
        lastName: u.lastName || (u.firstName ? "" : u.name),
        email: u.email,
        superUser: u.role === "admin",
        active: u.active,
        lang: u.lang,
        companies: u.companies.map((a) => ({ companyId: a.companyId, admin: a.admin, roleIds: a.roleIds })),
        companyCodes: u.companies.map((a) => `${companyCode.get(a.companyId) ?? "?"}${a.admin ? " ★" : ""}`).join(", "),
        invited: !!u.invitedAt && !u.passwordSetAt,
      }))}
      companies={companies.filter((c) => scope.has(String(c.id))).map((c) => ({ id: String(c.id), label: `${c.code} · ${c.name}` }))}
      roles={roles.map((r) => ({ id: String(r.id), label: `${r.code} · ${r.name}` }))}
      labels={{
        new: t("@SYS:New"),
        edit: t("@SYS:Edit"),
        save: t("@SYS:Save"),
        cancel: t("@SYS:Cancel"),
        close: t("@SYS:Close"),
        name: t("@SYS:Name"),
        firstName: t("@SYS:FirstName"),
        lastName: t("@SYS:LastName"),
        email: t("@SYS:LoginEmail"),
        newPassword: t("@SYS:Password"),
        superUser: t("@SYS:SuperUser"),
        active: t("@SYS:Active"),
        lang: t("@SYS:Language"),
        roles: t("@SYS:Roles"),
        companies: t("@SYS:Companies"),
        userCompanies: t("@SYS:UserCompanies"),
        access: t("@SYS:CompanyAccess"),
        companyAdmin: t("@SYS:CompanyAdmin"),
        companyAdd: t("@SYS:UserCompanyAdd"),
        companyRemove: t("@SYS:UserCompanyRemove"),
        companyNone: t("@SYS:UserCompanyNone"),
        rolesNone: t("@SYS:UserCompanyRolesNone"),
        password: t("@SYS:ResetPassword"),
        passwordHelp: t("@SYS:PasswordHelp"),
        user: t("@SYS:User"),
        general: t("@SYS:General"),
        delete: t("@SYS:DeleteUser"),
        deleteConfirm: t("@SYS:DeleteUserConfirm"),
        sendInvite: t("@SYS:SendInvite"),
        sendInviteHint: t("@SYS:SendInviteHint"),
        inviteConfirm: t("@SYS:InviteConfirm"),
        inviteYes: t("@SYS:InviteYes"),
        inviteNo: t("@SYS:InviteNo"),
        inviteAgain: t("@SYS:InviteAgain"),
        resetPassword: t("@SYS:ResetPasswordMail"),
        resetConfirm: t("@SYS:ResetPasswordConfirm"),
        inviteSent: t("@SYS:InviteSent"),
        resetSent: t("@SYS:ResetSent"),
        mailNotConfigured: t("@SYS:MailNotConfigured"),
        invited: t("@SYS:UserInvited"),
      }}
    />
  );
}
