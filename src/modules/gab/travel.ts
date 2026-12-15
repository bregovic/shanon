/**
 * Cestovní náhrada za jízdu vlastním autem jako výdaj akce (`gab.eventExpense` druhu `car`): účastník (v Portálu) nebo
 * pořadatel zadá trasu, ujeté km a spotřebu auta; částka = km × sazba za km + km × spotřeba / 100 × cena paliva
 * (sazbu a cenu paliva nastaví pořadatel na akci). Výdaj se dělí jako ostatní (za všechny / vybrané) a řidiči vznikne
 * koncept přijaté faktury na jeho dodavatele k proplacení (účet 512, bez DPH) — zápočet akce s ní počítá jako
 * s doklady z Portálu.
 */
import { fromCents, mulCents, toCents } from "@/core/money";
import { UserError, type DataApi, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { postingAccount } from "@/modules/gl/setup";
import { kmRate } from "./expenses";
import { accountingCurrencyId, convertPrice } from "@/modules/gl/posting";

/** Náhrada v haléřích: km × sazba + km × spotřeba / 100 × cena paliva (každá část na haléře). */
export function travelCents(km: unknown, rate: unknown, consumption: unknown, fuelPrice: unknown): bigint {
  const base = mulCents(km ?? 0, 4, rate ?? 0, 2);
  const litres = mulCents(km ?? 0, 4, consumption ?? 0, 4); // km × l/100 km v setinách litru = litry × 100
  const fuel = (mulCents(fromCents(litres), 2, fuelPrice ?? 0, 2) + BigInt(50)) / BigInt(100);
  return base + fuel;
}

const num = (v: unknown) => Number(String(v ?? "").replace(",", ".")) || 0;

/** Daňový kód nákupu bez DPH (neplátce P0, plátce kód s nulovou sazbou mimo předmět daně). */
async function noTaxCode(data: DataApi): Promise<string | null> {
  try {
    const codes = (await data.find("tax.taxCode", { direction: "input" }, { take: 200 })).filter((c) => !c.reverseCharge && Math.abs(Number(c.rate ?? 0)) < 0.01);
    const pick = codes.find((c) => /MIMO/i.test(String(c.code))) ?? codes.find((c) => String(c.code) === "P0") ?? codes[0];
    return pick ? String(pick.id) : null;
  } catch {
    return null;
  }
}

/** Koncept přijaté faktury řidiči (nebo úprava konceptu); bez dodavatele účastníka nic. */
async function travelInvoice(data: DataApi, d: RecordData, ev: RecordData, text: string, modules?: ReadonlySet<string>): Promise<void> {
  // vyúčtování deníkem (soukromé osoby): jízda jen jako výdaj, bez faktury řidiči
  if ((modules && !modules.has("ap")) || ev.settleType === "journal") return;
  const inv = d.apInvoiceId ? await data.get("ap.invoice", String(d.apInvoiceId)) : null;
  if (inv) {
    if (inv.status !== "draft") {
      if (toCents(inv.amountGross ?? 0) !== toCents(d.amount)) throw new UserError("@GAB:TravelInvoicePosted", { invoice: String(inv.invoiceNum ?? "") });
      return;
    }
    const [line] = await data.find("ap.invoiceLine", { invoiceId: inv.id }, { take: 1 });
    if (line) await data.update("ap.invoiceLine", String(line.id), { description: text, qty: 1, unitPrice: d.amount });
    return;
  }
  const att = d.payerId ? await data.get("gab.eventAttendee", String(d.payerId)) : null;
  const [vendor] = att?.subjectId ? await data.find("ap.vendor", { subjectId: att.subjectId }, { take: 1 }) : [];
  if (!vendor) return;
  const dims = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`dim${n}`, ev[`dim${n}`] ?? null]).filter(([, v]) => v));
  // číslo dokladu dodavatele (řidič žádné nemá): workflow i kontrola duplicit ho chtějí, jedinečné u řidiče
  const externalNum = `JZD${String(d.date ?? "").slice(2, 10).replace(/-/g, "")}${String(Math.floor(Math.random() * 10_000)).padStart(4, "0")}`;
  const created = await data.create("ap.invoice", {
    vendorId: vendor.id,
    externalNum,
    docType: "invoice",
    paymentState: "employee",
    invoiceDate: d.date,
    taxDate: d.date,
    description: String(ev.title ?? "").slice(0, 255),
  });
  await data.create("ap.invoiceLine", {
    invoiceId: created.id,
    description: text,
    qty: 1,
    unitPrice: d.amount,
    expenseAccountId: await postingAccount(data, "512"),
    taxCodeId: await noTaxCode(data),
    ...dims,
  });
  d.apInvoiceId = created.id;
}

