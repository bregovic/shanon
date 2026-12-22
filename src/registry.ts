/**
 * Registr všech modulů a rozšíření. Nový modul = přidat sem.
 */
import { buildLabelTable } from "@/core/labels";
import { buildRegistry, extensionModule } from "@/core/module";
import { setAppRegistry } from "@/core/registry-ref";
import { ADMIN_ONLY } from "@/core/security";
import gab from "@/modules/gab";
import gl from "@/modules/gl";
import { glHandlers } from "@/modules/gl/posting";
import { journalHandlers } from "@/modules/gl/journal";
import { dimensionHandlers, dimensionJobs } from "@/modules/gl/dimensions";
import { rateJobs, sysHandlers } from "@/modules/sys/currency";
import { batchHandlers } from "@/modules/sys/batch";
import sys, { BatchClass, DataObject, NumberedObject, SecurityTarget, ShareableObject } from "@/modules/sys";
import { DATA_KINDS, dataKinds } from "@/core/data-kind";
import tax from "@/modules/tax";
import ar, { ar as arLedger } from "@/modules/ar";
import ap, { ap as apLedger } from "@/modules/ap";
import bank from "@/modules/bank";
import inv from "@/modules/inv";
import { invHandlers } from "@/modules/inv/handlers";
import pos from "@/modules/pos";
import cash from "@/modules/cash";
import prt, { PrintDocType, prtHandlers } from "@/modules/prt";
import { advancePrintable, agreementPrintable, invoicePrintable, orderPrintable, receiptPrintable, shiftPrintable, taxDocPrintable, vatPaymentPrintable } from "@/modules/prt/printables";
import { isdocHandlers } from "@/modules/prt/isdoc";
import { cashHandlers } from "@/modules/cash/handlers";
import { posHandlers } from "@/modules/pos/sale";
import { receiptFixHandlers } from "@/modules/pos/receipt-fix";
import { basketHandlers } from "@/modules/pos/basket";
import int from "@/modules/int";
import { PrintRuleDoc } from "@/modules/int/devices";
import whs from "@/modules/whs";
import { whsHandlers } from "@/modules/whs/stock";
import { intHandlers, intJobs } from "@/modules/int/drivers";
import { documentResultHandlers } from "@/modules/int/documents";
import { deviceHandlers } from "@/modules/int/device-handlers";
import { registrationHandlers } from "@/modules/int/registration";
import { docFeedbackHandlers } from "@/modules/int/doc-feedback";
import org, { orgHandlers } from "@/modules/org";
import { aresHandlers } from "@/modules/gab/registry-lookup";
import { contactHandlers } from "@/modules/gab/contacts";
import { calendarHandlers } from "@/modules/gab/calendar";
import { mailingListHandlers } from "@/modules/gab/mailing-list";
import { holidayHandlers } from "@/modules/gab/holidays";
import { subjectMergeHandlers } from "@/modules/gab/subject-merge";
import { travelHandlers } from "@/modules/gab/travel";
import { autoSettleHandlers } from "@/modules/gab/auto-settle";
import { expenseItemHandlers } from "@/modules/gab/expense-items";
import { transferHandlers } from "@/modules/gab/settle-transfers";
import { shoppingHandlers } from "@/modules/gab/shopping";
import { attendeeHandlers } from "@/modules/gab/attendees";
import qa, { qaHandlers } from "@/modules/qa";
import { bankHandlers } from "@/modules/bank/handlers";
import { paymentHandlers } from "@/modules/bank/payments";
import { vatReturnHandlers } from "@/modules/tax/vat-return";
import { vatPaymentHandlers } from "@/modules/tax/vat-payment";
import { journalTaxHandlers } from "@/modules/tax/journal-tax";
import { compositeTaxHandlers } from "@/modules/tax/composite";
import { portalHandlers } from "@/modules/int/portal";
import shop from "@/modules/shop";
import { shopHandlers } from "@/modules/shop/handlers";
import { nonPayerHandlers, taxRefs } from "@/modules/tax/non-payer";
import subjectRating from "@/extensions/subject-rating";
import dary from "@/extensions/dary";
import fgt from "@/extensions/fgt";
import wf from "@/modules/wf";
import { wfHandlers } from "@/modules/wf/work";
import hr from "@/modules/hr";
import fa from "@/modules/fa";
import { faHandlers } from "@/modules/fa/handlers";
import { hrHandlers } from "@/modules/hr/handlers";
import { attendanceHandlers } from "@/modules/hr/attendance";
import { timesheetHandlers } from "@/modules/hr/timesheet";
import { payInvoiceHandlers } from "@/modules/bank/pay-invoice";
import dms, { DMS_FIELDS, DmsSourceField, DmsSourceObject } from "@/modules/dms";
import { dmsHandlers } from "@/modules/dms/handlers";

export const extensions = [subjectRating, dary, fgt];
/** moduly jádra a moduly rozšíření (vlastní tabulky rozšíření; zapínají se s rozšířením po firmách) */
export const modules = [sys, prt, org, gab, gl, tax, inv, ar, ap, bank, cash, pos, whs, int, shop, wf, hr, fa, dms, qa, ...extensions.flatMap((x) => extensionModule(x) ?? [])];

