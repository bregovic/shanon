/**
 * Pracovní výkazy a kontrakty: výkaz = fakturační období (společné), řádek (den, popis, činnost, hodiny) dostane
 * kontrakt z činnosti, sazbu a měnu z kontraktu, hodiny se zaokrouhlí nahoru podle kontraktu. Řádek bez výkazu dostane
 * nejnovější otevřený výkaz (obsahující jeho datum), jinak se založí výkaz za měsíc.
 * Vyfakturovat: výkaz → faktura za každý kontrakt; kontrakt → jeho řádky do data. Řádek za činnost a sazbu.
 */
import { UserError, type DataApi, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { fromCents, mulCents, sumCents, toScaled } from "@/core/money";
import ExcelJS from "exceljs";

const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : "");
const monthStart = (v: unknown) => `${day(v).slice(0, 7)}-01`;
const monthEnd = (v: unknown) => {
  const [y, m] = day(v).slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
/** „Prosinec 2026“ */
const monthName = (v: unknown) => {
  const t = new Intl.DateTimeFormat("cs-CZ", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${monthStart(v)}T00:00:00Z`));
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const hoursText = (scaled: bigint) => fromCents(scaled);
/** množství se 4 místy → text bez zbytečných nul */
const qtyText = (n: bigint) => {
  const neg = n < BigInt(0);
  const a = neg ? -n : n;
  const s = `${a / BigInt(10000)}.${(a % BigInt(10000)).toString().padStart(4, "0")}`.replace(/\.?0+$/, "");
  return neg ? `-${s}` : s;
};
const empty = (v: unknown) => v === null || v === undefined || v === "";

/** Jednotka znamená hodiny (h, hod, hodina…) — činnost se pak vykazuje v hodinách. */
export function isHourUnit(code: unknown): boolean {
  return ["h", "hod", "hodina", "hodiny", "hodin", "hr", "hrs", "hour", "hours"].includes(String(code ?? "").trim().toLowerCase().replace(/\.$/, ""));
}

/** Zaměstnanec přihlášeného uživatele (vazba na kartě zaměstnance). */
async function myEmployee(data: DataApi, userId: string): Promise<string | null> {
  if (!userId) return null;
  const [e] = await data.find("hr.employee", { userId }, { take: 1 });
  return e ? String(e.id) : null;
}

/** Hodiny zaokrouhlené nahoru na násobek (0 = beze změny). */
export function roundHours(hours: unknown, step: unknown): string {
  const h = toScaled(hours, 2);
  const s = toScaled(step ?? 0, 2);
  if (s <= BigInt(0) || h <= BigInt(0)) return hoursText(h);
  return hoursText(((h + s - BigInt(1)) / s) * s);
}

/** Součty výkazu z jeho řádků. */
async function refreshTimesheet(data: DataApi, timesheetId: unknown) {
  if (!timesheetId) return;
  const lines = await data.find("hr.timesheetLine", { timesheetId: String(timesheetId) }, { take: 10000 });
  const total = sumCents(lines.map((l) => toScaled(l.hours, 2)));
  const billable = sumCents(lines.filter((l) => l.billable !== false).map((l) => toScaled(l.hours, 2)));
  await data.update("hr.timesheet", String(timesheetId), { totalHours: hoursText(total), billableHours: hoursText(billable) });
}

/** Výkaz pro řádek: nejnovější otevřený s datem v období, jinak nejnovější otevřený, jinak nový za měsíc data. */
async function timesheetFor(data: DataApi, date: unknown): Promise<string> {
  const d = day(date) || new Date().toISOString().slice(0, 10);
  const open = await data.find("hr.timesheet", { status: "open" }, { take: 50, orderBy: { period: "desc" } });
  const hit = open.find((t) => day(t.period) <= d && (!t.periodTo || day(t.periodTo) >= d)) ?? open[0];
  if (hit) return String(hit.id);
  return String((await data.create("hr.timesheet", { period: monthStart(d), periodTo: monthEnd(d) })).id);
}

/** Vyfakturovaný výkaz, kterému se řádky vrátily k fakturaci (smazaná faktura) → zpět Uzavřený. */
async function syncTimesheetStatus(data: DataApi, ids: Iterable<unknown>) {
  for (const id of new Set([...ids].filter(Boolean).map(String))) {
    const ts = await data.get("hr.timesheet", id);
    if (ts?.status !== "invoiced") continue;
    const open = await data.find("hr.timesheetLine", { timesheetId: id, billable: true, status: "open" }, { take: 1 });
    if (open.length) await data.update("hr.timesheet", id, { status: "closed" });
  }
}

/** Koncept faktury za řádky jednoho kontraktu (řádek faktury za činnost a sazbu), řádky → Vyfakturováno. */
async function invoiceLines(ctx: { data: DataApi; t: (l: string, p?: Record<string, string>) => string }, c: RecordData, lines: RecordData[]) {
  const acts = new Map((await ctx.data.find("hr.activity", { contractId: String(c.id) }, { take: 1000 })).map((a) => [String(a.id), a]));
  // řádek faktury za činnost, sazbu a jednotku (pořadí podle prvního výskytu)
  const groups = new Map<string, { act: RecordData | undefined; rate: string; unitId: unknown; hours: bigint; qty: bigint }>();
  for (const l of lines) {
    const key = `${l.activityId ?? ""}|${l.rate ?? "0"}|${l.unitId ?? ""}`;
    const g = groups.get(key) ?? { act: acts.get(String(l.activityId ?? "")), rate: String(l.rate ?? "0"), unitId: l.unitId ?? null, hours: BigInt(0), qty: BigInt(0) };
    g.hours += toScaled(l.hours, 2);
    g.qty += toScaled(empty(l.qty) ? l.hours : l.qty, 4);
    groups.set(key, g);
  }
  const from = day(lines[0].date);
  const inv = await ctx.data.create("ar.invoice", {
    customerId: c.customerId,
    currencyId: c.currencyId ?? null,
    description: ctx.t("@HR:InvoiceText", { from, to: day(lines[lines.length - 1].date) }).slice(0, 255),
  });
  for (const g of groups.values()) {
    await ctx.data.create("ar.invoiceLine", {
      invoiceId: inv.id,
      itemId: g.act?.itemId ?? null,
      description: String(g.act?.name ?? c.name).slice(0, 255),
      qty: qtyText(g.qty),
      ...(g.unitId ? { unitId: g.unitId } : {}),
      unitPrice: g.rate,
    });
  }
  for (const l of lines) await ctx.data.update("hr.timesheetLine", String(l.id), { status: "invoiced", invoiceId: inv.id });
  await syncTimesheetStatus(ctx.data, lines.map((l) => l.timesheetId));
  const fresh = (await ctx.data.get("ar.invoice", String(inv.id)))!;
  return { id: String(inv.id), num: String(fresh.invoiceNum ?? ""), hours: hoursText(sumCents([...groups.values()].map((g) => g.hours))) };
}

/** Výkaz řádku: zadaný, jinak nejnovější otevřený (s datem v období), jinak nový za měsíc; do uzavřeného nový řádek ne. */
async function placeLine(data: DataApi, d: RecordData, isNew: boolean): Promise<void> {
  if (!d.timesheetId) d.timesheetId = await timesheetFor(data, d.date);
  if (isNew) {
    const ts = await data.get("hr.timesheet", String(d.timesheetId));
    if (ts && ts.status !== "open") throw new UserError("@HR:TimesheetClosed", { num: String(ts.timesheetNum) });
  }
}

/** Řádky k fakturaci: otevřené, fakturovatelné, s nenulovým množstvím. */
const toInvoice = (lines: RecordData[]) => lines.filter((l) => toScaled(empty(l.qty) ? l.hours : l.qty, 4) > BigInt(0));

export const timesheetHandlers: Record<string, ObjectHandlers> = {
  "hr.employee": {
    async beforeSave(ctx, d) {
      if (!d.userId) return;
      const other = (await ctx.data.find("hr.employee", { userId: String(d.userId) }, { take: 2 })).find((e) => e.id !== d.id);
      if (other) return { userId: "@HR:UserTaken" };
    },
  },
  "hr.contract": {
    beforeSave(_ctx, d): ValidationErrors | void {
      if (d.validFrom && d.validTo && day(d.validTo) < day(d.validFrom)) return { validTo: "@SYS:InvalidValue" };
    },
    actions: {
      async invoice(ctx, c, _file, input) {
        const to = day(input?.dateTo) || new Date().toISOString().slice(0, 10);
        if (!c.customerId) throw new UserError("@HR:NoCustomer");
        const lines = toInvoice(await ctx.data.find("hr.timesheetLine", { contractId: String(c.id), status: "open", billable: true, date: { lte: to } }, { take: 10000, orderBy: { date: "asc" } }));
        if (!lines.length) throw new UserError("@HR:NothingToInvoice", { num: String(c.contractNum), date: to });
        const r = await invoiceLines(ctx, c, lines);
        return { open: { object: "ar.invoice", id: r.id }, message: ctx.t("@HR:Invoiced", { num: r.num, hours: r.hours }) };
      },
    },
  },
  "hr.activity": {
    // položka doplní prázdný kód, název a sazbu (prodejní cena)
    async beforeSave(ctx, d): Promise<ValidationErrors | void> {
      const item = d.itemId ? await ctx.data.get("inv.item", String(d.itemId)) : null;
      if (item) {
        if (!d.code) d.code = String(item.itemNum ?? "").toUpperCase().slice(0, 20);
        if (!d.name) d.name = String(item.name ?? "").slice(0, 120);
        if (empty(d.rate)) d.rate = item.priceNet ?? item.salesPrice ?? null; // bez DPH (cena položky může být s DPH)
        if (empty(d.unitId)) d.unitId = item.unitId ?? null;
      }
      const e: ValidationErrors = {};
      if (!d.code) e.code = "@SYS:Required";
      if (!d.name) e.name = "@SYS:Required";
      if (Object.keys(e).length) return e;
    },
  },
  "hr.timesheet": {
    beforeSave(_ctx, d): ValidationErrors | void {
      if (!d.period) return { period: "@SYS:Required" };
      if (!d.periodTo) d.periodTo = monthEnd(d.period);
      if (day(d.periodTo) < day(d.period)) return { periodTo: "@SYS:InvalidValue" };
      if (!d.name) d.name = monthName(d.period);
    },
    actions: {
      async close(ctx, ts) {
        await ctx.data.update("hr.timesheet", String(ts.id), { status: "closed" });
      },
      async reopen(ctx, ts) {
        if (ts.status === "invoiced") throw new UserError("@HR:TimesheetInvoicedReopen");
        await ctx.data.update("hr.timesheet", String(ts.id), { status: "open" });
      },
      // faktura za každý kontrakt výkazu (jen fakturovatelné, dosud nevyfakturované řádky)
      async invoice(ctx, ts) {
        const lines = toInvoice(await ctx.data.find("hr.timesheetLine", { timesheetId: String(ts.id), status: "open", billable: true }, { take: 10000, orderBy: { date: "asc" } }));
        if (!lines.length) throw new UserError("@HR:NothingToInvoiceTs", { num: String(ts.timesheetNum) });
        const byContract = new Map<string, RecordData[]>();
        for (const l of lines) byContract.set(String(l.contractId), [...(byContract.get(String(l.contractId)) ?? []), l]);
        const done: string[] = [];
        for (const [cid, ls] of byContract) {
          const c = await ctx.data.get("hr.contract", cid);
          if (!c) continue;
          if (!c.customerId) throw new UserError("@HR:NoCustomer");
          done.push((await invoiceLines(ctx, c, ls)).id);
        }
        // nefakturovatelné řádky výkaz neblokují — po fakturaci je uzavřený jako celek
        await ctx.data.update("hr.timesheet", String(ts.id), { status: "invoiced" });
        const msg = ctx.t("@HR:InvoicedTs", { num: String(ts.timesheetNum), count: String(done.length) });
        return done.length === 1 ? { open: { object: "ar.invoice", id: done[0] }, message: msg } : { message: msg };
      },
    },
  },
  "hr.timesheetLine": {
    /**
     * Import: řádky bez výkazu dostanou otevřený výkaz, který pokrývá celé období souboru (nejstarší – nejnovější
     * datum); když žádný není, založí se výkaz právě na toto období.
     */
    async importDefaults(ctx, rows) {
      const dates = rows.filter((r) => !r.timesheetId).map((r) => day(r.date)).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
      if (!dates.length) return;
      const from = dates[0];
      const to = dates[dates.length - 1];
      const open = await ctx.data.find("hr.timesheet", { status: "open" }, { take: 200, orderBy: { period: "desc" } });
      const hit = open.find((t) => day(t.period) <= from && day(t.periodTo || monthEnd(t.period)) >= to);
      if (hit) return { timesheetId: hit.id };
      // období v jednom měsíci = název měsíce (doplní výkaz), přes víc měsíců = od – do
      const cz = (x: string) => `${Number(x.slice(8, 10))}. ${Number(x.slice(5, 7))}. ${x.slice(0, 4)}`;
      const name = from.slice(0, 7) === to.slice(0, 7) ? null : `${cz(from)} – ${cz(to)}`;
      const ts = await ctx.data.create("hr.timesheet", { period: from, periodTo: to, ...(name ? { name } : {}) });
      return { timesheetId: ts.id };
    },
    async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
      const data = ctx.data;
      if (!d.employeeId) d.employeeId = await myEmployee(data, ctx.userId);
      if (!d.employeeId) return { employeeId: "@HR:NoEmployee" };
      let act = d.activityId ? await data.get("hr.activity", String(d.activityId)) : null;
      // kontrakt = kontrakt činnosti (zaměstnanec vybírá jen činnost)
      if (act && (!d.contractId || isNew)) d.contractId = act.contractId;
      const c = d.contractId ? await data.get("hr.contract", String(d.contractId)) : null;
      if (!c) {
        if (d.contractId) return { contractId: "@SYS:InvalidValue" };
        // vlastní práce bez kontraktu (spolupracovník na stavbě firmy): nefakturovatelná, jen hodiny
        if (empty(d.hours)) return { hours: "@HR:HoursRequired" };
        Object.assign(d, { activityId: null, byQty: false, qty: null, unitId: null, billable: false, rate: null, amount: null, currencyId: null, customerId: null, hours: roundHours(d.hours, 0) });
        return placeLine(data, d, isNew);
      }
      if ((c.validFrom && day(d.date) < day(c.validFrom)) || (c.validTo && day(d.date) > day(c.validTo))) return { date: "@HR:ContractNotValid" };
      if (!act) {
        // jediná činnost kontraktu pro zaměstnance = doplnit (import bez sloupce činnosti)
        const mine = (await data.find("hr.activity", { contractId: String(c.id), active: true }, { take: 50 })).filter((a) => !a.employeeId || a.employeeId === d.employeeId);
        if (mine.length === 1) act = mine[0];
      }
      if (act) {
        if (act.contractId !== c.id) return { activityId: "@HR:ActivityOtherContract" };
        if (act.employeeId && act.employeeId !== d.employeeId) return { activityId: "@HR:ActivityOtherEmployee" };
        d.activityId = act.id;
      }
      // jednotka činnosti: hodiny → množství = zaokrouhlené hodiny; jinak množství (m², ks), hodiny jen čas navíc
      const unit = act?.unitId ? await data.get("inv.unit", String(act.unitId)) : null;
      d.byQty = !!unit && !isHourUnit(unit.code);
      if (d.byQty) {
        if (empty(d.qty) || toScaled(d.qty, 4) <= BigInt(0)) return { qty: "@HR:QtyRequired" };
        d.qty = qtyText(toScaled(d.qty, 4));
        d.hours = roundHours(d.hours ?? 0, c.roundingHours);
      } else {
        if (empty(d.hours)) return { hours: "@HR:HoursRequired" };
        d.hours = roundHours(d.hours, c.roundingHours);
        // hodinová činnost: množství = hodiny, nevede se zvlášť (sloupec Množství je jen pro jednotky)
        d.qty = null;
      }
      d.unitId = unit?.id ?? null;
      d.billable = act?.billable === false ? false : d.billable !== false;
      d.rate = act?.rate ?? null;
      d.amount = d.rate === null ? null : fromCents(mulCents(empty(d.qty) ? d.hours : d.qty, 4, d.rate, 2));
      d.currencyId = c.currencyId ?? null;
      d.customerId = c.customerId ?? null;
      return placeLine(data, d, isNew);
    },
    async afterSave(ctx, d) {
      await refreshTimesheet(ctx.data, d.timesheetId);
    },
    async afterDelete(ctx, d) {
      await refreshTimesheet(ctx.data, d.timesheetId);
    },
  },
  // smazaný koncept faktury: řádky výkazů znovu k fakturaci (před smazáním — odkaz faktury by ho zablokoval)
  "ar.invoice": {
    /** E-mail faktury: řádky výkazů, které se do ní vyfakturovaly, jako Excel v příloze. */
    async mailAttachments(ctx, inv) {
      if (!ctx.modules?.has("hr")) return [];
      const lines = (await ctx.data.find("hr.timesheetLine", { invoiceId: String(inv.id) }, { take: 10000 })).sort((a, b) => day(a.date).localeCompare(day(b.date)));
      if (!lines.length) return [];
      return [{ name: `${ctx.t("@HR:TimesheetLines")} ${String(inv.invoiceNum ?? "")}.xlsx`.replace(/[^\p{L}\d .-]+/gu, "_"), type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", data: await timesheetXlsx(ctx, lines) }];
    },
    async beforeDelete(ctx, inv) {
      if (!ctx.modules?.has("hr")) return;
      const lines = await ctx.data.find("hr.timesheetLine", { invoiceId: String(inv.id) }, { take: 10000 });
      for (const l of lines) await ctx.data.update("hr.timesheetLine", String(l.id), { status: "open", invoiceId: null });
      await syncTimesheetStatus(ctx.data, lines.map((l) => l.timesheetId));
    },
  },
};

/** Excel s řádky výkazu (příloha e-mailu faktury): datum, popis, činnost, zaměstnanec, hodiny, množství, sazba, částka, součty. */
async function timesheetXlsx(ctx: Parameters<NonNullable<ObjectHandlers["mailAttachments"]>>[0], lines: RecordData[]): Promise<Buffer> {
  const ids = (f: string) => [...new Set(lines.map((l) => l[f]).filter(Boolean).map(String))];
  const name = async (obj: string, f: string, label: (r: RecordData) => string) =>
    new Map((ids(f).length ? await ctx.data.find(obj, { id: { in: ids(f) } }, { take: 5000 }) : []).map((r) => [String(r.id), label(r)]));
  const acts = await name("hr.activity", "activityId", (r) => String(r.name ?? r.code ?? ""));
  const emps = await name("hr.employee", "employeeId", (r) => [r.firstName, r.lastName].filter(Boolean).join(" ") || String(r.name ?? r.personalNum ?? ""));
  const units = await name("inv.unit", "unitId", (r) => String(r.code ?? ""));
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(ctx.t("@HR:TimesheetLines").slice(0, 31));
  ws.columns = [
    { header: ctx.t("@SYS:Date"), key: "date", width: 12, style: { numFmt: "d.m.yyyy" } },
    { header: ctx.t("@SYS:Description"), key: "description", width: 50 },
    { header: ctx.t("@HR:Activity"), key: "activity", width: 28 },
    { header: ctx.t("@HR:Employee"), key: "employee", width: 22 },
    { header: ctx.t("@HR:Hours"), key: "hours", width: 10, style: { numFmt: "0.00" } },
    { header: ctx.t("@HR:Qty"), key: "qty", width: 10, style: { numFmt: "0.##" } },
    { header: ctx.t("@HR:Unit"), key: "unit", width: 8 },
    { header: ctx.t("@HR:Rate"), key: "rate", width: 12, style: { numFmt: "#,##0.00" } },
    { header: ctx.t("@HR:Amount"), key: "amount", width: 14, style: { numFmt: "#,##0.00" } },
  ];
  const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
  for (const l of lines)
    ws.addRow({
      date: l.date ? new Date(`${day(l.date)}T00:00:00Z`) : null,
      description: String(l.description ?? ""),
      activity: acts.get(String(l.activityId ?? "")) ?? "",
      employee: emps.get(String(l.employeeId ?? "")) ?? "",
      hours: num(l.hours),
      qty: num(l.qty),
      unit: l.qty !== null && l.qty !== undefined ? (units.get(String(l.unitId ?? "")) ?? "") : "",
      rate: num(l.rate),
      amount: num(l.amount),
    });
  const sum = (k: string) => fromCents(sumCents(lines.map((l) => toScaled(l[k] ?? 0, 2))));
  const total = ws.addRow({ description: ctx.t("@SYS:Total"), hours: Number(sum("hours")), amount: Number(sum("amount")) });
  total.font = { bold: true };
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}
