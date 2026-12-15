import { helpFor } from "@/server/help";
import { ModuleUnavailable } from "@/components/unavailable";
import { notFound, redirect } from "next/navigation";
import { isSingleton } from "@/core/object";
import { ObjectListView } from "@/components/object-list-view";
import { coerce } from "@/core/validate";
import { registry } from "@/registry";
import { requireSession, setCompany } from "@/server/auth";
import { otherCompanyOf } from "@/server/record-company";
import { getRecord, listRecords, objectActions } from "@/server/data";
import { getT } from "@/server/i18n";
import { fieldsMeta, formGroups, hiddenFields, uiLabels } from "@/server/ui";
import { can } from "@/core/security";
import { directPrintObjectIds, findPrintable, printableObjectIds } from "@/server/print";
import { hasApprovalWorkflow } from "@/server/workflow-bar";

type Params = { module: string; object: string };

export async function generateMetadata({ params }: { params: Promise<Params> }) {
  const { module, object } = await params;
  const def = registry.objects.get(`${module}.${object}`);
  return { title: def ? (await getT("cs"))(def.labelPlural) : undefined };
}

export default async function ObjectListPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { module, object } = await params;
  const sp = await searchParams;
  const focus = sp.focus;
  // ?filter.<pole>=<výraz> → filtr sloupce (např. číselné řady modulu: filter.usedFor=qa.*)
  const initialFilters = Object.fromEntries(
    Object.entries(sp)
      .filter(([k, v]) => k.startsWith("filter.") && typeof v === "string")
      .map(([k, v]) => [k.slice(7), String(v)]),
  );
  const s = await requireSession();
  const def = registry.objects.get(`${module}.${object}`);
  if (!def) notFound();
  // modul vypnutý v aktuální firmě: nabídnout firmu, kde zapnutý je
  if (!s.ctx.modules.has(module)) return <ModuleUnavailable s={s} moduleId={module} />;
  const t = await getT(s.lang, s.ctx.tenantId);
  if (!can(s.ctx.perms, def.id, "read")) {
    return <p style={{ padding: 24 }}>{t("@SYS:NoAccess")}</p>;
  }
  if (def.scope === "company" && !s.ctx.companyId) {
    return <p style={{ padding: 24 }}>{t("@SYS:NoCompany")}</p>;
  }
  // parametry: jeden záznam firmy → rovnou formulář (seznam parametrů), ne seznam s jedním řádkem
  if (isSingleton(def)) {
    const [one] = (await listRecords(s.ctx, def.id, { pageSize: 1 })).rows;
    redirect(`/${module}/${object}/${one ? String(one.id) : "new"}`);
  }
  const meta = fieldsMeta(s.ctx, def, t);
  const mod = registry.modules.get(module)!;
  // filtr z odkazu (?filter.pole=) už v první stránce — jinak by seznam probliknul celý a filtroval se až v prohlížeči
  // uložený pohled: řazení z adresy (?sort=pole&dir=desc), jen existující sloupec
  const sort = sp.sort && sp.sort in def.fields ? sp.sort : undefined;
  const dir = sp.dir === "desc" ? ("desc" as const) : ("asc" as const);
  const initial = await listRecords(s.ctx, def.id, { lang: s.lang, totals: true, filters: Object.keys(initialFilters).length ? initialFilters : undefined, ...(sort ? { sort, dir } : {}) });
  // proklik z odkazu: vybraný záznam musí být v seznamu, i když není na první stránce
  if (focus && !initial.rows.some((r) => r.id === focus)) {
    const rec = await getRecord(s.ctx, def.id, focus).catch(() => null);
    if (rec) initial.rows.unshift(rec);
    else {
      // záznam jiné firmy uživatele (odkaz ze zvonečku, úkolu, e-mailu) → přepnout do ní a otevřít,
      // jinak by seznam ukázal aktuální firmu a záznam by se „nenašel“ (stejně jako detail záznamu)
      const owner = await otherCompanyOf(s, def.id, focus);
      if (owner) {
        await setCompany(owner);
        const q = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string")).toString();
        redirect(`/${module}/${object}${q ? `?${q}` : ""}`);
      }
    }
  }

  const defaults: Record<string, unknown> = {};
  for (const [n, f] of Object.entries(def.fields)) {
    if (f.default !== undefined) defaults[n] = coerce(f.edt, f.default === "$today" ? new Date().toISOString().slice(0, 10) : f.default, registry)[0];
  }
  // schvalování workflow: Schválit / Zamítnout pro označené záznamy (vyřídí úkoly schválení, které uživatel smí)
  const wfBulk = (await hasApprovalWorkflow(s.ctx, def.id))
    ? [
        { id: "wf:approve", label: t("@WF:Approve"), icon: "approve" as const },
        { id: "wf:reject", label: t("@WF:Reject"), icon: "reject" as const },
      ]
    : [];
  const openInPage = !!def.lines?.length || !!def.actions?.some((a) => !a.bulk);
  // strom složek vedle seznamu (ObjectDef.tree): všechny složky jedním dotazem
  const treeObject = def.tree ? def.fields[def.tree.field]?.edt.refObject : undefined;
  const tree =
    def.tree && treeObject && can(s.ctx.perms, treeObject, "read")
      ? {
          field: def.tree.field,
          allLabel: t("@SYS:TreeAll"),
          nodes: (await listRecords(s.ctx, treeObject, { lang: s.lang, pageSize: 5000, maxPageSize: 5000, sort: registry.objects.get(treeObject)!.titleField, dir: "asc" })).rows
            .filter((r) => !r.blocked)
            .map((r) => ({ id: String(r.id), path: String(r[registry.objects.get(treeObject)!.titleField] ?? ""), name: String(r.name ?? ""), parentId: (r.parentId as string) ?? null })),
        }
      : undefined;

  return (
    <ObjectListView
      objectId={def.id}
      crumbs={[{ label: t(mod.label), href: `/${module}` }, { label: t(def.labelPlural) }]}
      label={t(def.label)}
      titleField={def.titleField}
      columns={def.list.filter((f) => !hiddenFields(s.ctx, def).includes(f)).map((f) => meta[f])}
      groups={formGroups(s.ctx, def, t, meta)}
      defaults={defaults}
      canCreate={!def.systemOnly && can(s.ctx.perms, def.id, "write")}
      canWrite={can(s.ctx.perms, def.id, "write")}
      canDelete={(!def.systemOnly || !!def.userDelete) && can(s.ctx.perms, def.id, "delete")}
      openInPage={openInPage || !!def.systemOnly}
      initial={{ rows: initial.rows, total: initial.total, totals: initial.totals }}
      focusId={focus}
      initialFilters={initialFilters}
      initialSort={sort ? { sort, dir } : undefined}
      viewName={sp.v ? String(sp.v).slice(0, 120) : undefined}
      mergeable={!!def.mergeable}
      quickEntry={
        def.quickEntry
          ? {
              label: t(def.quickEntry.label),
              // odkaz na objekt, který uživatel nesmí číst (kontrakt u zaměstnance), by nešel vybrat — vynechat
              fields: def.quickEntry.fields
                .filter((f) => meta[f] && !hiddenFields(s.ctx, def).includes(f))
                .filter((f) => def.fields[f].edt.kind !== "ref" || can(s.ctx.perms, def.fields[f].edt.refObject!, "read"))
                .map((f) => meta[f]),
              keep: def.quickEntry.keep ?? [],
              day: def.quickEntry.day,
              owner: def.quickEntry.owner,
              sum: def.quickEntry.sum ? meta[def.quickEntry.sum] : undefined,
              show: (def.quickEntry.show ?? []).filter((f) => meta[f] && !hiddenFields(s.ctx, def).includes(f)).map((f) => meta[f]),
            }
          : undefined
      }
      quickOpen={sp.quick === "1"}
      listDialog={def.listDialog ? { kind: def.listDialog.kind, label: t(def.listDialog.label) } : undefined}
      helpHref={helpFor(def.id) ? `/help/${helpFor(def.id)!.id}` : undefined}
      helpLabel={t("@SYS:HelpOpen")}
      tree={tree}
      fileDrop={def.fileDrop ? { uploadLabel: t("@SYS:UploadFiles"), dropLabel: t("@SYS:DropFilesHere"), doneLabel: t("@SYS:UploadedFiles") } : undefined}
      bulkActions={[
        ...wfBulk,
        ...(can(s.ctx.perms, def.id, "write")
          ? objectActions(s.ctx, def.id).filter((a) => a.bulk && !a.download && (!a.module || s.ctx.modules.has(a.module))).map((a) => ({ id: a.id, label: t(a.label), icon: a.icon, input: a.input ? { name: a.input.name, label: t(a.input.label), kind: a.input.kind } : undefined }))
          : []),
      ]}
      // hromadné stažení souborů vybraných záznamů v ZIP (ISDOC faktur…) – stačí právo číst
      bulkDownloads={objectActions(s.ctx, def.id).filter((a) => a.bulk && a.download && (!a.module || s.ctx.modules.has(a.module))).map((a) => ({ id: a.id, label: t(a.label) }))}
      printDirect={directPrintObjectIds().has(def.id)}
      printHref={s.ctx.modules.has("prt") && printableObjectIds().has(def.id) ? `/print/${def.id}/batch` : undefined}
      printExtras={(findPrintable(def.id)?.extraTemplates ?? []).map((x) => ({ code: x.code, label: t(x.name) }))}
      printLabel={t("@PRT:Print")}
      printDialog={{ title: t("@PRT:Print"), print: t("@PRT:Print"), pdf: t("@PRT:Pdf"), email: t("@INT:SendByEmail"), newWindow: t("@PRT:OpenNewWindow"), close: t("@PRT:Close") }}
      emailAction={can(s.ctx.perms, def.id, "write") && objectActions(s.ctx, def.id).some((a) => a.id === "email" && (!a.module || s.ctx.modules.has(a.module)))}
      bulkDoneLabel={t("@SYS:BulkDone")}
      lang={s.lang}
      labels={uiLabels(t)}
    />
  );
}
