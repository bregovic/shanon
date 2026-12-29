/**
 * Poslat vyúčtování akce (akce `gab.event:sendSettlement`, mimo transakci): každému účastníkovi s podílem nebo
 * výdajem e-mail zvlášť — výdaje akce, jeho podíl, zaplaceno, rozdíl; doplatek s QR platbou (obrázek ze stránky
 * pozvánky) na účet organizace s jeho variabilním symbolem a tlačítko na stránku pozvánky s vyúčtováním.
 * Z akce `gab.eventAttendee:sendSettlement` jen vybraným účastníkům (`onlyAtt`) — ostatním se nic nepošle.
 */
import "server-only";
import { createHash } from "node:crypto";
import QRCode from "qrcode";
import type { PrismaClient } from "@/generated/prisma/client";
import { UserError, type ActionOutcome, type RecordData } from "@/core/module";
import { toCents } from "@/core/money";
import { representativesOf, rsvpPath } from "@/modules/gab/attendees";
import { nameList, noMailSubjects } from "@/modules/gab/comm-channels";
import { settlementReport, type SettlementReport } from "@/modules/gab/settle-journal";
import { accountingCurrencyId } from "@/modules/gl/posting";
import { inTenant, type Ctx } from "./data";
import { getT } from "./i18n";
import { sendMailRecord } from "./mail-list";
import { publicUrl } from "./system-mail";

