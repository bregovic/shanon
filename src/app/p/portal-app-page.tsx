/**
 * Obsah aplikace Portál organizace: přihlášení (zaměstnanec / dodavatel), jinak agendy vybrané firmy. Používá ji
 * `/p/<kód>` i adresa portálu s účelem Aplikace (`portalId` = vzhled přihlášení z tohoto portálu).
 */
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { PortalApp, PortalLogin } from "@/components/portal-app";
import { portalAgendas } from "@/server/portal-app";
import { portalIdentity, portalTenant } from "@/server/portal-auth";
import { getT } from "@/server/i18n";
import { appPortalView } from "@/server/supplier-portal";
import { eventPortalEntry } from "@/server/event-rsvp";
import { portalLabels } from "./[tenant]/labels";

export async function PortalAppPage({ tenant, link, portalId, akce }: { tenant: string; link?: string; portalId?: string; akce?: string }) {
  const tn = await portalTenant(tenant);
  if (!tn) notFound();
  const t = await getT("cs", tn.id);
  const L = portalLabels(t);
  const id = await portalIdentity(tenant);
  // pozvánka na akci: e-mail účastníka, předvybraná akce, u vlastního Portálu akce její logo a pozadí
  const ev = akce ? await eventPortalEntry(tn.id, akce) : null;
  const evLook = <T extends { design: import("@/server/supplier-portal").PortalDesign; title: string }>(v: T | null): T | null =>
    ev?.own && v ? { ...v, title: ev.title, design: { ...v.design, logo: ev.logo ?? v.design.logo, backgroundImage: ev.background ?? v.design.backgroundImage, background: ev.background ? "photo" : v.design.background } } : v;
  if (!id) {
    const tab = ev ? "vendor" : (await cookies()).get("shanon_portal_tab")?.value === "vendor" ? "vendor" : "employee";
    // pozvánka na akci: vzhled portálu firmy akce (organizace může mít víc firem s vlastními portály)
    const view = evLook(await appPortalView(tn.id, tn.code, portalId ?? null, undefined, ev?.companyId));
    return (
      <PortalLogin
        tenant={tn.code}
        orgName={view ? view.companyName : tn.name}
        look={view ? { design: view.design, title: view.title, intro: view.intro, portalId: view.portalId, registration: view.registration } : null}
        L={L}
        linkInvalid={link === "invalid"}
        initialTab={tab}
        initialEmail={ev?.email}
      />
    );
  }
  const companyId = id.companies.some((c) => c.companyId === id.prefs.companyId) ? id.prefs.companyId! : id.companies[0].companyId;
  const first = await portalAgendas(id, companyId);
  const views = await Promise.all(id.companies.map((c) => appPortalView(tn.id, tn.code, c.portalId)));
  return (
    <PortalApp
      tenant={tn.code}
      kind={id.kind}
      name={id.name}
      login={id.login}
      companies={id.companies.map((c, i) => ({ id: c.companyId, name: c.companyName, display: views[i] ? views[i]!.companyName : c.companyName, look: views[i] ? (ev && ev.companyId === c.companyId ? evLook : <T,>(v: T) => v)({ design: views[i]!.design, title: views[i]!.title, intro: views[i]!.intro }) : null }))}
      companyId={companyId}
      agendas={first?.agendas ?? []}
      limits={{ maxFileMb: first?.maxFileMb ?? 10, maxFiles: first?.maxFiles ?? 5 }}
      assets={first?.assets ?? []}
      requests={first?.requests ?? null}
      work={first?.work ?? null}
      payMethods={first?.payMethods ?? []}
      events={first?.events ?? []}
      lastAgenda={ev && first?.events.some((e) => e.id === ev.eventId) ? "eventExpense" : (id.prefs.agenda ?? null)}
      eventId={ev?.eventId ?? null}
      L={L}
    />
  );
}
