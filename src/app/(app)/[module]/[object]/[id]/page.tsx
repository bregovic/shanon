import { helpFor } from "@/server/help";
import { ModuleUnavailable } from "@/components/unavailable";
import { notFound, redirect } from "next/navigation";
import { ObjectDetailView, type LineSpec } from "@/components/object-detail-view";
import type { RecordData } from "@/core/module";
import { coerce } from "@/core/validate";
import { registry } from "@/registry";
import { requireSession, setCompany } from "@/server/auth";
import { otherCompanyOf } from "@/server/record-company";
import { inTenant, getRecord, listRecords, objectActions, recordNotices } from "@/server/data";
import { duplicateRecord } from "@/server/duplicate";
import { directPrintObjectIds, findPrintable, printableObjectIds } from "@/server/print";
import { getT } from "@/server/i18n";
import { fieldsMeta, formGroups, hiddenFields, objectHref, uiLabels } from "@/server/ui";
import { can } from "@/core/security";
import { actionAllowed, isSingleton } from "@/core/object";
import { workflowBar } from "@/server/workflow-bar";
import type { WorkflowBarLabels } from "@/components/workflow-bar";

type Params = { module: string; object: string; id: string };

export default async function ObjectDetailPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { module, object, id } = await params;
  const sp = await searchParams;
  const copy = sp.copy;
  const s = await requireSession();
  const def = registry.objects.get(`${module}.${object}`);
  if (!def) notFound();
  // záznam jiné firmy uživatele (odkaz z upozornění, úkolu, e-mailu) → přepnout do ní a otevřít
  const switchToOwner = async () => {
    if (id === "new") return;
    const owner = await otherCompanyOf(s, def.id, id);
    if (!owner) return;
    await setCompany(owner);
    const q = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string")).toString();
    redirect(`/${module}/${object}/${id}${q ? `?${q}` : ""}`);
  };
  // modul vypnutý v aktuální firmě: nabídnout firmu, kde zapnutý je
  if (!s.ctx.modules.has(module)) {
    await switchToOwner();
    return <ModuleUnavailable s={s} moduleId={module} />;
  }
  if (def.scope === "company" && !s.ctx.companyId) notFound();
  if (!can(s.ctx.perms, def.id, "read")) {
    await switchToOwner();
    notFound();
  }
  const mayWrite = can(s.ctx.perms, def.id, "write");
  const t = await getT(s.lang, s.ctx.tenantId);
  const meta0 = fieldsMeta(s.ctx, def, t);
  const isNew = id === "new";
  if (isNew && (def.systemOnly || !mayWrite)) notFound();

  const defaults = (d: typeof def) => {
    const out: RecordData = {};
    for (const [n, f] of Object.entries(d.fields)) if (f.default !== undefined) out[n] = coerce(f.edt, f.default === "$today" ? new Date().toISOString().slice(0, 10) : f.default, registry)[0];
    return out;
  };

  let record: RecordData;
  let dup: Awaited<ReturnType<typeof duplicateRecord>> = null;
  if (isNew) {
    record = { ext: {}, ...defaults(def) };
    // ?set.<pole>=<hodnota> předvyplní nový záznam (kalendář: den, na který se kliklo)
    for (const [k, v] of Object.entries(sp)) {
      const f = k.startsWith("set.") && typeof v === "string" ? def.fields[k.slice(4)] : undefined;
      if (!f || f.readOnly) continue;
      const [val, ok] = coerce(f.edt, v, registry);
      if (ok) record[k.slice(4)] = val;
    }
    // Duplikovat: hodnoty zdrojového záznamu bez klíče
    dup = copy ? await duplicateRecord(s.ctx, def.id, copy) : null;
    if (dup && "values" in dup) record = { ...record, ...dup.values, _titles: dup.titles };
    // hodnoty z filtru seznamu (?set.pole=hodnota) — jen jednoduchá upravitelná pole (poslední hodnoty až po nich)
    for (const [k, v] of Object.entries(sp)) {
      const f = k.startsWith("set.") ? def.fields[k.slice(4)] : undefined;
      if (!f || f.readOnly || !v || ["ref", "text"].includes(String(f.edt.kind))) continue;
      const [val, err] = coerce(f.edt, v, registry);
      if (!err) record[k.slice(4)] = val;
    }
    // poslední použité hodnoty uživatele (název deníku…)
    if (!dup && Object.values(def.fields).some((f) => f.rememberLast)) {
      const titles = { ...((record._titles as Record<string, string>) ?? {}) };
      await inTenant(s.ctx, (sess) => sess.applyLastValues(def, record)).catch(() => undefined);
      record._titles = { ...((record._titles as Record<string, string>) ?? {}), ...titles };
    }
  }
  else {
    const r = await getRecord(s.ctx, def.id, id).catch(() => null);
    // záznam v aktuální firmě není (např. po přepnutí firmy) → přehled
    if (!r) {
      await switchToOwner();
      redirect(objectHref(def.id));
    }
    record = r;
  }

  const locked = !isNew && !!def.lockedWhen && record[def.lockedWhen.field] === def.lockedWhen.equals;
  // zamčený záznam s poli „editableWhenLocked“ (úhrada zaúčtované přijaté faktury): formulář jen pro ně
  const openLocked = locked && mayWrite && !def.systemOnly ? Object.entries(def.fields).filter(([, f]) => f.editableWhenLocked).map(([k]) => k) : [];
  const readOnly = (!!def.systemOnly && !def.userCorrect) || (locked && !openLocked.length) || !mayWrite;
  const meta = openLocked.length ? Object.fromEntries(Object.entries(meta0).map(([k, m]) => [k, openLocked.includes(k) ? m : { ...m, readOnly: true }])) : meta0;
  // parametry: název objektu (titulek záznamu je jen id)
  const recordTitle = isSingleton(def) ? t(def.label) : isNew ? `${t("@SYS:New")} · ${t(def.label)}` : String(record[def.titleField] ?? t(def.label));
  const mod = registry.modules.get(module)!;

  // řádky dokladu s dimenzemi mimo upravitelnou mřížku (faktury, objednávky): dimenze vybraného řádku
  // pod mřížkou místo sloupců; povinnost podle účtu řádku
  const lineDims = (l: NonNullable<typeof def.lines>[number]): typeof l.dims => {
    const ld = registry.objects.get(l.object);
    if (l.dims || !ld || l.inline || l.owned === false || l.via || ld.systemOnly || ld.lines?.length || !ld.fields.dim1?.dimSlot) return l.dims;
    return { main: "dim", account: Object.entries(ld.fields).find(([, f]) => f.edt.refObject === "gl.account")?.[0] };
  };
  // aktivní finanční dimenze (dialog dimenzí v mřížce řádků, dimenze pod řádky)
  const dimDefs =
    !isNew && (def.lines ?? []).some((l) => lineDims(l))
      ? (await inTenant(s.ctx, (sess) => sess.sys().find("gl.dimension", { active: true }, 6, { position: "asc" })).catch(() => [])).map((d) => ({ slot: Number(d.position), name: String(d.name), id: String(d.id) }))
      : [];
  const lines: LineSpec[] = isNew
    ? []
    : await Promise.all(
        (def.lines ?? [])
          .filter((l) => s.ctx.modules.has(l.object.split(".")[0]))
          .map(async (l) => {
            const ld = registry.objects.get(l.object)!;
            const lm = fieldsMeta(s.ctx, ld, t);
            const ldims = dimDefs.length ? lineDims(l) : undefined;
            // řádky odkazovaného záznamu (kontakty subjektu u odběratele): klíč = hodnota pole záznamu
            const key = l.via ? String(record[l.via] ?? "") : id;
            const initial = await listRecords(s.ctx, ld.id, { filter: { [l.field]: key || "-" }, pageSize: l.inline ? 2000 : 100, maxPageSize: l.inline ? 2000 : undefined, lang: s.lang, totals: true });
            return {
              objectId: ld.id,
              field: l.field,
              parentKey: l.via ? key : undefined,
              label: t(l.label),
              titleField: ld.titleField,
              columns: (l.columns ?? ld.list).filter((f) => f !== l.field && !(ldims && !l.inline && ld.fields[f]?.dimSlot) && lm[f] && !hiddenFields(s.ctx, ld).includes(f)).map((f) => lm[f]),
              groups: formGroups(s.ctx, ld, t, lm, [l.field]),
              defaults: { ...defaults(ld), ...Object.fromEntries(Object.entries(l.inherit ?? {}).map(([lf, pf]) => [lf, record[pf] ?? null])) },
              carry: l.carry,
              balance: l.balance,
              details: (l.details ?? [])
                .map((d) => {
                  const pick = (fs: string[]) => fs.filter((f) => lm[f] && !hiddenFields(s.ctx, ld).includes(f)).map((f) => lm[f]);
                  const sections = d.sections?.map((x) => ({ label: t(x.label), fields: pick(x.fields) })).filter((x) => x.fields.length);
                  return { label: t(d.label), fields: pick(d.fields), ...(sections ? { sections } : {}) };
                })
                .filter((d) => d.fields.length),
              dims: ldims ? { ...ldims, defs: dimDefs } : undefined,
              // přehled samostatných dokladů (výpisy účtu, faktury odběratele): jen otevřít
              overview: (l.owned === false && !l.via) || !!ld.systemOnly,
              inline: !!l.inline,
              // funkce dokladu i nad mřížkou řádků (deník: Zaúčtovat, Ověřit, Náhled dokladu)
              parentActions: !!l.parentActions,
              // řádek s akcemi (Osamostatnit…) se otevírá na své stránce
              openInPage: !!ld.lines?.length || !!ld.actions?.some((a) => !a.bulk),
              // hromadné akce nad vybranými řádky (deník z vybraných řádků výpisu…)
              bulkActions: can(s.ctx.perms, ld.id, "write") ? (ld.actions ?? []).filter((a) => a.bulk && !a.download && (!a.module || s.ctx.modules.has(a.module))).map((a) => ({ id: a.id, label: t(a.label), icon: a.icon })) : [],
              sortField: ld.defaultSort?.field,
              // stejná změna u víc vybraných řádků (účet, nárok na odpočet)
              bulkEdit: (ld.bulkEdit ?? []).filter((f) => lm[f] && !lm[f].readOnly && !hiddenFields(s.ctx, ld).includes(f)).map((f) => ({ ...lm[f], mandatory: false })),
              feed: l.feed
                ? {
                    ...l.feed,
                    parentObject: def.id,
                    send: l.feed.send ? { action: l.feed.send.action, label: t(l.feed.send.label) } : undefined,
                    labels: { send: t("@SYS:FeedSend"), placeholder: t("@SYS:FeedPlaceholder"), empty: t("@SYS:FeedEmpty"), imageTip: t("@SYS:PasteImageTip") },
                  }
                : undefined,
              editable: (l.owned !== false || (!!l.via && !!key)) && !ld.systemOnly && !locked && can(s.ctx.perms, ld.id, "write"),
              deletable: !!l.deletable && can(s.ctx.perms, ld.id, "delete"),
              pick: l.pick ? { parentObject: def.id, label: t("@SYS:PickLines"), title: t(l.label), all: t("@SYS:PickAll"), none: t("@SYS:PickClear"), save: t("@SYS:Save"), cancel: t("@SYS:Cancel") } : undefined,
              // řádek má sám výběr (výdaj akce → Za koho): tlačítko nad mřížkou pro vybraný řádek
              rowPick: (() => {
                const pl = ld.lines?.find((x) => x.pick);
                return pl && !locked && can(s.ctx.perms, pl.object, "write")
                  ? { lineObject: pl.object, visibleWhen: pl.pick!.visibleWhen, spec: { parentObject: ld.id, label: `${t(pl.label)}…`, title: t(pl.label), all: t("@SYS:PickAll"), none: t("@SYS:PickClear"), save: t("@SYS:Save"), cancel: t("@SYS:Cancel") } }
                  : undefined;
              })(),
              settle: l.settle ? { menu: t("@GL:SettleFunctions"), settle: t("@GL:SettleOpen"), clear: t("@GL:SettleClear") } : undefined,
              initial: { rows: initial.rows, total: initial.total, totals: initial.totals },
            };
          }),
      );

  // související doklady: počet (tlačítko bez záznamů je neaktivní)
  const related = isNew
    ? []
    : await Promise.all(
        (def.related ?? [])
          .filter((r) => s.ctx.modules.has(r.object.split(".")[0]) && can(s.ctx.perms, r.object, "read"))
          .map(async (r) => {
            const value = r.ref ? record[r.ref] : id;
            const title = r.ref ? ((record._titles as Record<string, string> | undefined)?.[r.ref] ?? "").split(" · ")[0] : String(record[def.titleField] ?? "");
            return {
              label: t(r.label),
              href: `${objectHref(r.object)}?filter.${r.field}=${encodeURIComponent(title)}`,
              count: value ? (await listRecords(s.ctx, r.object, { filter: { [r.field]: value }, pageSize: 1 })).total : 0,
            };
          }),
      );

  // proužek workflow (jako v AX): běh nad záznamem, krok, tlačítka řešitele, historie
  const wfData = isNew ? null : await workflowBar(s.ctx, def.id, id, (r) => t(r)).catch(() => null);
  // upozornění obsluh nad detailem (koncept e-mailu na testovacím serveru)
  const notices = isNew ? [] : await recordNotices(s.ctx, def.id, record);
  const workflow = wfData
    ? {
        data: wfData,
        labels: Object.fromEntries(
          (["workflow", "step", "assignee", "unassigned", "due", "approve", "reject", "done", "history", "openTask", "cancel", "cancelConfirm", "comment", "confirm", "back", "close", "kind", "status", "created", "completed", "completedBy", "result", "task"] as const).map((k) => [k, t(`@WF:Bar${k.charAt(0).toUpperCase()}${k.slice(1)}`)]),
        ) as unknown as WorkflowBarLabels,
      }
    : null;

  return (
    <ObjectDetailView
      workflow={workflow}
      notices={notices}
      related={related}
      helpHref={helpFor(def.id) ? `/help/${helpFor(def.id)!.id}` : undefined}
      helpLabel={t("@SYS:HelpOpen")}
      key={`${id}:${record.version ?? 0}`}
      objectId={def.id}
      id={isNew ? null : id}
      crumbs={
        // parametry: seznam neexistuje (menu vede rovnou sem)
        isSingleton(def)
          ? [{ label: t(mod.label), href: `/${module}` }]
          : [
              { label: t(mod.label), href: `/${module}` },
              { label: t(def.labelPlural), href: objectHref(def.id) },
            ]
      }
      parameters={isSingleton(def) ? { search: t("@SYS:ParamSearch"), none: t("@SYS:ParamNone") } : undefined}
      groups={formGroups(s.ctx, def, t, meta)}
      values={{ ...record, ...((record.ext as RecordData) ?? {}) }}
      titles={(record._titles as Record<string, string>) ?? {}}
      version={record.version as number | undefined}
      recordTitle={recordTitle}
      readOnly={readOnly}
      canAttach={mayWrite}
      canDelete={!isNew && !locked && !isSingleton(def) && (!readOnly || !!def.userDelete) && can(s.ctx.perms, def.id, "delete")}
      showDelete={!isNew && !def.systemOnly && !isSingleton(def) && can(s.ctx.perms, def.id, "delete")}
      canDuplicate={!isNew && !def.systemOnly && !isSingleton(def) && mayWrite}
      mustChange={dup && "values" in dup && dup.mustChange.length ? { fields: Object.fromEntries(dup.mustChange.map((f) => [f, String(dup.values[f] ?? "")])), text: t("@SYS:ChangeKeyOnCopy") } : undefined}
      compactHeader={!!def.compactHeader}
      attachmentPreview={isNew ? undefined : def.attachmentPreview}
      collapseHeader={!!def.collapseHeader}
      autoCreate={isNew && !!def.numberSeq && (def.lines ?? []).some((l) => l.owned !== false)}
      newLinesHint={t("@SYS:LinesAfterHeader")}
      printDirect={directPrintObjectIds().has(def.id)}
      printExtras={(findPrintable(def.id)?.extraTemplates ?? []).map((x) => ({ code: x.code, label: t(x.name) }))}
      printHref={!isNew && s.ctx.modules.has("prt") && printableObjectIds().has(def.id) ? `/print/${def.id}/${id}` : undefined}
      printDialog={{ title: t("@PRT:Print"), print: t("@PRT:Print"), pdf: t("@PRT:Pdf"), email: t("@INT:SendByEmail"), newWindow: t("@PRT:OpenNewWindow"), close: t("@PRT:Close") }}
      actions={
        // tlačítka stojí pořád na stejném místě; mimo svůj stav jsou jen neaktivní
        isNew || !mayWrite
          ? []
          : objectActions(s.ctx, def.id)
              .filter((a) => (!a.module || s.ctx.modules.has(a.module)) && (!a.adminOnly || s.ctx.perms.admin))
              .map((a) => ({ id: a.id, label: t(a.label), icon: a.icon, upload: a.upload, download: a.download, group: a.group ?? (a.download ? "print" : "process"), confirm: a.confirm ? { value: String(record[a.confirm.field] ?? ""), text: t(a.confirm.text) } : undefined, dialog: a.dialog, input: a.input ? { name: a.input.name, label: t(a.input.label), kind: a.input.kind } : undefined, disabled: !actionAllowed(a.when, record) }))
      }
      titleField={def.titleField}
      postingPreview={
        // Náhled dokladu, dokud jde zaúčtovat (pak ukazuje skutečný doklad tlačítko Doklad)
        !isNew && mayWrite && !!def.postingPreview && objectActions(s.ctx, def.id).some((a) => a.id === def.postingPreview && actionAllowed(a.when, record))
      }
      lines={lines}
      lang={s.lang}
      labels={uiLabels(t)}
    />
  );
}
