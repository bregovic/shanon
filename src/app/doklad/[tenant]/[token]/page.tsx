/** Nahlásit nesrovnalost na dokladu (veřejná stránka z odkazu v e-mailu s dokladem, bez přihlášení). */
import { notFound } from "next/navigation";
import { DocFeedbackForm } from "@/components/doc-feedback-form";
import { feedbackPage } from "@/server/doc-feedback";
import { getT } from "@/server/i18n";

export const dynamic = "force-dynamic";
export const metadata = { title: "Připomínka k dokladu", robots: { index: false, follow: false } };

export default async function DocFeedbackPage({ params }: { params: Promise<{ tenant: string; token: string }> }) {
  const { tenant, token } = await params;
  const info = await feedbackPage(tenant, token);
  if (!info) notFound();
  const t = await getT("cs", tenant);
  const labels = {
    title: t("@INT:FbPageTitle", { doc: info.docNum }),
    intro: t("@INT:FbPageIntro", { company: info.company }),
    sentTo: t("@INT:FbPageSentTo", { email: info.sentTo, date: info.sentAt }),
    comment: t("@INT:FbComment"),
    replyEmail: t("@INT:FbReplyEmail"),
    submit: t("@INT:FbPageSubmit"),
    expired: t("@INT:FbPageExpired"),
    earlier: t("@INT:FbPageEarlier"),
  };
  return <DocFeedbackForm action={`/api/doklad/${tenant}/${token}`} info={info} labels={labels} />;
}
