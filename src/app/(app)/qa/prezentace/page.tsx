import { notFound } from "next/navigation";
import { ShowcaseInviteView } from "@/components/showcase-invite-view";
import { requireSession } from "@/server/auth";
import { getT } from "@/server/i18n";
import { INVITE_MAX, showcaseTarget } from "@/server/showcase-invite";

export const metadata = { title: "Prezentace a pozvánky" };

/** Testování a vývoj → Prezentace a pozvánky: odkaz na prezentaci, video a zvací e-mail (jen superuživatel). */
export default async function ShowcaseInvitePage() {
  const s = await requireSession();
  if (!s.superUser || !s.ctx.modules.has("qa")) notFound();
  const t = await getT(s.lang, s.ctx.tenantId);
  const target = await showcaseTarget(s);
  const keys = [
    "InviteDesc", "InvitePage", "InviteOpen", "InviteCopy", "InviteCopied", "InviteVideo", "InviteNoVideo", "InviteNoShowcase",
    "InviteRecipients", "InviteNote", "InviteNoteHelp", "InviteSend", "InviteSent", "InviteFailed",
  ] as const;
  const labels = Object.fromEntries(keys.map((k) => [k, t(`@QA:${k}`)])) as Record<(typeof keys)[number], string>;
  return (
    <ShowcaseInviteView
      crumbs={[{ label: t("@QA:Module"), href: "/qa" }, { label: t("@QA:ShowcaseInvite") }]}
      target={target ? { company: target.company, title: target.title, url: target.url, video: target.video } : null}
      labels={{ ...labels, InviteRecipientsHelp: t("@QA:InviteRecipientsHelp", { max: String(INVITE_MAX) }) }}
    />
  );
}
