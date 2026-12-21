/**
 * Akce a dávkové úlohy, které volají síť a proto běží mimo databázovou
 * transakci (`ObjectDef.actions[].outside`, `JobDef.outside`). Oprávnění
 * a podmínky akce ověří předem `runAction` v transakci; tady je jen práce.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type ActionOutcome } from "@/core/module";
import type { Ctx } from "./data";

type OutsideAction = (ctx: Ctx, id: string, client?: PrismaClient, input?: Record<string, unknown>) => Promise<unknown>;
const outcome = (r: unknown): ActionOutcome | undefined => (r && typeof r === "object" && ("open" in r || "message" in r) ? (r as ActionOutcome) : undefined);

const ACTIONS: Record<string, () => Promise<OutsideAction>> = {
  "int.document:extract": async () => (await import("./doc-import")).extractDocument,
  // Odeslat e-mailem: hned odeslat, když je příjemce; jinak otevřít koncept
  "ar.invoice:email": async () => (await import("./mail")).invoiceMailSend,
  "ar.advance:email": async () => (await import("./mail")).advanceMailSend,
  "pos.receipt:email": async () => (await import("./mail")).receiptMailSend,
  // s rozesílacím seznamem každému adresátovi zvlášť (řádky Adresáti)
  "int.mail:send": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./mail-list")).sendMailRecord(ctx, id, client),
  // nahlášená nesrovnalost: odpověď zákazníkovi e-mailem a dokončení úkolu
  "int.docFeedback:resolve": async () => (await import("./doc-feedback")).resolveFeedback,
  // pozvánka z kalendáře: .ics e-mailem každému pozvanému
  "gab.event:invite": async () => (await import("./calendar")).sendEventInvite,
  // vyúčtování akce každému účastníkovi (přehled výdajů, QR na doplatek)
  "gab.event:sendSettlement": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./event-settlement")).sendEventSettlement(ctx, id, client),
  // vyúčtování jen vybraným účastníkům (akce nad účastníky)
  "gab.eventAttendee:sendSettlement": async () => (await import("./event-settlement")).sendAttendeeSettlement,
  // zpráva vývoje (noční běh) superuživatelům organizace
  "qa.devReport:send": async () => (await import("./dev-report")).sendDevReport,
  // pozvánka do aplikace Portál (systémová pošta)
  "hr.employee:invite": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./portal-app")).inviteToPortal(ctx, "hr.employee", id, client),
  // žádost o přístup do Portálu: založit kartu / kontakt a poslat pozvánku
  "int.portalRegistration:approve": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./portal-registration")).approveRegistration(ctx, id, client),
  "int.portalContact:invite": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./portal-app")).inviteToPortal(ctx, "int.portalContact", id, client),
  // smazání firmy i s daty (superuživatel — sys.company je adminOnly, ověří runAction)
  // podání přiznání / kontrolního hlášení datovou schránkou (potvrzení opsáním období ověřilo UI a runAction)
  "tax.return:sendIsds": async () => (await import("./tax-isds")).sendReturnIsds,
  "tax.return:checkIsds": async () => (await import("./tax-isds")).checkReturnIsds,
  // vyčištění dat firmy podle druhů dat (jen testovací server — `testOnly`): náhled a smazání
  "sys.company:wipePreview": async () => async (ctx: Ctx, id: string, client?: PrismaClient, input?: Record<string, unknown>) => (await import("./company-wipe")).wipeCompanyAction(ctx, id, input, true, client),
  "sys.company:wipeData": async () => async (ctx: Ctx, id: string, client?: PrismaClient, input?: Record<string, unknown>) => (await import("./company-wipe")).wipeCompanyAction(ctx, id, input, false, client),
  "sys.company:deleteWithData": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./company-delete")).deleteCompanyWithData(ctx, id, client),
  // konfigurace firmy: pořízení balíčku, kontrola nanečisto a nasazení (velké čtení i zápis po agendách)
  "sys.companyConfig:capture": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./company-config")).captureConfigAction(ctx, id, client),
  "sys.companyConfig:check": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./company-config")).restoreConfigAction(ctx, id, true, client),
  "sys.companyConfig:restore": async () => async (ctx: Ctx, id: string, client?: PrismaClient) => (await import("./company-config")).restoreConfigAction(ctx, id, false, client),
};

const JOBS: Record<string, () => Promise<(ctx: Ctx, client?: PrismaClient) => Promise<string>>> = {
  "int.processDocuments": async () => (await import("./doc-import")).processPendingDocuments,
  "qa.devDispatch": async () => (await import("./dev-dispatch")).dispatchDevRequests,
  "qa.issueMail": async () => (await import("./issue-mail")).sendIssueMails,
  "qa.mirror": async () => (await import("./qa-mirror")).mirrorQa,
  "int.crmPull": async () => (await import("./crm-pull")).pullCrmContacts,
};

export async function runOutsideAction(ctx: Ctx, objectId: string, id: string, actionId: string, client?: PrismaClient, input?: Record<string, unknown>): Promise<ActionOutcome | undefined> {
  const load = ACTIONS[`${objectId}:${actionId}`];
  // Odeslat e-mailem podle definice objektu (ObjectDef.mail) — i objekty rozšíření
  if (!load && actionId === "email") {
    const { registry } = await import("@/registry");
    if (registry.objects.get(objectId)?.mail) return outcome(await (await import("./mail")).documentMailSend(ctx, objectId, id, client));
  }
  if (!load) throw new UserError("@SYS:InvalidValue");
  return outcome(await (await load())(ctx, id, client, input));
}

export async function runOutsideJob(ctx: Ctx, jobClass: string, client?: PrismaClient): Promise<string> {
  const load = JOBS[jobClass];
  if (!load) throw new UserError("@SYS:BatchUnknownClass");
  return (await load())(ctx, client);
}
