/**
 * Komunikace záznamu: které e-maily o něm odešly, komu, kdy a s jakým výsledkem — u každého záznamu
 * stejně jako Přílohy a Historie změn, bez čehokoli v definici objektu.
 *
 * Zdroj je protokol odchozí pošty (`sys.mailLog`, `sourceObject` + `sourceId`): zapisuje se do něj každé
 * odeslání firemní i systémové pošty včetně stavu doručení z Resendu, takže je vidět i zpráva, která se
 * vrátila jako nedoručitelná. Pouhý koncept, který nikdo neodeslal, tu proto není.
 *
 * Poslat znovu potřebuje složenou zprávu, a tu drží `int.mail`. Hromadné rozeslání zakládá jednu zprávu
 * za adresáta (`parentId`, odkaz na záznam zděděný od hromadné zprávy), takže doposlat jde jednotlivci —
 * třeba vyúčtování akce jednomu člověku, který ho nedostal.
 *
 * Právo = právo číst záznam, kterého se zpráva týká (stejné pravidlo jako u příloh).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type RecordData } from "@/core/module";
import { can } from "@/core/security";
import { getObject, inTenant, type Ctx } from "./data";
import { sendMail } from "./mail";

export interface RecordMail {
  /** id zprávy v protokolu pošty */
  id: string;
  sentAt: string | null;
  to: string;
  /** testovací prostředí: kam zpráva doopravdy šla (jinak prázdné) */
  actualTo: string | null;
  subject: string;
  /** sent | test | failed | notConfigured */
  status: string;
  /** stav doručení z Resendu, u SMTP a testu prázdný */
  delivery: string | null;
  error: string | null;
  sentBy: string | null;
  /** id zprávy v `int.mail`, kterou jde poslat znovu; prázdné = nelze (systémová pošta) */
  resendId: string | null;
}

/** Zprávy odeslané o záznamu, od nejnovější. */
export async function recordMails(ctx: Ctx, objectId: string, recordId: string, client?: PrismaClient): Promise<RecordMail[]> {
  const def = getObject(objectId);
  if (!can(ctx.perms, def.id, "read")) throw new UserError("@SYS:NoAccess");
  return await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      if (!(await api.get(objectId, recordId))) throw new UserError("@SYS:NotFound");
      const rows = await api.find("sys.mailLog", { sourceObject: objectId, sourceId: recordId }, { take: 500 });
      if (!rows.length) return [];
      // zprávy k doposlání: jedním dotazem za celý záznam, ne za řádek protokolu
      const mails = await api.find("int.mail", { sourceObject: objectId, sourceId: recordId }, { take: 1000 });
      const resendable = new Map(mails.filter((m) => m.mailTo).map((m) => [String(m.mailTo).toLowerCase(), String(m.id)]));
      const userName = new Map((ctx.users ?? []).map((u) => [u.id, u.name]));
      const entry = (m: RecordData): RecordMail => ({
        id: String(m.id),
        sentAt: m.sentAt ? String(m.sentAt) : null,
        to: String(m.mailTo ?? ""),
        actualTo: m.actualTo ? String(m.actualTo) : null,
        subject: String(m.subject ?? ""),
        status: String(m.status ?? ""),
        delivery: m.delivery ? String(m.delivery) : null,
        error: m.error ? String(m.error) : null,
        sentBy: m.userId ? (userName.get(String(m.userId)) ?? null) : null,
        resendId: resendable.get(String(m.mailTo ?? "").toLowerCase()) ?? null,
      });
      return rows.sort((a, b) => String(b.sentAt ?? "").localeCompare(String(a.sentAt ?? ""))).map(entry);
    },
    client,
  );
}

/**
 * Poslat znovu: odeslanou zprávu nelze odeslat podruhé (`sendMail` ji odmítne), takže vznikne její kopie
 * jako nový koncept včetně příloh a odešle se ta. Původní zpráva v protokolu zůstane, aby bylo pořád vidět,
 * co a kdy odešlo poprvé. Síť běží mimo transakci.
 */
export async function resendMail(ctx: Ctx, mailId: string, client?: PrismaClient): Promise<{ to: string; test: boolean }> {
  const copyId = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const m = await api.get("int.mail", mailId);
      if (!m) throw new UserError("@SYS:NotFound");
      // právo se řídí záznamem, kterého se zpráva týká — ne agendou pošty
      if (!m.sourceObject || !can(ctx.perms, String(m.sourceObject), "read")) throw new UserError("@SYS:NoAccess");
      if (m.status === "draft") return mailId;
      const copy = await api.create("int.mail", {
        mailTo: m.mailTo,
        mailCc: m.mailCc,
        subject: m.subject,
        body: m.body,
        reference: m.reference,
        sourceObject: m.sourceObject,
        sourceId: m.sourceId,
        parentId: m.parentId,
        connectionId: m.connectionId,
        status: "draft",
      } as RecordData);
      await api.copyAttachments?.("int.mail", mailId, "int.mail", String(copy.id));
      return String(copy.id);
    },
    client,
  );
  const r = await sendMail(ctx, copyId, client);
  return { to: r.test ? (r.testTo ?? "") : r.to.join(", "), test: !!r.test };
}