// dávkové úlohy modulů (definice vedle logiky, ke které patří)
sys.jobs = rateJobs;
gl.jobs = dimensionJobs;
int.jobs = intJobs;
// tisknutelné doklady (definice v Tiskových sestavách, data z modulu dokladu)
ar.printables = [invoicePrintable, advancePrintable, taxDocPrintable, agreementPrintable, orderPrintable];
pos.printables = [receiptPrintable, shiftPrintable];
tax.printables = [vatPaymentPrintable];
PrintDocType.values = modules.flatMap((m) => (m.printables ?? []).map((p) => ({ value: p.id, label: p.label })));
PrintRuleDoc.values = [...PrintDocType.values, { value: "*", label: "@INT:PrintAllDocs" }];
BatchClass.values = modules.flatMap((m) => (m.jobs ?? []).map((j) => ({ value: j.id, label: j.label })));

// agendy, jejichž přílohy jdou do složek DMS (vše kromě systému a DMS samotného)
DmsSourceObject.values = modules.filter((m) => m.id !== "sys" && m.id !== "dms").flatMap((m) => m.objects.filter((o) => !o.adminOnly).map((o) => ({ value: o.id, label: o.labelPlural })));
// pole agend pro metadata DMS: nabídka polí podle agendy (bez tajných údajů, obrázků a souborů)
for (const v of DmsSourceObject.values) {
  const o = modules.flatMap((m) => m.objects).find((x) => x.id === v.value)!;
  DMS_FIELDS[o.id] = Object.entries(o.fields).filter(([n, f]) => !f.secret && !f.image && !f.file && f.edt.kind !== "text" && n.length <= 40).map(([n]) => n);
  for (const n of DMS_FIELDS[o.id]) if (!DmsSourceField.values.some((x) => x.value === n)) DmsSourceField.values.push({ value: n, label: o.fields[n].label ?? o.fields[n].edt.label });
}

// cíle oprávnění = všechny moduly a jejich objekty (modul, pak jeho objekty)
SecurityTarget.values = modules.flatMap((m) => [
  { value: m.id, label: m.label },
  ...m.objects.filter((o) => !o.adminOnly).map((o) => ({ value: o.id, label: o.labelPlural })),
]);

// číselníky sdílitelné ve virtuální společnosti
ShareableObject.values = modules.flatMap((m) => m.objects.filter((o) => o.shareable).map((o) => ({ value: o.id, label: o.labelPlural })));

// objekty s automatickým číslováním (pro pole Použití u číselné řady)
NumberedObject.values = modules.flatMap((m) =>
  m.objects.filter((o) => o.numberSeq).map((o) => ({ value: o.id, label: o.labelPlural })),
);

export const registry = buildRegistry(modules, extensions, [sysHandlers, glHandlers, journalHandlers, journalTaxHandlers, compositeTaxHandlers, arLedger.handlers, apLedger.handlers, bankHandlers, vatReturnHandlers, vatPaymentHandlers, invHandlers, posHandlers, receiptFixHandlers, intHandlers, documentResultHandlers, deviceHandlers, registrationHandlers, docFeedbackHandlers, orgHandlers, aresHandlers, contactHandlers, calendarHandlers, mailingListHandlers, holidayHandlers, subjectMergeHandlers, attendeeHandlers, travelHandlers, expenseItemHandlers, transferHandlers, shoppingHandlers, autoSettleHandlers, qaHandlers, dimensionHandlers, batchHandlers, basketHandlers, cashHandlers, prtHandlers, whsHandlers, paymentHandlers, payInvoiceHandlers, isdocHandlers, portalHandlers, shopHandlers, nonPayerHandlers, wfHandlers, hrHandlers, timesheetHandlers, attendanceHandlers, faHandlers, dmsHandlers]);
// druhy dat objektů firmy (čištění testovací firmy, přenos při go-live) — Správa systému → Druhy dat; i objekty rozšíření
for (const [id, info] of dataKinds([...registry.objects.values()])) if (registry.objects.get(id)?.scope === "company") DATA_KINDS.set(id, info);
DataObject.values.push(...[...DATA_KINDS.keys()].map((id) => ({ value: id, label: registry.objects.get(id)!.labelPlural })));

// odkazy na daňové kódy, skupiny DPH a položky DPH (zjednodušení DPH pro neplátce maže jen nepoužité)
for (const o of registry.objects.values())
  for (const [name, f] of Object.entries(o.fields)) {
    if (f.edt.refObject === "tax.taxCode") taxRefs.codes.push([o.id, name]);
    if (f.edt.refObject === "tax.taxGroup") taxRefs.groups.push([o.id, name]);
    if (f.edt.refObject === "tax.itemTaxGroup") taxRefs.items.push([o.id, name]);
  }

for (const o of registry.objects.values()) if (o.adminOnly) ADMIN_ONLY.add(o.id);

/** prefix labelů modulu = id velkými písmeny (gab → @GAB:…) */
export const labelFiles = [
  ...modules.filter((m) => !m.extension).map((m) => ({ prefix: m.id.toUpperCase(), labels: m.labels })),
  ...extensions.map((x) => ({ prefix: x.labelPrefix, labels: x.labels })),
];

export const labelTable = buildLabelTable(labelFiles);
setAppRegistry(registry);
