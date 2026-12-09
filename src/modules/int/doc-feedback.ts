/**
 * Nahlášená nesrovnalost: zákazník z e-mailu s dokladem (tlačítko „Nahlásit nesrovnalost“, `ObjectDef.mailFeedback`) napíše,
 * co na dokladu nesedí. Záznam založí veřejná stránka (`src/server/doc-feedback.ts`), řešitele určí workflow WF-NESROVNALOST
 * (úkol tomu, kdo doklad odeslal; automaticky odeslaný doklad → typ účastníka, výchozí Vlastník). Vyřešit = odpověď zákazníkovi
 * e-mailem (akce mimo transakci) a dokončení úkolu; Zamítnout úkol / Uzavřít bez odpovědi = bez e-mailu.
 */
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import type { DataApi, ObjectHandlers } from "@/core/module";
import { defineObject } from "@/core/object";

export const DocFeedbackStatus = defineEnum({
  id: "IntDocFeedbackStatus",
  label: "@SYS:Status",
  values: [
    { value: "new", label: "@INT:FbNew", color: "informative" },
    { value: "resolved", label: "@INT:FbResolved", color: "success" },
    { value: "closed", label: "@INT:FbClosed", color: "subtle" },
  ],
});

const RefObjectEdt = defineEdt({ id: "IntFbRefObject", kind: "string", label: "@INT:FbDocKind", maxLength: 40 });
const RefIdEdt = defineEdt({ id: "IntFbRefId", kind: "string", label: "@INT:FbDocId", maxLength: 36 });

export const docFeedback = defineObject({
  id: "int.docFeedback",
  table: "int_doc_feedback",
  label: "@INT:Fb",
  labelPlural: "@INT:Fbs",
  scope: "company",
  dataKind: "trans",
  fields: {
    docNum: { edt: Edts.Code, label: "@INT:FbDocNum", readOnly: true, linkTo: { objectField: "refObject", idField: "refId" } },
    refObject: { edt: RefObjectEdt, readOnly: true },
    refId: { edt: RefIdEdt, readOnly: true },
    mailId: { edt: refEdt("int.mail", "@INT:FbMail"), readOnly: true },
    sentTo: { edt: Edts.Email, label: "@INT:FbSentTo", readOnly: true },
    replyEmail: { edt: Edts.Email, label: "@INT:FbReplyEmail", readOnly: true },
    comment: { edt: Edts.Notes, label: "@INT:FbComment", readOnly: true },
    submittedAt: { edt: Edts.DateTime, label: "@INT:FbSubmittedAt", readOnly: true },
    status: { edt: enumEdt(DocFeedbackStatus), readOnly: true, default: "new" },
    resolution: { edt: Edts.Notes, label: "@INT:FbResolution", help: "@INT:FbResolutionHelp" },
    resolvedAt: { edt: Edts.DateTime, label: "@INT:FbResolvedAt", readOnly: true },
    replyMailId: { edt: refEdt("int.mail", "@INT:FbReplyMail"), readOnly: true },
  },
  titleField: "docNum",
  taskNote: "comment",
  systemOnly: true,
  userCorrect: true,
  list: ["submittedAt", "docNum", "replyEmail", "comment", "status", "resolvedAt"],
  form: [
    { label: "@INT:Fb", fields: ["docNum", "submittedAt", "sentTo", "replyEmail", "comment", "mailId"] },
    { label: "@INT:FbAnswer", fields: ["status", "resolution", "resolvedAt", "replyMailId"] },
  ],
  defaultSort: { field: "submittedAt", dir: "desc" },
  indexes: [["refObject", "refId"]],
  actions: [
    { id: "resolve", label: "@INT:FbResolve", outside: true, when: { field: "status", equals: "new" }, icon: "send" },
    { id: "close", label: "@INT:FbClose", when: { field: "status", equals: "new" }, group: "more" },
  ],
  lockedWhen: { field: "status", equals: "resolved" },
});

/** Kdo doklad e-mailem odeslal (člověk); automaticky odeslaný → null (workflow vezme typ účastníka). */
export async function feedbackOriginator(data: DataApi, rec: Record<string, unknown>): Promise<string | null> {
  if (!rec.mailId) return null;
  const m = await data.get("int.mail", String(rec.mailId));
  return (m?.sentBy as string) || null;
}

export const docFeedbackHandlers: Record<string, ObjectHandlers> = {
  "int.docFeedback": {
    originator: (ctx, rec) => feedbackOriginator(ctx.data, rec),
    actions: {
      /** Uzavřít bez odpovědi zákazníkovi (vyřešeno jinak, duplicitní hlášení); i po zamítnutí úkolu workflow */
      async close(ctx, rec) {
        await ctx.data.update("int.docFeedback", String(rec.id), { status: "closed", resolvedAt: new Date().toISOString() });
      },
    },
  },
};

/** Výchozí workflow: úkol k nahlášené nesrovnalosti (firma s workflow, jen když ještě neexistuje). */
export async function docFeedbackWorkflowSetup(data: DataApi) {
  if ((await data.find("wf.definition", { code: "WF-NESROVNALOST" }, { take: 1 })).length) return;
  const [owner] = await data.find("wf.participantType", { code: "OWNER" }, { take: 1 });
  const def = await data.create("wf.definition", {
    code: "WF-NESROVNALOST",
    name: "Nesrovnalost nahlášená zákazníkem",
    objectId: "int.docFeedback",
    trigger: "created",
    rejectAction: "close",
    active: true,
    description:
      "Zákazník nahlásil z e-mailu nesrovnalost na dokladu. Úkol dostane ten, kdo doklad odeslal; u automaticky odeslaného dokladu typ účastníka kroku (výchozí Vlastník, lze změnit např. na Účetní). Úkol se dokončí akcí Vyřešeno a odpovědět.",
  });
  await data.create("wf.definitionStep", { definitionId: def.id, lineNum: 10, name: "Vyřešit nesrovnalost", kind: "task", assignTo: "originator", participantTypeId: owner?.id ?? null, dueDays: 2 });
}

