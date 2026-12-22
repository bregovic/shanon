/**
 * Odeslání e-mailu z Odeslané pošty (akce Odeslat). S distribučním seznamem (`int.mail.listId`, gab.mailingList,
 * bez odhlášených členů) dostane každý adresát vlastní zprávu: řádky Adresáti (`parentId`) se založí, odešlou
 * jednotlivě a hromadná zpráva je Odeslaná, až když odešly všechny. Opakované Odeslat pošle jen neodeslané.
 * Bez seznamu obyčejné `sendMail`.
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type ActionOutcome, type RecordData } from "@/core/module";
import { parseAddresses, type InlineImage } from "@/modules/int/mail";
import { inTenant, type Ctx } from "./data";
import { getT } from "./i18n";
import { sendMail } from "./mail";
import { listEmails } from "./share-mail";

/** nejvýš tolik adresátů jedné hromadné zprávy */
export const LIST_MAX = 300;

/**
 * `separately` = každému adresátovi z Komu zvlášť i bez rozesílacího seznamu (pozvánky z kalendáře);
 * `extra` = další adresáti mimo pole Komu (ruční účastníci akce – Komu má jen 500 znaků);
 * `bodyFor` = vlastní text pro adresáta (odkazy na odpověď s jeho klíčem), jinak text hromadné zprávy.
 */
export async function sendMailRecord(ctx: Ctx, id: string, client?: PrismaClient, opts: { separately?: boolean; extra?: string[]; bodyFor?: (email: string) => string | undefined; inlineFor?: (email: string) => InlineImage[]; only?: Set<string> } = {}): Promise<ActionOutcome | undefined> {
  const m = await inTenant(ctx, (s) => s.sys().api().get("int.mail", id), client);
  if (!m) throw new UserError("@SYS:NotFound");
  if (!m.listId && !opts.separately) {
    await sendMail(ctx, id, client);
    return undefined;
  }
  if (m.status === "sent") throw new UserError("@SYS:Locked");
  if (String(m.mailCc ?? "").trim()) throw new UserError("@INT:MailListCc");
  const list = m.listId ? await listEmails(ctx, String(m.listId)) : { emails: [] as string[] };
  // `only` = jen tito adresáti (pozvánka: komu ještě neodešla)
  const emails = [...new Set([...parseAddresses(m.mailTo).map((x) => x.toLowerCase()), ...list.emails, ...(opts.extra ?? []).map((x) => x.toLowerCase())])].filter((x) => !opts.only || opts.only.has(x));
  if (!emails.length) throw new UserError("@INT:MailNoRecipient");
  if (emails.length > LIST_MAX) throw new UserError("@INT:MailListTooMany", { n: String(emails.length), max: String(LIST_MAX) });

  // řádky Adresáti: chybějící založit (text podle hromadné zprávy), neodeslané odeslat
  const pending = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const have = await api.find("int.mail", { parentId: id }, { take: LIST_MAX + 50 });
      const byEmail = new Map(have.map((r) => [String(r.mailTo).toLowerCase(), r]));
      const out: [string, string][] = [];
      for (const email of emails) {
        const r = byEmail.get(email);
        if (r?.status === "sent") continue;
        const data = { mailTo: email, subject: m.subject, body: opts.bodyFor?.(email) ?? m.body, reference: m.reference || m.subject, sourceObject: m.sourceObject, sourceId: m.sourceId, connectionId: m.connectionId } as RecordData;
        const mailId = r ? (await api.update("int.mail", String(r.id), data), String(r.id)) : String((await api.create("int.mail", { ...data, status: "draft", parentId: id } as RecordData)).id);
        // obrázky vložené v těle (QR platby): patří ke zprávě, ne k údajům záznamu, proto rovnou do `ext`
        // (pole rozšíření tudy nechodí) — uložené zůstanou i pro opakované odeslání konceptu
        const inline = opts.inlineFor?.(email) ?? [];
        if (inline.length) await s.tx.intMail.update({ where: { id: mailId }, data: { ext: { inline: inline.map((i) => ({ ...i })) } } });
        out.push([email, mailId]);
      }
      return out;
    },
    client,
  );

  const t = await getT(ctx.lang ?? "cs", ctx.tenantId);
  const failed: string[] = [];
  for (const [i, [email, mailId]] of pending.entries()) {
    try {
      // testovací prostředí: přihlášenému uživateli jen první zpráva jako ukázka, ostatní jen do protokolu
      await sendMail(ctx, mailId, client, { quietTest: i > 0 });
    } catch (e) {
      failed.push(`${email} (${e instanceof UserError ? t(e.label, e.params) : e instanceof Error ? e.message : String(e)})`);
    }
  }
  const total = emails.length;
  await inTenant(
    ctx,
    (s) =>
      s.sys().api().update(
        "int.mail",
        id,
        failed.length
          ? { error: t("@INT:MailListPartial", { sent: String(total - failed.length), total: String(total), failed: failed.slice(0, 5).join(", ") }).slice(0, 250) }
          : { status: "sent", sentAt: new Date().toISOString(), error: null },
      ),
    client,
  );
  if (failed.length) throw new UserError("@INT:MailListPartial", { sent: String(total - failed.length), total: String(total), failed: failed.slice(0, 5).join(", ") });
  return { message: t("@INT:MailListSent", { n: String(total) }) };
}
