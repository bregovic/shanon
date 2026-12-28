/**
 * Převod definic objektů na popis pro UI (serializovatelný pro klientské komponenty).
 */
import { PASTE_MAX_ROWS } from "@/lib/paste-table";
import "server-only";
import { objectHref, type FieldMeta } from "@/lib/meta";
import type { FieldDef, ObjectDef } from "@/core/object";
import { registry } from "@/registry";
import type { Ctx } from "./data";
import { extFields } from "./data";
import type { T } from "./i18n";
import { FILTER_HELP } from "@/core/filter";
import { can } from "@/core/security";

export { objectHref, displayValue, type FieldMeta } from "@/lib/meta";

/** nabídka výběru modulů a objektů: moduly podle názvu, objekty modulu podle názvu */
function objectPickerMeta(exclude: string[], t: T): NonNullable<FieldMeta["objectPicker"]> {
  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, "cs");
  return {
    modules: [...registry.modules.values()]
      .filter((m) => !exclude.includes(m.id) && m.objects.length)
      .map((m) => ({ id: m.id, label: t(m.label), objects: m.objects.map((o) => ({ id: o.id, label: t(o.labelPlural) })).sort(byLabel) }))
      .sort(byLabel),
    texts: {
      choose: t("@SYS:PickChoose"),
      title: t("@SYS:PickTitle"),
      search: t("@SYS:PickSearch"),
      whole: t("@SYS:PickWhole"),
      none: t("@SYS:PickNone"),
      apply: t("@SYS:Apply"),
      cancel: t("@SYS:Cancel"),
      selected: t("@SYS:PickSelected"),
    },
  };
}

function meta(name: string, f: FieldDef, t: T, ext = false, users?: Ctx["users"], all?: Ctx["tenantUsers"]): FieldMeta {
  const e = f.edt;
  // pole typu uživatel = výběr z uživatelů firmy (stejné zobrazení jako výčet)
  if (e.user)
    return {
      name,
      label: t(f.label ?? e.label),
      help: f.help ?? e.help ? t((f.help ?? e.help)!) : undefined,
      kind: "enum",
      mandatory: !!f.mandatory,
      readOnly: !!f.readOnly,
      align: "left",
      options: (f.allUsers && all?.length ? all : users ?? []).map((u) => ({ value: u.id, label: f.allUsers && users && !users.some((x) => x.id === u.id) ? `${u.name} ${t("@SYS:UserNoAccessSuffix")}` : u.name })),
      ext,
      visibleWhen: f.visibleWhen,
    };
  return {
    name,
    label: t(f.label ?? e.label),
    help: f.help ?? e.help ? t((f.help ?? e.help)!) : undefined,
    kind: e.kind,
    mandatory: !!f.mandatory,
    readOnly: !!f.readOnly,
    maxLength: e.maxLength,
    // standard: text vlevo, čísla vpravo, data na střed
    align: e.align ?? (e.kind === "int" || e.kind === "decimal" ? "right" : e.kind === "date" || e.kind === "datetime" || e.kind === "bool" ? "center" : "left"),
    options: e.enumId
      ? registry.enums.get(e.enumId)!.values.map((v) => ({ value: v.value, label: t(v.label), color: v.color }))
      : undefined,
    refObject: e.refObject,
    noTotal: e.noTotal,
    gridNote: f.gridNote,
    mapLink: f.mapLink ? t("@SYS:Navigate") : undefined,
    dateOnlyWhen: f.dateOnlyWhen,
    refHref: e.refObject ? objectHref(e.refObject) : undefined,
    refList: e.refObject ? !opensInPage(e.refObject) : undefined,
    refNameOnly: e.refObject ? !!registry.objects.get(e.refObject)?.titleRef || undefined : undefined,
    refCodeOnly: e.refObject ? !!registry.objects.get(e.refObject)?.refCodeOnly || undefined : undefined,
    linkHref: f.linkTo?.object ? objectHref(f.linkTo.object) : undefined,
    linkList: f.linkTo?.object ? !opensInPage(f.linkTo.object) : undefined,
    linkObjectField: f.linkTo?.objectField,
    linkIdField: f.linkTo?.idField,
    ext,
    secret: f.secret,
    image: f.image,
    file: f.file ? { nameField: f.file.name } : undefined,
    pasteImages: f.pasteImages,
    optionsBy: f.optionsBy,
    objectPicker: f.objectPicker ? objectPickerMeta(f.objectPicker.exclude ?? [], t) : undefined,
    visibleWhen: f.visibleWhen,
    gridColumn: f.gridColumn,
    lookupFilter: f.lookupFilter,
    share: f.share
      ? {
          subject: t(f.share.subject),
          body: t(f.share.body),
          copyLabel: t("@SYS:CopyLink"),
          mailLabel: t("@SYS:SendLink"),
          openLabel: t("@SYS:OpenLink"),
          ...(f.share.chat ? { chatLabel: t("@SYS:ShareChat") } : {}),
          dialog: {
            title: t("@SYS:ShareTitle"),
            to: t("@SYS:ShareTo"),
            toHint: t("@SYS:ShareToHint"),
            fromDirectory: t("@SYS:ShareFromDirectory"),
            fromDirectoryHint: t("@SYS:ShareFromDirectoryHint"),
            added: t("@SYS:ShareAdded"),
            noEmails: t("@SYS:ShareNoEmails"),
            subject: t("@SYS:ShareSubject"),
            message: t("@SYS:ShareMessage"),
            send: t("@SYS:ShareSend"),
            mailApp: t("@SYS:ShareMailApp"),
            close: t("@SYS:Close"),
            sent: t("@SYS:ShareSent"),
            sentTest: t("@SYS:ShareSentTest"),
            count: t("@SYS:ShareCount"),
          },
        }
      : undefined,
  };
}

