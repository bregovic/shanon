/**
 * Protokol pošty: záznam každé odchozí zprávy — systémové (pozvánky, obnova hesla, Portál, požadavky) i firemní
 * (doklady z Integrace → Pošta). Zapisuje jen jádro (`src/server/mail-log.ts`), stav doručení doplní kontrola u poskytovatele
 * (Resend). Superuživatel vidí vše, ostatní jen poštu aktuální firmy (`companyField`). Záznamy starší než rok se mažou.
 */
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { defineObject } from "@/core/object";

export const MailChannel = defineEnum({
  id: "SysMailChannel",
  label: "@SYS:MailChannel",
  values: [
    { value: "system", label: "@SYS:MailChannelSystem" },
    { value: "company", label: "@SYS:MailChannelCompany" },
  ],
});

export const MailKind = defineEnum({
  id: "SysMailKind",
  label: "@SYS:MailKind",
  values: [
    { value: "userInvite", label: "@SYS:MailKindUserInvite" },
    { value: "passwordReset", label: "@SYS:MailKindPasswordReset" },
    { value: "loginHelp", label: "@SYS:MailKindLoginHelp" },
    { value: "portalInvite", label: "@SYS:MailKindPortalInvite" },
    { value: "portalLogin", label: "@SYS:MailKindPortalLogin" },
    { value: "issue", label: "@SYS:MailKindIssue" },
    { value: "devReport", label: "@SYS:MailKindDevReport" },
    { value: "showcase", label: "@SYS:MailKindShowcase" },
    { value: "demo", label: "@SYS:MailKindDemo" },
    { value: "document", label: "@SYS:MailKindDocument" },
  ],
});

export const MailLogStatus = defineEnum({
  id: "SysMailLogStatus",
  label: "@SYS:Status",
  values: [
    { value: "sent", label: "@SYS:MailLogSent", color: "success" },
    { value: "test", label: "@SYS:MailLogTest", color: "warning" },
    { value: "failed", label: "@SYS:MailLogFailed", color: "danger" },
    { value: "notConfigured", label: "@SYS:MailLogNotConfigured", color: "subtle" },
  ],
});

export const MailDelivery = defineEnum({
  id: "SysMailDelivery",
  label: "@SYS:MailDelivery",
  values: [
    { value: "pending", label: "@SYS:MailDeliveryPending", color: "informative" },
    { value: "delivered", label: "@SYS:MailDeliveryDelivered", color: "success" },
    { value: "delayed", label: "@SYS:MailDeliveryDelayed", color: "warning" },
    { value: "bounced", label: "@SYS:MailDeliveryBounced", color: "danger" },
    { value: "complained", label: "@SYS:MailDeliveryComplained", color: "danger" },
    { value: "unknown", label: "@SYS:MailDeliveryUnknown", color: "subtle" },
  ],
});

const MailAddresses = defineEdt({ id: "MailLogTo", kind: "string", label: "@SYS:MailTo", maxLength: 500 });
const MailSubject = defineEdt({ id: "MailLogSubject", kind: "string", label: "@SYS:MailSubject", maxLength: 250 });
const MailProviderId = defineEdt({ id: "MailLogProviderId", kind: "string", label: "@SYS:MailProviderId", maxLength: 250 });
const MailSourceObject = defineEdt({ id: "MailLogSourceObject", kind: "string", label: "@SYS:MailSourceObject", maxLength: 40 });
const MailSourceId = defineEdt({ id: "MailLogSourceId", kind: "string", label: "@SYS:MailSourceId", maxLength: 36 });

export const mailLog = defineObject({
  id: "sys.mailLog",
  table: "sys_mail_log",
  label: "@SYS:MailLog",
  labelPlural: "@SYS:MailLogs",
  scope: "tenant",
  systemOnly: true,
  companyField: "mailCompanyId",
  fields: {
    sentAt: { edt: Edts.DateTime, label: "@SYS:MailSentAt", readOnly: true },
    mailCompanyId: { edt: refEdt("sys.company", "@SYS:Company"), readOnly: true },
    channel: { edt: enumEdt(MailChannel), readOnly: true },
    kind: { edt: enumEdt(MailKind), readOnly: true },
    mailTo: { edt: MailAddresses, readOnly: true },
    /** testovací prostředí: komu zpráva skutečně šla (místo adresáta) */
    actualTo: { edt: MailAddresses, label: "@SYS:MailActualTo", readOnly: true },
    subject: { edt: MailSubject, readOnly: true },
    status: { edt: enumEdt(MailLogStatus), readOnly: true },
    error: { edt: Edts.Description, label: "@SYS:MailError", readOnly: true },
    delivery: { edt: enumEdt(MailDelivery), readOnly: true },
    deliveryAt: { edt: Edts.DateTime, label: "@SYS:MailDeliveryAt", readOnly: true },
    providerId: { edt: MailProviderId, readOnly: true },
    userId: { edt: Edts.User, label: "@SYS:MailSentBy", readOnly: true, allUsers: true },
    sourceObject: { edt: MailSourceObject, readOnly: true },
    sourceId: { edt: MailSourceId, readOnly: true },
  },
  titleField: "subject",
  list: ["sentAt", "kind", "mailTo", "subject", "status", "delivery", "userId", "mailCompanyId", "error"],
  form: [
    { label: "@SYS:General", fields: ["sentAt", "channel", "kind", "mailCompanyId", "userId", "mailTo", "actualTo", "subject"] },
    { label: "@SYS:MailResult", fields: ["status", "error", "delivery", "deliveryAt", "providerId", "sourceObject", "sourceId"] },
  ],
  defaultSort: { field: "sentAt", dir: "desc" },
  indexes: [["sentAt"], ["delivery", "sentAt"]],
});