const money = (v: string, cur: string, lang: string) => `${Number(v).toLocaleString(lang === "en" ? "en-GB" : "cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
const day = (d: string, lang: string) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString(lang === "en" ? "en-GB" : "cs-CZ", { day: "numeric", month: "numeric" }) : "");

export async function sendEventSettlement(ctx: Ctx, id: string, client?: PrismaClient, onlyAtt?: ReadonlySet<string>): Promise<ActionOutcome | undefined> {
  if (!ctx.modules.has("int")) throw new UserError("@GAB:EventInviteNoMail");
  const lang = ctx.lang ?? "cs";
  const t = await getT(lang, ctx.tenantId);
  // vyúčtování všech adresátů najednou (jedna transakce), pak koncept e-mailu
  const prep = await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const ev = await api.get("gab.event", id);
      if (!ev) throw new UserError("@SYS:NotFound");
      if (!ev.settledAt) throw new UserError("@GAB:SettlementNotReady");
      const base = await accountingCurrencyId(api, ctx.companyId ?? null);
      const cur = String((base ? await api.get("sys.currency", base) : null)?.code ?? "CZK");
      const all = (await api.find("gab.eventAttendee", { eventId: id }, { take: 5000 })).filter(
        (a) => a.token && (!onlyAtt || onlyAtt.has(String(a.id))) && (toCents(a.expShare ?? 0) !== BigInt(0) || toCents(a.expPaid ?? 0) !== BigInt(0)),
      );
      // komu psát: kontaktní osoba (rodič) místo účastníka — jeden e-mail pak nese podíly víc účastníků
      const rep = await representativesOf(api, all);
      // adresát se způsobem komunikace bez e-mailu (WhatsApp, pošta) zprávu nedostane
      const off = await noMailSubjects(api, [...rep.values()].map((r) => r.subjectId));
      const skipped = all.filter((a) => off.has(rep.get(String(a.id))?.subjectId ?? "")).map((a) => String(a.name || a.email || ""));
      const att = all.filter((a) => (rep.get(String(a.id))?.email ?? "").includes("@") && !off.has(rep.get(String(a.id))?.subjectId ?? ""));
      if (!att.length && skipped.length) throw new UserError("@GAB:CommSettleOnly", { names: nameList(skipped) });
      if (!att.length) throw new UserError("@GAB:SettlementNoRecipients");
      const byEmail = new Map<string, { a: RecordData; r: SettlementReport }[]>();
      for (const a of att) {
        const email = rep.get(String(a.id))!.email;
        byEmail.set(email, [...(byEmail.get(email) ?? []), { a, r: await settlementReport(api, ev, a, cur) }]);
      }
      const title = String(ev.title ?? "");
      const mail = await api.create("int.mail", {
        subject: t("@GAB:SettlementSubject", { title }).slice(0, 250),
        body: t("@GAB:SettlementIntro", { title }),
        mailTo: [...byEmail.keys()].reduce((acc, e) => (acc.length + e.length + 2 > 500 ? acc : acc ? `${acc}; ${e}` : e), ""),
        status: "draft",
        reference: title.slice(0, 200),
        sourceObject: "gab.event",
        sourceId: id,
      } as RecordData);
      return { title, byEmail, mailId: String(mail.id), skipped };
    },
    client,
  );
  const base = publicUrl();
  // QR platby jako obrázky vložené v těle zprávy (`cid:`), ne odkazy na server: zpráva tak zůstane platná i po
  // přepočtu nebo zrušení vyúčtování (odkaz `/img/qr-<id převodu>` po přepočtu ukazuje do prázdna) a obrázek se
  // ukáže i bez načítání z internetu. `cid` = otisk platebního řetězce, takže stejná platba = jeden obrázek.
  const cidOf = (qr: string) => `qr${createHash("sha1").update(qr).digest("hex").slice(0, 16)}`;
  const png = new Map<string, string>();
  for (const list of prep.byEmail.values())
    for (const { r } of list)
      for (const qr of [r.qr, r.group?.qr, ...r.transfers.filter((x) => x.pay).map((x) => x.qr)].filter((x): x is string => !!x))
        if (!png.has(cidOf(qr))) png.set(cidOf(qr), (await QRCode.toBuffer(qr, { margin: 1, width: 300 })).toString("base64"));
  /** vyúčtování jednoho účastníka (bez úvodní věty — ta je ve zprávě jednou); `pay` = i platební část */
  const blockFor = (a: RecordData, r: SettlementReport, pay = true) => {
    const u = `${base}${rsvpPath(ctx.tenantId, String(a.token))}`;
    const bal = Number(r.balance);
    const m = (v: string) => money(v, r.currency, lang);
    return [
      [t("@GAB:SettlementTotal", { v: m(r.total) }), t("@GAB:SettlementShare", { v: m(r.share) }), t("@GAB:SettlementPaid", { v: m(r.paid) })].join("\n"),
      ...(r.mutual && r.transfers.length && pay
        ? // vzájemné platby: každý převod zvlášť, kdo platí, má QR na účet příjemce
          r.transfers.map((x) =>
            [
              x.pay ? t("@GAB:SettlementPayTo", { v: m(x.amount), name: x.name, account: x.account ?? t("@GAB:SettlementNoAccount") }) : t("@GAB:SettlementFrom", { v: m(x.amount), name: x.name }),
              ...(x.pay && x.qr ? [`![QR](cid:${cidOf(x.qr)})`] : []),
            ].join("\n\n"),
          )
        : !pay
          ? // zastoupení: částka za celou rodinu je v souhrnu pod oddíly, tady jen rozdíl bez výzvy k platbě
            [bal < 0 ? t("@GAB:SettlementOweShort", { v: m(String(-bal)) }) : bal > 0 ? t("@GAB:SettlementBack", { v: m(r.balance) }) : t("@GAB:SettlementEven")]
          : [
              bal < 0
                ? t("@GAB:SettlementOwe", { v: m(String(-bal)), account: r.account ?? "–", vs: r.vs ?? "–" })
                : bal > 0
                  ? t("@GAB:SettlementBack", { v: m(r.balance) })
                  : t("@GAB:SettlementEven"),
              ...(bal < 0 && r.qr ? [`![QR](cid:${cidOf(r.qr)})`] : []),
            ]),
      ...(r.mutual && r.transfers.some((x) => !x.pay) && !r.myAccount ? [t("@GAB:SettlementGiveAccount")] : []),
      // jen výdaje, které se ho týkají: u každého jeho podíl, u vlastního výdaje poznámka, že ho zaplatil
      `${t("@GAB:SettlementExpenses")}\n${r.expenses
        .map(
          (e) =>
            `${day(e.date, lang)} ${e.description}${e.payer ? ` (${e.payer})` : ""}: ${m(e.amount)}` +
            (e.mine ? ` · ${t("@GAB:SettlementMyShare", { v: m(e.mine) })}` : "") +
            (e.paidByMe ? ` · ${t("@GAB:SettlementPaidByMe")}` : ""),
        )
        .join("\n")}`,
      `[${t("@GAB:SettlementOpen")}](${u})`,
    ].join("\n\n");
  };
  const bodyFor = (email: string) => {
    const list = prep.byEmail.get(email);
    if (!list?.length) return undefined;
    const intro = t("@GAB:SettlementIntro", { title: prep.title });
    if (list.length === 1) return [intro, blockFor(list[0].a, list[0].r)].join("\n\n");
    // kontaktní osoba za víc účastníků: úvod jednou, oddíl za každého a nakonec jedna platba za všechny
    const g = list.find(({ r }) => r.group)?.r;
    const gbal = g ? Number(g.group!.balance) : 0;
    const m = (v: string) => money(v, list[0].r.currency, lang);
    const souhrn = !g
      ? []
      : g.mutual
      ? // vzájemně: převody má celá rodina společné (platí plátce), proto jednou pod oddíly
        g.transfers.map((x) =>
          [
            x.pay ? t("@GAB:SettlementPayTo", { v: m(x.amount), name: x.name, account: x.account ?? t("@GAB:SettlementNoAccount") }) : t("@GAB:SettlementFrom", { v: m(x.amount), name: x.name }),
            ...(x.pay && x.qr ? [`![QR](cid:${cidOf(x.qr)})`] : []),
          ].join("\n\n"),
        )
      : [
          gbal < 0
            ? t("@GAB:SettlementGroupOwe", { v: m(String(-gbal)), account: g.account ?? "–", vs: g.vs ?? "–" })
            : gbal > 0
              ? t("@GAB:SettlementGroupBack", { v: m(g.group!.balance) })
              : t("@GAB:SettlementEven"),
          ...(gbal < 0 && g.group!.qr ? [`![QR](cid:${cidOf(g.group!.qr)})`] : []),
        ];
    return [
      intro,
      t("@GAB:SettlementForOthers", { n: String(list.length) }),
      ...list.map(({ a, r }) => `**${String(a.name ?? "")}**\n\n${blockFor(a, r, false)}`),
      ...souhrn,
    ].join("\n\n");
  };
  const emails = [...prep.byEmail.keys()];
  // obrázky ke zprávě: jen ty, na které se její tělo opravdu odkazuje
  const inlineFor = (email: string) => {
    const body = bodyFor(email) ?? "";
    return [...png].filter(([cid]) => body.includes(`cid:${cid}`)).map(([cid, data]) => ({ cid, mime: "image/png", data }));
  };
  const r = await sendMailRecord(ctx, prep.mailId, client, { separately: true, extra: emails, bodyFor, inlineFor, only: new Set(emails) });
  await inTenant(
    ctx,
    async (s) => {
      const api = s.sys().api();
      const sent = (await api.find("int.mail", { parentId: prep.mailId, status: "sent" }, { take: 5000 })).length;
      if (sent) await api.update("gab.event", id, { settlementSentAt: new Date().toISOString() });
    },
    client,
  );
  return prep.skipped.length ? { ...r, message: [r?.message, t("@GAB:CommSettleSkipped", { names: nameList(prep.skipped) })].filter(Boolean).join(" ") } : r;
}

/** Poslat vyúčtování jednomu účastníkovi (akce nad účastníky, i nad vybranými): e-mail jde jeho zástupci. */
export async function sendAttendeeSettlement(ctx: Ctx, attendeeId: string, client?: PrismaClient): Promise<ActionOutcome | undefined> {
  const eventId = await inTenant(
    ctx,
    async (s) => {
      const a = await s.sys().api().get("gab.eventAttendee", attendeeId);
      if (!a?.eventId) throw new UserError("@SYS:NotFound");
      return String(a.eventId);
    },
    client,
  );
  return sendEventSettlement(ctx, eventId, client, new Set([attendeeId]));
}