/** Pole odkazující do vypnutého modulu se v UI nezobrazují. */
export const hiddenFields = (ctx: Ctx, def: ObjectDef) =>
  Object.entries(def.fields)
    .filter(
      ([, f]) =>
        (f.edt.refObject && !f.dimSlot && !ctx.modules.has(f.edt.refObject.split(".")[0])) ||
        // pole funkce jiného modulu (položka v e-shopu) jen se zapnutým modulem
        (f.module && !ctx.modules.has(f.module)) ||
        // dimenze bez aktivní dimenze na daném pořadí se nezobrazuje
        (f.dimSlot && !ctx.dims?.some((d) => d.slot === f.dimSlot)) ||
        // pole jen pro uživatele s právem číst jiný objekt (ceny výkazů → Kontrakty)
        (f.readWith && !can(ctx.perms, f.readWith, "read")),
    )
    .map(([n]) => n);

export function fieldsMeta(ctx: Ctx, def: ObjectDef, t: T): Record<string, FieldMeta> {
  const out: Record<string, FieldMeta> = {};
  for (const [n, f] of Object.entries(def.fields)) {
    out[n] = meta(n, f, t, false, ctx.users, ctx.tenantUsers);
    // popisek dimenze = její název v tenantovi (Středisko, Zakázka…)
    const dim = f.dimSlot ? ctx.dims?.find((d) => d.slot === f.dimSlot) : undefined;
    if (dim) out[n] = { ...out[n], label: dim.name, ...(f.edt.kind === "string" ? { dimId: dim.id } : {}) };
  }
  for (const [n, f] of Object.entries(extFields(ctx, def.id))) out[n] = meta(n, f, t, true, ctx.users, ctx.tenantUsers);
  return out;
}

/** Skupiny formuláře včetně skupiny polí rozšíření. */
export function formGroups(ctx: Ctx, def: ObjectDef, t: T, meta: Record<string, FieldMeta>, hide0: string[] = []) {
  const hide = [...hide0, ...hiddenFields(ctx, def)];
  const groups = def.form.map((g) => ({
    label: t(g.label),
    fields: g.fields.filter((n) => !hide.includes(n)).map((n) => meta[n]),
    visibleWhen: g.visibleWhen,
  }));
  const ext = Object.keys(extFields(ctx, def.id));
  if (ext.length) groups.push({ label: t("@SYS:ExtensionFields"), fields: ext.map((n) => meta[n]), visibleWhen: undefined });
  return groups;
}