export const travelHandlers: Record<string, ObjectHandlers> = {
  // změna výpočtu jízdného / sazeb akce: přepočítat jízdy, jejichž faktura řidiči ještě není zaúčtovaná
  "gab.event": {
    // změna dělení akce: výdaje, které měly dělení akce, ho převezmou (jiné ponechané ručně zůstanou)
    async beforeSave(ctx, d, isNew) {
      if (isNew || !d.splitMode) return;
      const before = await ctx.data.get("gab.event", String(d.id));
      if (!before?.splitMode || before.splitMode === d.splitMode) return;
      for (const x of await ctx.data.find("gab.eventExpense", { eventId: d.id, splitMode: { in: [before.splitMode, "event"] } }, { take: 5000 }))
        await ctx.data.update("gab.eventExpense", String(x.id), { splitMode: d.splitMode });
    },
    async afterSave(ctx, ev, isNew) {
      if (isNew) return;
      const rate = kmRate(ev);
      if (!(rate > 0)) return;
      for (const r of await ctx.data.find("gab.eventExpense", { eventId: ev.id, kind: "car" }, { take: 2000 })) {
        const want = travelCents(r.km, String(rate), r.consumption, num(r.fuelPrice) > 0 ? r.fuelPrice : ev.fuelPrice);
        if (want === toCents(r.amount ?? 0)) continue;
        const inv = r.apInvoiceId ? await ctx.data.get("ap.invoice", String(r.apInvoiceId)) : null;
        if (inv && inv.status !== "draft") continue;
        await ctx.data.update("gab.eventExpense", String(r.id), { km: r.km });
      }
    },
  },
  // vybraní účastníci výdaje (Za koho): výdaj už není za všechny
  "gab.eventExpenseShare": {
    async afterSave(ctx, d, isNew) {
      if (!isNew) return;
      const e = await ctx.data.get("gab.eventExpense", String(d.expenseId));
      if (e?.forAll) await ctx.data.update("gab.eventExpense", String(e.id), { forAll: false });
    },
  },
  "gab.eventExpense": {
    async beforeSave(ctx, d): Promise<ValidationErrors | void> {
      // dělení: prázdné = výchozí z akce (rovným dílem / podle dnů)
      if (!d.splitMode && d.eventId) d.splitMode = (await ctx.data.get("gab.event", String(d.eventId)))?.splitMode ?? "equal";
      // plátce musí být účastník téže akce (výběr bez akce nabízel účastníky všech akcí): stejná osoba se přemapuje
      if (d.payerId && d.eventId) {
        const p = await ctx.data.get("gab.eventAttendee", String(d.payerId));
        if (p && String(p.eventId) !== String(d.eventId)) {
          const here = await ctx.data.find("gab.eventAttendee", { eventId: d.eventId }, { take: 5000 });
          const same = here.filter((a) => (p.subjectId && a.subjectId === p.subjectId) || (!p.subjectId && String(a.name ?? "").trim() === String(p.name ?? "").trim()));
          if (same.length !== 1) return { payerId: "@GAB:PayerOtherEvent" };
          d.payerId = same[0].id;
        }
      }
      if ((d.kind ?? "expense") !== "car") {
        // měna akce (zájezd do zahraničí) je výchozí pro její výdaje; prázdná = účetní měna firmy
        if (!d.currencyId && d.eventId && (d.amountCur ?? "") !== "") {
          const ev = await ctx.data.get("gab.event", String(d.eventId));
          if (ev?.currencyId) d.currencyId = ev.currencyId;
        }
        // cizí měna: částka v měně → účetní měna kurzem ke dni výdaje (bez Hlavní knihy jen účetní měna)
        if (d.currencyId && d.amountCur !== null && d.amountCur !== undefined && d.amountCur !== "" && (!ctx.modules || ctx.modules.has("gl"))) {
          const base = await accountingCurrencyId(ctx.data, ctx.companyId ?? null);
          if (String(d.currencyId) === base) d.amount = d.amountCur;
          else d.amount = await convertPrice(ctx.data, ctx.companyId ?? null, d.amountCur, String(d.currencyId), base, String(d.date ?? new Date().toISOString()).slice(0, 10));
        }
        if (d.amount === null || d.amount === undefined || d.amount === "") return { amount: "@SYS:Required" };
        return;
      }
      const ev = await ctx.data.get("gab.event", String(d.eventId));
      if (!ev) return { eventId: "@SYS:Required" };
      if (!(num(d.km) > 0)) return { km: "@SYS:Required" };
      const rate = kmRate(ev);
      if (!(rate > 0)) throw new UserError("@GAB:TravelNoRate");
      // tankování v zahraničí: cena paliva zadaná v cizí měně se přepočte kurzem ke dni jízdy
      let fuel = num(d.fuelPrice) > 0 ? d.fuelPrice : ev.fuelPrice;
      if (num(d.fuelPrice) > 0 && d.currencyId && (!ctx.modules || ctx.modules.has("gl"))) {
        const base = await accountingCurrencyId(ctx.data, ctx.companyId ?? null);
        if (String(d.currencyId) !== base) fuel = await convertPrice(ctx.data, ctx.companyId ?? null, d.fuelPrice, String(d.currencyId), base, String(d.date ?? new Date().toISOString()).slice(0, 10));
      }
      d.amount = fromCents(travelCents(d.km, String(rate), d.consumption, fuel));
      const text = ctx.t("@GAB:TravelLine", { route: String(d.description ?? ""), km: String(num(d.km)) }).slice(0, 255);
      await travelInvoice(ctx.data, d, ev, text, ctx.modules);
    },
    async beforeDelete(ctx, d) {
      if (!d.apInvoiceId) return;
      const inv = await ctx.data.get("ap.invoice", String(d.apInvoiceId));
      if (inv && inv.status !== "draft") return "@GAB:TravelInvoicePosted";
    },
    async afterDelete(ctx, d) {
      if (!d.apInvoiceId) return;
      const inv = await ctx.data.get("ap.invoice", String(d.apInvoiceId));
      if (!inv || inv.status !== "draft") return;
      for (const l of await ctx.data.find("ap.invoiceLine", { invoiceId: inv.id }, { take: 100 })) await ctx.data.remove("ap.invoiceLine", String(l.id));
      await ctx.data.remove("ap.invoice", String(inv.id));
    },
  },
};
