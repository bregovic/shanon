/**
 * Šablony systémových e-mailů: jedno rozvržení (logo, nadpis, text, tlačítko, bloky údajů, patička),
 * HTML s vloženými styly (poštovní programy neznají <style> ani CSS proměnné) + textová verze.
 * Texty jsou labely (`@SYS:Mail…`) v jazyce příjemce.
 */
import type { LabelRef } from "@/core/labels";
import { envUrls, publicUrl } from "./system-mail";

type T = (l: LabelRef, p?: Record<string, string>) => string;

interface Block {
  heading: string;
  /** řádky „popisek: hodnota“ (hodnota může být odkaz) */
  rows?: { label: string; value: string; href?: string; note?: string }[];
  text?: string;
  /** odrážky (✓) */
  items?: string[];
  link?: { label: string; href: string };
}

interface Layout {
  subject: string;
  title: string;
  intro: string[];
  button?: { label: string; href: string; note?: string };
  blocks: Block[];
  footer: string;
}

// barvy loga Shanonu (modrá), bez proměnných — e-mail je mimo aplikaci
const C = { brand: "#1f4e79", text: "#1f2328", muted: "#5f6b76", line: "#e3e8ee", bg: "#f4f6f8", box: "#f8fafc" };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function render(l: Layout): { subject: string; html: string; text: string } {
  const self = publicUrl();
  const a = (href: string, label: string) => `<a href="${esc(href)}" style="color:${C.brand};text-decoration:underline">${esc(label)}</a>`;
  const blocks = l.blocks
    .map(
      (b) => `
      <tr><td style="padding:18px 32px 0">
        <div style="font-size:13px;font-weight:700;letter-spacing:.02em;text-transform:none;color:${C.brand};margin:0 0 8px">${esc(b.heading)}</div>
        <div style="background:${C.box};border:1px solid ${C.line};border-radius:6px;padding:12px 14px;font-size:14px;line-height:1.55;color:${C.text}">
          ${(b.rows ?? [])
            .map(
              (r) =>
                `<div style="margin:2px 0"><span style="color:${C.muted}">${esc(r.label)}:</span> ${r.href ? a(r.href, r.value) : `<b>${esc(r.value)}</b>`}${r.note ? `<div style="color:${C.muted};font-size:12px;margin:0 0 6px">${esc(r.note)}</div>` : ""}</div>`,
            )
            .join("")}
          ${b.text ? `<div>${esc(b.text)}</div>` : ""}
          ${(b.items ?? []).map((i) => `<div style="margin:2px 0">✓ ${esc(i)}</div>`).join("")}
          ${b.link ? `<div style="margin-top:6px">${a(b.link.href, b.link.label)}</div>` : ""}
        </div>
      </td></tr>`,
    )
    .join("");
  const html = `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(l.subject)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};padding:24px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${C.line};border-radius:10px;overflow:hidden">
    <tr><td style="background:${C.brand};height:6px;font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td style="padding:24px 32px 0"><img src="${esc(self)}/logo.png" alt="Shanon" height="36" style="display:block;height:36px;border:0"></td></tr>
    <tr><td style="padding:16px 32px 0;font-size:22px;font-weight:700;color:${C.text}">${esc(l.title)}</td></tr>
    <tr><td style="padding:10px 32px 0;font-size:15px;line-height:1.6;color:${C.text}">${l.intro.map((p) => `<p style="margin:0 0 10px">${esc(p)}</p>`).join("")}</td></tr>
    ${
      l.button
        ? `<tr><td style="padding:8px 32px 0"><a href="${esc(l.button.href)}" style="display:inline-block;background:${C.brand};color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:6px">${esc(l.button.label)}</a>${
            l.button.note ? `<div style="font-size:12px;color:${C.muted};margin-top:8px">${esc(l.button.note)}</div>` : ""
          }</td></tr>`
        : ""
    }
    ${blocks}
    <tr><td style="padding:24px 32px 26px;font-size:12px;line-height:1.5;color:${C.muted}">${esc(l.footer)}</td></tr>
  </table>
</td></tr></table></body></html>`;
  const text = [
    l.title,
    "",
    ...l.intro,
    ...(l.button ? ["", `${l.button.label}: ${l.button.href}`, ...(l.button.note ? [l.button.note] : [])] : []),
    ...l.blocks.flatMap((b) => ["", b.heading.toUpperCase(), ...(b.rows ?? []).map((r) => `${r.label}: ${r.href ?? r.value}${r.note ? ` (${r.note})` : ""}`), ...(b.text ? [b.text] : []), ...(b.items ?? []).map((i) => `- ${i}`), ...(b.link ? [`${b.link.label}: ${b.link.href}`] : [])]),
    "",
    l.footer,
  ].join("\n");
  return { subject: l.subject, html, text };
}