/** Texty pro klientské komponenty (grid, šuplík, lišta akcí). */
export function uiLabels(t: T) {
  return {
    header: { show: t("@SYS:HeaderShow"), hide: t("@SYS:HeaderHide"), saveOpen: t("@SYS:HeaderSaveOpen") },
    dims: {
      title: t("@SYS:DimsTitle"),
      account: t("@SYS:DimsAccount"),
      offset: t("@SYS:DimsOffset"),
      ok: t("@SYS:Ok"),
      cancel: t("@SYS:Cancel"),
      hint: t("@SYS:DimsHint"),
      button: t("@SYS:DimsButton"),
      tab: t("@SYS:DimsTab"),
      none: t("@SYS:DimsNone"),
      lineHint: t("@SYS:DimsLineHint"),
    },
    groups: { process: t("@SYS:GroupProcess"), print: t("@SYS:GroupPrint"), inquiry: t("@SYS:GroupInquiry"), more: t("@SYS:GroupMore"), dev: t("@SYS:GroupDev") },
    posting: {
      preview: t("@SYS:PostingPreview"),
      title: t("@SYS:PostingPreviewTitle"),
      hint: t("@SYS:PostingPreviewHint"),
      empty: t("@SYS:PostingPreviewEmpty"),
      tax: t("@SYS:PostingPreviewTax"),
      account: t("@SYS:PostingAccount"),
      debit: t("@SYS:PostingDebit"),
      credit: t("@SYS:PostingCredit"),
      text: t("@SYS:PostingText"),
      taxCode: t("@SYS:PostingTaxCode"),
      base: t("@SYS:PostingBase"),
      taxAmount: t("@SYS:PostingTaxAmount"),
      close: t("@SYS:Close"),
    },
    views: {
      filtered: t("@SYS:Filtered"),
      clear: t("@SYS:ClearFilters"),
      save: t("@SYS:SaveView"),
      saveButton: t("@SYS:Save"),
      merge: t("@SYS:Merge"),
      mergeTitle: t("@SYS:MergeTitle"),
      mergeConfirm: t("@SYS:MergeConfirm"),
      merged: t("@SYS:Merged"),
      saveTitle: t("@SYS:SaveViewTitle"),
      saveHint: t("@SYS:SaveViewHint"),
      name: t("@SYS:Name"),
      folder: t("@SYS:FavoriteFolder"),
      folderHint: t("@SYS:FavoriteFolderHint"),
      cancel: t("@SYS:Cancel"),
      opened: t("@SYS:ViewOpened"),
    },
    grid: {
      sortAsc: t("@SYS:SortAsc"),
      sortDesc: t("@SYS:SortDesc"),
      filterPlaceholder: t("@SYS:FilterPlaceholder"),
      filterOperators: t("@SYS:FilterOperators"),
      apply: t("@SYS:Apply"),
      clear: t("@SYS:Clear"),
      clearAll: t("@SYS:ClearAll"),
      loadMore: t("@SYS:LoadMore"),
      selectAllPages: t("@SYS:SelectAllRows"),
      empty: t("@SYS:Empty"),
      records: t("@SYS:Records"),
      selected: t("@SYS:Selected"),
      total: t("@SYS:Total"),
      linesUnbalanced: t("@SYS:LinesUnbalanced"),
      linesBalanced: t("@SYS:LinesBalanced"),
      linesKeys: t("@SYS:LinesKeys"),
      select: t("@SYS:Select"),
      selectAll: t("@SYS:SelectAll"),
      removeSelected: t("@SYS:RemoveSelected"),
      linesSearch: t("@SYS:LinesSearch"),
      linesShown: t("@SYS:LinesShown"),
      linesReset: t("@SYS:LinesReset"),
      linesSortHint: t("@SYS:LinesSortHint"),
      clearSelection: t("@SYS:ClearSelection"),
      newLine: t("@SYS:NewLine"),
      paste: {
        hint: t("@SYS:PasteLinesHint"),
        busy: t("@SYS:PasteBusy"),
        done: t("@SYS:PasteDone"),
        failed: t("@SYS:PasteFailed"),
        row: t("@SYS:PasteRow"),
        tooWide: t("@SYS:PasteTooWide"),
        tooMany: t("@SYS:PasteTooMany", { max: String(PASTE_MAX_ROWS) }),
        askTitle: t("@SYS:PasteAskTitle"),
        askText: t("@SYS:PasteAskText"),
        overwrite: t("@SYS:PasteOverwrite"),
        append: t("@SYS:PasteAppend"),
        cancel: t("@SYS:Cancel"),
        close: t("@SYS:Close"),
      },
      linesTab: t("@SYS:LinesTab"),
      lineOf: t("@SYS:LineOf"),
      detailKeys: t("@SYS:DetailKeys"),
      help: FILTER_HELP.map(([code, label]) => [code, t(label)] as [string, string]),
    },
    drawer: {
      save: t("@SYS:Save"),
      cancel: t("@SYS:Cancel"),
      close: t("@SYS:Close"),
      newTitle: t("@SYS:New"),
      open: t("@SYS:Open"),
      duplicate: t("@SYS:DuplicateRecord"),
      unsaved: { title: t("@SYS:UnsavedTitle"), text: t("@SYS:UnsavedText"), save: t("@SYS:Save"), discard: t("@SYS:UnsavedDiscard"), back: t("@SYS:Cancel") },
      image: { upload: t("@SYS:ImageUpload"), remove: t("@SYS:ImageRemove"), drop: t("@SYS:ImageDrop"), afterSave: t("@SYS:ImageAfterSave"), pasteHint: t("@SYS:PasteLinesHint"), pasteAfterSave: t("@SYS:PasteAfterSave"), pasteImageTip: t("@SYS:PasteImageTip"), fileDrop: t("@SYS:FileDrop"), fileAfterSave: t("@SYS:FileAfterSave"), fileOpen: t("@SYS:FileOpen"), fileNone: t("@SYS:FileNone") },
    },
    quick: { saveNext: t("@SYS:QuickSaveNext"), close: t("@SYS:Close"), day: t("@SYS:QuickDay"), empty: t("@SYS:QuickEmpty"), hint: t("@SYS:QuickHint"), total: t("@SYS:Total") },
    history: {
      history: t("@SYS:History"),
      noHistory: t("@SYS:NoHistory"),
      close: t("@SYS:Close"),
      actions: { create: t("@SYS:Created"), update: t("@SYS:Updated"), delete: t("@SYS:Deleted"), docuref: t("@SYS:AttachmentChange") },
    },
    recordMails: {
      mails: t("@SYS:Communication"),
      noMails: t("@SYS:NoCommunication"),
      close: t("@SYS:Close"),
      resend: t("@SYS:ResendMail"),
      sentTo: t("@SYS:MailActualTo"),
      status: { sent: t("@SYS:MailLogSent"), test: t("@SYS:MailLogTest"), failed: t("@SYS:MailLogFailed"), notConfigured: t("@SYS:MailLogNotConfigured") },
      delivery: {
        pending: t("@SYS:MailDeliveryPending"),
        delivered: t("@SYS:MailDeliveryDelivered"),
        delayed: t("@SYS:MailDeliveryDelayed"),
        bounced: t("@SYS:MailDeliveryBounced"),
        complained: t("@SYS:MailDeliveryComplained"),
        unknown: t("@SYS:MailDeliveryUnknown"),
      },
    },
    favorites: { add: t("@SYS:AddFavorite"), remove: t("@SYS:RemoveFavorite") },
    export: t("@SYS:Export"),
    importer: {
      import: t("@SYS:Import"),
      title: t("@SYS:ImportTitle"),
      help: t("@SYS:ImportHelp"),
      template: t("@SYS:ImportTemplate"),
      templateData: t("@SYS:ImportTemplateData"),
      check: t("@SYS:ImportCheck"),
      run: t("@SYS:ImportRun"),
      columns: t("@SYS:ImportColumns"),
      ignored: t("@SYS:ImportIgnored"),
      computed: t("@SYS:ImportComputed"),
      missing: t("@SYS:ImportMissing"),
      row: t("@SYS:ImportRow"),
      column: t("@SYS:ImportColumn"),
      message: t("@SYS:ImportMessage"),
      checkOk: t("@SYS:ImportCheckOk"),
      done: t("@SYS:ImportDone"),
      failed: t("@SYS:ImportFailed"),
      close: t("@SYS:Close"),
      images: t("@SYS:ImportImages"),
      imagesCount: t("@SYS:ImportImagesCount"),
      imagesFolder: t("@SYS:ImportImagesFolder"),
      imagesFiles: t("@SYS:ImportImagesFiles"),
      warnings: t("@SYS:ImportWarnings"),
      mapping: t("@SYS:ImportMapping"),
      mappingNone: t("@SYS:ImportMappingNone"),
      mappingDetected: t("@SYS:ImportMappingDetected"),
      fileResult: t("@SYS:ImportFileResult"),
    },
    bulkEdit: { button: t("@SYS:BulkEdit"), title: t("@SYS:BulkEditTitle"), hint: t("@SYS:BulkEditHint"), apply: t("@SYS:BulkEditApply") },
    attachmentPreview: { show: t("@SYS:AttachmentPreview"), none: t("@SYS:AttachmentPreviewNone"), open: t("@SYS:AttachmentPreviewOpen"), close: t("@SYS:Close") },
    docuref: {
      attachments: t("@SYS:Attachments"),
      addNote: t("@SYS:AddNote"),
      uploadFile: t("@SYS:UploadFile"),
      noAttachments: t("@SYS:NoAttachments"),
      title: t("@SYS:Title"),
      note: t("@SYS:Notes"),
      save: t("@SYS:Save"),
      cancel: t("@SYS:Cancel"),
      close: t("@SYS:Close"),
      delete: t("@SYS:Delete"),
      fromSource: t("@SYS:AttachmentFrom"),
      docType: t("@SYS:AttachmentType"),
      docTypes: { "": t("@SYS:AttachmentGeneral"), signature: t("@SYS:AttachmentSignature") },
      internal: t("@SYS:AttachmentInternal"),
      internalHint: t("@SYS:AttachmentInternalHint"),
    },
    actions: {
      new: t("@SYS:New"),
      print: t("@PRT:Print"),
      duplicate: t("@SYS:DuplicateRecord"),
      edit: t("@SYS:Edit"),
      delete: t("@SYS:Delete"),
      refresh: t("@SYS:Refresh"),
      save: t("@SYS:Save"),
      cancel: t("@SYS:Cancel"),
      saved: t("@SYS:Saved"),
      confirmDelete: t("@SYS:ConfirmDelete"),
      deleteChecking: t("@SYS:DeleteChecking"),
      deleteAllOk: t("@SYS:DeleteAllOk"),
      deleteOne: t("@SYS:DeleteOne"),
      deleteWithLines: t("@SYS:DeleteWithLines"),
      deleteSomeOk: t("@SYS:DeleteSomeOk"),
      deleteNoneOk: t("@SYS:DeleteNoneOk"),
      deleteUsedIn: t("@SYS:DeleteUsedIn"),
      deleteCount: t("@SYS:DeleteCount"),
    },
  };
}