export const FB_CS = {
  Fb: "Nahlášená nesrovnalost",
  Fbs: "Nahlášené nesrovnalosti",
  FbNew: "K vyřešení",
  FbResolved: "Vyřešeno",
  FbClosed: "Uzavřeno",
  FbDocKind: "Druh dokladu",
  FbDocId: "Doklad",
  FbDocNum: "Doklad",
  FbMail: "E-mail s dokladem",
  FbSentTo: "Doklad odeslán na",
  FbReplyEmail: "Odpovědět na",
  FbComment: "Co nesedí",
  FbSubmittedAt: "Nahlášeno",
  FbResolution: "Odpověď zákazníkovi",
  FbResolutionHelp: "Pošle se e-mailem akcí Vyřešeno a odpovědět. Opravený doklad pošlete zvlášť z dokladu.",
  FbResolvedAt: "Vyřízeno",
  FbReplyMail: "Odeslaná odpověď",
  FbAnswer: "Vyřízení",
  FbResolve: "Vyřešeno a odpovědět",
  FbClose: "Uzavřít bez odpovědi",
  FbNeedResolution: "Vyplňte odpověď zákazníkovi.",
  FbReplySubject: "Re: {doc} – vaše připomínka",
  FbReplyBody: "Dobrý den,\n\nděkujeme za upozornění k dokladu {doc}.\n\n{resolution}",
  FbAckSubject: "Přijali jsme vaši připomínku k dokladu {doc}",
  FbAckBody: "Dobrý den,\n\nděkujeme, vaši připomínku k dokladu {doc} jsme přijali a ozveme se vám.\n\nVáš text:\n{comment}",
  FbMailIntro: "Nesedí něco na dokladu? Dejte nám prosím vědět, opravíme to.",
  FbMailButton: "Nahlásit nesrovnalost",
  FbMailLinkNote: "Odkaz vede na stránku {host}, nevyžaduje přihlášení ani žádné údaje kromě vašeho komentáře.",
  FbPageTitle: "Nesrovnalost na dokladu {doc}",
  FbPageIntro: "Napište, co na dokladu nesedí (adresa, částka, položky, datum…). Zpráva přijde přímo {company}.",
  FbPageSentTo: "Doklad jsme poslali na {email} dne {date}.",
  FbPageSubmit: "Odeslat",
  FbPageThanks: "Děkujeme, připomínku jsme přijali. Potvrzení jsme poslali na {email}.",
  FbPageExpired: "Odkaz už neplatí. Napište prosím přímo na e-mail, ze kterého doklad přišel.",
  FbPageTooMany: "Připomínek k tomuto dokladu je už hodně. Napište prosím přímo na e-mail, ze kterého doklad přišel.",
  FbPageEmpty: "Napište prosím, co nesedí.",
  FbPageEarlier: "Dříve nahlášeno",
  NotifyFb: "Zákazník nahlásil nesrovnalost na dokladu {doc}",
};

export const FB_EN: typeof FB_CS = {
  Fb: "Reported discrepancy",
  Fbs: "Reported discrepancies",
  FbNew: "To resolve",
  FbResolved: "Resolved",
  FbClosed: "Closed",
  FbDocKind: "Document type",
  FbDocId: "Document",
  FbDocNum: "Document",
  FbMail: "E-mail with the document",
  FbSentTo: "Document sent to",
  FbReplyEmail: "Reply to",
  FbComment: "What is wrong",
  FbSubmittedAt: "Reported",
  FbResolution: "Reply to the customer",
  FbResolutionHelp: "Sent by e-mail with Resolved and reply. Send the corrected document separately from the document.",
  FbResolvedAt: "Handled",
  FbReplyMail: "Reply sent",
  FbAnswer: "Handling",
  FbResolve: "Resolved and reply",
  FbClose: "Close without reply",
  FbNeedResolution: "Fill in the reply to the customer.",
  FbReplySubject: "Re: {doc} – your remark",
  FbReplyBody: "Hello,\n\nthank you for your remark on document {doc}.\n\n{resolution}",
  FbAckSubject: "We have received your remark on document {doc}",
  FbAckBody: "Hello,\n\nthank you, we have received your remark on document {doc} and will get back to you.\n\nYour text:\n{comment}",
  FbMailIntro: "Is something wrong on the document? Please let us know and we will fix it.",
  FbMailButton: "Report a discrepancy",
  FbMailLinkNote: "The link leads to {host}; it requires no sign-in and no data other than your comment.",
  FbPageTitle: "Discrepancy on document {doc}",
  FbPageIntro: "Describe what is wrong on the document (address, amount, items, date…). The message goes directly to {company}.",
  FbPageSentTo: "We sent the document to {email} on {date}.",
  FbPageSubmit: "Send",
  FbPageThanks: "Thank you, we have received your remark. A confirmation was sent to {email}.",
  FbPageExpired: "The link is no longer valid. Please write directly to the e-mail address the document came from.",
  FbPageTooMany: "There are already many remarks on this document. Please write directly to the e-mail address the document came from.",
  FbPageEmpty: "Please describe what is wrong.",
  FbPageEarlier: "Reported earlier",
  NotifyFb: "A customer reported a discrepancy on document {doc}",
};