/** společné bloky: prostředí, nápověda, zpětná vazba */
function commonBlocks(t: T, email: string): Block[] {
  const { prod, test } = envUrls();
  const self = publicUrl();
  return [
    {
      heading: t("@SYS:MailLoginHeading"),
      rows: [
        { label: t("@SYS:MailLoginName"), value: email },
        ...(prod || !test ? [{ label: t("@SYS:MailEnvProd"), value: (prod || self).replace(/^https?:\/\//, ""), href: prod || self, note: t("@SYS:MailEnvProdNote") }] : []),
        ...(test ? [{ label: t("@SYS:MailEnvTest"), value: test.replace(/^https?:\/\//, ""), href: test, note: t("@SYS:MailEnvTestNote") }] : []),
      ],
    },
    { heading: t("@SYS:MailHelpHeading"), text: t("@SYS:MailHelpText"), link: { label: t("@SYS:MailHelpCourse"), href: `${self}/help/ovladani` } },
    { heading: t("@SYS:MailFeedbackHeading"), text: t("@SYS:MailFeedbackText"), link: { label: t("@SYS:MailFeedbackLink"), href: `${self}/qa/feedback` } },
  ];
}

/** nejvýš tolik dalších firem se v pozvánce vyjmenuje; víc = jen počet */
const OTHERS_LISTED = 4;

export function inviteMail(t: T, p: { name: string; email: string; company: string; others?: string[]; inviter: string; link: string; days: number }) {
  const others = p.others ?? [];
  const more =
    others.length === 0
      ? []
      : others.length <= OTHERS_LISTED
        ? // tečka za větou, jen když ji nemá už název firmy („s.r.o.“)
          [`${t("@SYS:MailInviteOthers", { list: others.join(", ") })}${others[others.length - 1].endsWith(".") ? "" : "."}`]
        : [t("@SYS:MailInviteOthersCount", { n: String(others.length) })];
  return render({
    subject: t("@SYS:MailInviteSubject", { company: p.company }),
    title: t("@SYS:MailInviteTitle"),
    intro: [t("@SYS:MailHello", { name: p.name }), t("@SYS:MailInviteText", { company: p.company, inviter: p.inviter }), ...more],
    button: { label: t("@SYS:MailSetPassword"), href: p.link, note: t("@SYS:MailLinkValid", { days: String(p.days) }) },
    blocks: commonBlocks(t, p.email),
    footer: t("@SYS:MailFooter", { inviter: p.inviter }),
  });
}

export function resetMail(t: T, p: { name: string; email: string; inviter: string; link: string; days: number }) {
  return render({
    subject: t("@SYS:MailResetSubject"),
    title: t("@SYS:MailResetTitle"),
    intro: [t("@SYS:MailHello", { name: p.name }), t("@SYS:MailResetText", { inviter: p.inviter })],
    button: { label: t("@SYS:MailSetPassword"), href: p.link, note: t("@SYS:MailLinkValid", { days: String(p.days) }) },
    blocks: commonBlocks(t, p.email).slice(0, 1),
    footer: t("@SYS:MailResetFooter"),
  });
}

/** Žádost „Nemůžu se přihlásit“ správci: kdo, odkud a v jakém stavu je účet. */
export function loginHelpMail(t: T, p: { email: string; message: string; account: string; when: string }) {
  const self = publicUrl();
  return render({
    subject: t("@SYS:MailHelpReqSubject", { email: p.email }),
    title: t("@SYS:MailHelpReqTitle"),
    intro: [t("@SYS:MailHelpReqText", { email: p.email })],
    button: { label: t("@SYS:MailHelpReqOpen"), href: `${self}/system/users` },
    blocks: [
      {
        heading: t("@SYS:MailHelpReqDetail"),
        rows: [
          { label: t("@SYS:Email"), value: p.email },
          { label: t("@SYS:MailHelpReqAccount"), value: p.account },
          { label: t("@SYS:MailHelpReqEnv"), value: self.replace(/^https?:\/\//, ""), href: self },
          { label: t("@SYS:MailHelpReqWhen"), value: p.when },
        ],
        text: p.message || undefined,
      },
    ],
    footer: t("@SYS:MailHelpReqFooter"),
  });
}

/**
 * Pozvánka do aplikace Portál. Zaměstnanec: nastavení hesla (přihlašuje se osobním číslem);
 * dodavatel: odkaz rovnou přihlásí, příště stačí zadat e-mail a přijde nový odkaz.
 */
export function portalInviteMail(t: T, p: { kind: "employee" | "vendor"; name: string; login: string; link: string; days: number; companies: string[]; inviter: string; appUrl: string }) {
  const emp = p.kind === "employee";
  return render({
    subject: t("@INT:MailPortalInviteSubject", { company: p.companies[0] ?? "" }),
    title: t(emp ? "@INT:MailPortalInviteTitleEmp" : "@INT:MailPortalInviteTitleVendor"),
    intro: [
      p.name ? t("@SYS:MailHello", { name: p.name }) : t("@INT:MailPortalHelloAnon"),
      t(emp ? "@INT:MailPortalInviteTextEmp" : "@INT:MailPortalInviteTextVendor", { companies: p.companies.join(", ") }),
    ],
    button: { label: t(emp ? "@INT:MailPortalSetPassword" : "@INT:MailPortalOpen"), href: p.link, note: t("@SYS:MailLinkValid", { days: String(p.days) }) },
    blocks: [
      {
        heading: t("@INT:MailPortalHowHeading"),
        rows: [
          { label: t("@INT:MailPortalAddress"), value: p.appUrl.replace(/^https?:\/\//, ""), href: p.appUrl },
          { label: t(emp ? "@INT:MailPortalLoginEmp" : "@INT:MailPortalLoginVendor"), value: p.login },
        ],
        text: t(emp ? "@INT:MailPortalHowEmp" : "@INT:MailPortalHowVendor"),
      },
      { heading: t("@INT:MailPortalInstallHeading"), text: t("@INT:MailPortalInstallText") },
    ],
    footer: p.inviter ? t("@SYS:MailFooter", { inviter: p.inviter }) : t("@INT:MailPortalFooter"),
  });
}

/** Přihlašovací odkaz dodavatele (platí krátce, jednou). */
export function portalLinkMail(t: T, p: { link: string; minutes: number; companies: string[]; code?: string }) {
  return render({
    subject: p.code ? `${t("@INT:MailPortalLinkSubject")} · ${p.code}` : t("@INT:MailPortalLinkSubject"),
    title: t("@INT:MailPortalLinkTitle"),
    intro: [t("@INT:MailPortalLinkText", { companies: p.companies.join(", ") }), ...(p.code ? [t("@INT:MailPortalCode", { code: p.code })] : [])],
    button: { label: t("@INT:MailPortalOpen"), href: p.link, note: t("@INT:MailPortalLinkValid", { minutes: String(p.minutes) }) },
    blocks: [],
    footer: t("@INT:MailPortalLinkFooter"),
  });
}

const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * E-mail dokladu firmy (faktura, záloha, účtenka, objednávka z e-shopu): hlavička s názvem firmy, text ze šablony
 * organizace (odstavce, odkazy jako text), kontakty organizace v patičce. Bez loga a obrázků z cizích adres —
 * poštovní programy je blokují; doklad je v příloze.
 */
const ONE_BUTTON = /\[([^\]\n]{1,80})\]\((https?:\/\/[^\s)]+)\)/;
const BUTTON = new RegExp(ONE_BUTTON.source, "g");
/** odstavec jen z tlačítek „[popisek](odkaz)“ oddělených mezerou = řada tlačítek (pozvánka: Účast / Částečně / Neúčast) */
const isButtons = (x: string) => ONE_BUTTON.test(x) && !/\n/.test(x) && x.replace(BUTTON, "").replace(/·/g, "").trim() === "";
/** odkazy oddělené „ · “ = vedlejší volby (kalendář): menší obrysová tlačítka */
const isSmall = (x: string) => isButtons(x) && x.includes("·");

/** Textová verze: tlačítko „[popisek](odkaz)“ jako „popisek: odkaz“ (řada tlačítek = každé na svém řádku). */
/** odstavec „![popis](https://…)“ = malý obrázek (logo akce) v textu e-mailu; v textové verzi se vynechá */
const IMAGE = /^!\[([^\]\n]{0,80})\]\((https?:\/\/[^\s)]+|cid:[\w.@-]+)\)$/;

export const mailPlainText = (text: string) =>
  text
    .split("\n")
    .filter((l) => !IMAGE.test(l.trim()))
    .map((l) => (isButtons(l.trim()) ? [...l.matchAll(BUTTON)].map((b) => `${b[1]}: ${b[2]}`).join("\n") : l))
    .join("\n");

export function documentMailHtml(p: { company: string; text: string; contacts: string[]; note: string }): string {
  const paras = p.text
    .split(/\n{2,}/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const img = IMAGE.exec(x);
      // „![QR](…)“ = QR platba v plné velikosti, jinak malé logo
      if (img) return img[1] === "QR" ? `<p style="margin:0 0 14px"><img src="${escHtml(img[2])}" alt="QR" width="200" height="200" style="display:block;width:200px;height:200px;border:0"></p>` : `<p style="margin:0 0 14px"><img src="${escHtml(img[2])}" alt="${escHtml(img[1])}" style="display:block;max-height:64px;max-width:220px;border:0"></p>`;
      // odstavec „[popisek](odkaz)“ = tlačítko (odkaz ke sdílení, `share-mail.ts`)
      // víc tlačítek v odstavci = řada voleb: první plné, další obrysová
      if (isButtons(x)) {
        const small = isSmall(x);
        const btns = [...x.matchAll(BUTTON)].map((b, i) => {
          const look = i === 0 && !small ? `background:${C.brand};color:#ffffff` : `background:#ffffff;color:${C.brand}`;
          const size = small ? "font-size:13px;padding:6px 12px;border-width:1px" : "font-size:15px;padding:10px 20px;border-width:2px";
          return `<a href="${escHtml(b[2])}" target="_blank" rel="noopener" style="display:inline-block;margin:0 8px 8px 0;${look};border:solid ${C.brand};text-decoration:none;font-weight:600;${size};border-radius:6px">${escHtml(b[1])}</a>`;
        });
        return `<p style="margin:6px 0 ${small ? 10 : 14}px">${btns.join("")}</p>`;
      }
      // ostatní odkazy v textu klikací
      const html = escHtml(x).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" target="_blank" rel="noopener" style="color:${C.brand}">${u}</a>`);
      return `<p style="margin:0 0 14px">${html.replace(/\n/g, "<br>")}</p>`;
    })
    .join("");
  const contacts = p.contacts.filter(Boolean).map(escHtml).join(" &nbsp;·&nbsp; ");
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(p.company)}</title></head>
<body style="margin:0;padding:0;background:${C.bg};font-family:Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};padding:24px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${C.line};border-radius:10px;overflow:hidden">
    <tr><td style="background:${C.brand};padding:18px 32px;font-size:20px;font-weight:700;color:#ffffff">${escHtml(p.company)}</td></tr>
    <tr><td style="padding:24px 32px 8px;font-size:15px;line-height:1.6;color:${C.text}">${paras}</td></tr>
    ${contacts ? `<tr><td style="padding:0 32px 20px"><div style="border-top:1px solid ${C.line};padding-top:12px;font-size:13px;line-height:1.6;color:${C.muted}">${contacts}</div></td></tr>` : ""}
  </table>
  <div style="max-width:600px;font-size:11px;color:${C.muted};padding:10px 4px">${escHtml(p.note)}</div>
</td></tr></table></body></html>`;
}

/** Žádost o demo: potvrzení e-mailu (teprve pak se zakládá zkušební organizace). */
export function demoConfirmMail(t: T, p: { name: string; company: string; link: string; hours: number }) {
  return render({
    subject: t("@INT:MailDemoConfirmSubject"),
    title: t("@INT:MailDemoConfirmTitle"),
    intro: [t("@SYS:MailHello", { name: p.name }), t("@INT:MailDemoConfirmText", { company: p.company })],
    button: { label: t("@INT:MailDemoConfirmButton"), href: p.link, note: t("@INT:MailDemoConfirmValid", { hours: String(p.hours) }) },
    blocks: [],
    footer: t("@INT:MailDemoFooter"),
  });
}

/** Žádost o demo: pozvánka do zkušební organizace na TESTu (odkaz na nastavení hesla vede na TEST). */
export function demoInviteMail(t: T, p: { name: string; email: string; company: string; link: string; days: number; testUrl: string }) {
  return render({
    subject: t("@INT:MailDemoInviteSubject", { company: p.company }),
    title: t("@INT:MailDemoInviteTitle"),
    intro: [t("@SYS:MailHello", { name: p.name }), t("@INT:MailDemoInviteText", { company: p.company, days: String(p.days) })],
    button: { label: t("@SYS:MailSetPassword"), href: p.link, note: t("@SYS:MailLinkValid", { days: String(p.days) }) },
    blocks: [
      {
        heading: t("@SYS:MailLoginHeading"),
        rows: [
          { label: t("@SYS:MailLoginName"), value: p.email },
          { label: t("@INT:MailDemoApp"), value: p.testUrl.replace(/^https?:\/\//, ""), href: p.testUrl },
        ],
      },
      { heading: t("@SYS:MailHelpHeading"), text: t("@SYS:MailHelpText"), link: { label: t("@SYS:MailHelpCourse"), href: `${p.testUrl}/help/ovladani` } },
    ],
    footer: t("@INT:MailDemoFooter"),
  });
}

/** Zpráva vývoje (noční běh) superuživatelům: souhrn, tlačítko na zprávu, dotazy k rozhodnutí. */
export function devReportMail(t: T, p: { title: string; date: string; summary: string; questions: string; link: string }) {
  const paras = (x: string) => x.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return render({
    subject: t("@QA:DevMailSubject", { date: p.date, title: p.title }),
    title: p.title,
    intro: paras(p.summary).slice(0, 60),
    button: { label: t("@QA:DevMailOpen"), href: p.link },
    blocks: p.questions.trim() ? [{ heading: t("@QA:DevMailQuestions"), items: paras(p.questions), text: t("@QA:DevMailAnswer") }] : [],
    footer: t("@INT:MailDemoFooter"),
  });
}

/** Požadavek k vyzkoušení / hotový — zadavateli (námětu): co, tlačítko na požadavek. */
export function issueMail(t: T, p: { kind: "uat" | "done"; num: string; title: string; link: string; tryLink?: string | null }) {
  const uat = p.kind === "uat";
  return render({
    subject: t(uat ? "@QA:IssueMailUatSubject" : "@QA:IssueMailDoneSubject", { title: p.title }),
    title: p.title,
    intro: [t(uat ? "@QA:IssueMailUatIntro" : "@QA:IssueMailDoneIntro", { num: p.num }), ...(uat ? [t("@QA:IssueMailSteps")] : [])],
    // K vyzkoušení: požadavek na TESTu (tam je postup), hotové: na PRODu
    button: { label: t(uat ? "@QA:IssueMailOpenTest" : "@QA:IssueMailOpen"), href: p.link },
    blocks: uat && p.tryLink ? [{ heading: t("@QA:IssueMailWhere"), link: { href: p.tryLink, label: t("@QA:IssueMailTry") } }] : [],
    footer: t("@INT:MailDemoFooter"),
  });
}

/** Zvací e-mail na prezentační stránku (Testování a vývoj → Prezentace a pozvánky). */
export function showcaseInviteMail(
  t: T,
  p: { title: string; intro: string; features: string[]; url: string; video: string | null; cta: string; note: string; inviter: string },
) {
  return render({
    subject: t("@QA:InviteSubject", { title: p.title }),
    title: p.title,
    intro: [t("@SYS:MailHello"), ...(p.note ? p.note.split(/\r?\n\s*\r?\n/) : []), p.intro || t("@QA:InviteDefaultText"), t("@QA:InviteVideoText")].filter(Boolean),
    button: { label: p.cta, href: p.url },
    blocks: [
      ...(p.video ? [{ heading: t("@QA:InviteVideoHeading"), text: t("@QA:InviteVideoNote"), link: { label: t("@QA:InviteVideoLink"), href: p.video } }] : []),
      ...(p.features.length ? [{ heading: t("@QA:InviteFeatures"), items: p.features }] : []),
    ],
    footer: p.inviter ? t("@QA:InviteFooter", { name: p.inviter }) : t("@INT:MailDemoFooter"),
  });
}