export type UiLabels = ReturnType<typeof uiLabels>;

/** Otevírá se záznam objektu na celé stránce (doklad s řádky nebo akcemi), nebo v šuplíku nad seznamem? */
export function opensInPage(objectId: string): boolean {
  const d = registry.objects.get(objectId);
  return !d || !!d.lines?.length || !!d.actions?.length || !!d.systemOnly;
}

/** Popisky obrazovky Vychystávání (e-shop). */
export function pickingLabels(t: T) {
  return {
    byOrder: t("@SHOP:PickByOrder"),
    byItem: t("@SHOP:PickByItem"),
    noDate: t("@SHOP:PickNoDate"),
    none: t("@SHOP:PickNone"),
    ordered: t("@SHOP:OrderedQty"),
    max: t("@SHOP:MaxQty"),
    actual: t("@SHOP:PickedQty"),
    weigh: t("@SHOP:Weigh"),
    done: t("@SHOP:PickDone"),
    asap: t("@SHOP:PickupAsap"),
    readScale: t("@SHOP:ReadScale"),
    save: t("@SYS:Save"),
    cancel: t("@SYS:Cancel"),
    missing: t("@SHOP:PickMissing"),
    undo: t("@SHOP:PickUndo"),
    complete: t("@SHOP:PickComplete"),
    completed: t("@SHOP:PickCompleted"),
    total: t("@SHOP:PickTotal"),
    inOrders: t("@SHOP:PickInOrders"),
    connectScale: t("@SHOP:ConnectScale"),
    scaleNotStable: t("@SHOP:ScaleNotStable"),
    refresh: t("@SYS:Refresh"),
    status: {
      paid: t("@SHOP:StatusPaid"),
      toPick: t("@SHOP:StatusToPick"),
      picking: t("@SHOP:StatusPicking"),
      pending: t("@SHOP:PickPending"),
      picked: t("@SHOP:PickPicked"),
      missingS: t("@SHOP:PickMissing"),
    },
  };
}
export type PickingLabels = ReturnType<typeof pickingLabels>;
