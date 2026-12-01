/**
 * Pracovní výkazy a kontrakty: řádek výkazu (den, kontrakt, činnost, hodiny) dostane sazbu a měnu z kontraktu,
 * hodiny se zaokrouhlí nahoru podle kontraktu a řádek bez výkazu si ho najde / založí (zaměstnanec × měsíc).
 * Vyfakturovat (kontrakt): otevřené fakturovatelné řádky do data → koncept vydané faktury, řádek za činnost a sazbu.
 */
import { UserError, type DataApi, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { fromCents, mulCents, sumCents, toScaled } from "@/core/money";

const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : "");
const monthStart = (v: unknown) => `${day(v).slice(0, 7)}-01`;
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

async function timesheetFor(data: DataApi, employeeId: string, date: unknown): Promise<string> {
  const period = monthStart(date);
  const [ts] = await data.find("hr.timesheet", { employeeId, period }, { take: 1 });
  if (ts) return String(ts.id);
  return String((await data.create("hr.timesheet", { employeeId, period })).id);
}

export const timesheetHandlers: Record<string, ObjectHandlers> = {
  "hr.employee": {
    async beforeSave(ctx, d) {
      if (!d.userId) return;
      const other = (await ctx.data.find("hr.employee", { userId: String(d.userId) }, { take: 2 })).find((e) => e.id !== d.id);
      if (other) return { userId: "@HR:UserTaken" };
    },
  },
  "hr.contract": {
    beforeSave(_ctx, d) {
      if (d.validFrom && d.validTo && day(d.validTo) < day(d.validFrom)) return { validTo: "@SYS:InvalidValue" };
    },
    actions: {
      async invoice(ctx, c, _file, input) {
        const to = day(input?.dateTo) || new Date().toISOString().slice(0, 10);
        if (!c.customerId) throw new UserError("@HR:NoCustomer");
        const lines = (await ctx.data.find("hr.timesheetLine", { contractId: String(c.id), status: "open", billable: true, date: { lte: to } }, { take: 10000, orderBy: { date: "asc" } })).filter(
          (l) => toScaled(empty(l.qty) ? l.hours : l.qty, 4) > BigInt(0),
        );
        if (!lines.length) throw new UserError("@HR:NothingToInvoice", { num: String(c.contractNum), date: to });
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
        const fresh = (await ctx.data.get("ar.invoice", String(inv.id)))!;
        const hours = hoursText(sumCents([...groups.values()].map((g) => g.hours)));
        return { open: { object: "ar.invoice", id: String(inv.id) }, message: ctx.t("@HR:Invoiced", { num: String(fresh.invoiceNum ?? ""), hours }) };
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
    async beforeSave(ctx, d, isNew) {
      if (!d.employeeId && isNew) d.employeeId = await myEmployee(ctx.data, ctx.userId);
      if (!d.employeeId) return { employeeId: "@HR:NoEmployee" };
      if (d.period) d.period = monthStart(d.period);
    },
  },
  "hr.timesheetLine": {
    async beforeSave(ctx, d): Promise<ValidationErrors | void> {
      const data = ctx.data;
      const header = d.timesheetId ? await data.get("hr.timesheet", String(d.timesheetId)) : null;
      if (!d.employeeId) d.employeeId = header?.employeeId ?? (await myEmployee(data, ctx.userId));
      if (!d.employeeId) return { employeeId: "@HR:NoEmployee" };
      const c = await data.get("hr.contract", String(d.contractId));
      if (!c) return { contractId: "@SYS:InvalidValue" };
      if ((c.validFrom && day(d.date) < day(c.validFrom)) || (c.validTo && day(d.date) > day(c.validTo))) return { date: "@HR:ContractNotValid" };
      let act = d.activityId ? await data.get("hr.activity", String(d.activityId)) : null;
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
      if (unit && !isHourUnit(unit.code)) {
        if (empty(d.qty) || toScaled(d.qty, 4) <= BigInt(0)) return { qty: "@HR:QtyRequired" };
        d.qty = qtyText(toScaled(d.qty, 4));
        d.hours = roundHours(d.hours ?? 0, c.roundingHours);
      } else {
        if (empty(d.hours)) return { hours: "@HR:HoursRequired" };
        d.hours = roundHours(d.hours, c.roundingHours);
        d.qty = d.hours;
      }
      d.unitId = unit?.id ?? null;
      d.billable = act?.billable === false ? false : d.billable !== false;
      d.rate = act?.rate ?? null;
      d.amount = d.rate === null ? null : fromCents(mulCents(d.qty, 4, d.rate, 2));
      d.currencyId = c.currencyId ?? null;
      d.customerId = c.customerId ?? null;
      // výkaz zaměstnance za měsíc data (jiný zaměstnanec / bez výkazu → najít nebo založit)
      if (!header || header.employeeId !== d.employeeId) d.timesheetId = await timesheetFor(data, String(d.employeeId), d.date);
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
    async beforeDelete(ctx, inv) {
      if (!ctx.modules?.has("hr")) return;
      for (const l of await ctx.data.find("hr.timesheetLine", { invoiceId: String(inv.id) }, { take: 10000 })) await ctx.data.update("hr.timesheetLine", String(l.id), { status: "open", invoiceId: null });
    },
  },
};
