/**
 * Úhrada přijaté faktury bez výpisu (vyúčtování spolupracovníka, hotovost, převod z jiného účtu):
 * Uhradit = deník banky (dodavatel MD proti bankovnímu účtu) s vyrovnáním faktury, hned zaúčtovaný;
 * QR platba = kód SPAYD na účet dodavatele (otevřená částka, VS) k zaplacení v bankovní aplikaci.
 */
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type EventContext, type ObjectHandlers, type RecordData } from "@/core/module";
import { czIban, spayd } from "@/core/print";
import { runJournal } from "@/modules/gl/journal";
import { postingAccount } from "@/modules/gl/setup";
import { assertOpenPeriod } from "@/modules/gl/posting";

const zero = BigInt(0);
const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : "");

/** Otevřená položka faktury (částka k úhradě, kladně). */
async function openItem(data: DataApi, inv: RecordData): Promise<{ tr: RecordData; amount: bigint }> {
  if (inv.status !== "posted") throw new UserError("@BANK:PayNotPosted");
  const items = await data.find("ap.trans", { invoiceId: String(inv.id), closed: false }, { take: 5 });
  const tr = items.find((t) => toCents(t.amount) !== zero);
  if (!tr) throw new UserError("@BANK:PayNothing", { num: String(inv.invoiceNum ?? "") });
  const a = toCents(tr.amount);
  return { tr, amount: a < zero ? -a : a };
}

/** Náš účet, ze kterého se platí: podle způsobu úhrady faktury, jinak výchozí, jinak jediný. */
async function payingAccount(data: DataApi, inv: RecordData): Promise<RecordData> {
  const accs = (await data.find("bank.account", {}, { take: 100 })).filter((a) => !a.blocked);
  if (inv.paymentMethodId) {
    const ms = await data.find("bank.accountMethod", { paymentMethodId: String(inv.paymentMethodId) }, { take: 20 });
    const hit = accs.find((a) => ms.some((m) => m.bankAccountId === a.id));
    if (hit) return hit;
  }
  const acc = accs.find((a) => a.isDefault) ?? (accs.length === 1 ? accs[0] : undefined);
  if (!acc) throw new UserError("@BANK:PayNoAccount");
  return acc;
}

/** Deník úhrady (dodavatel MD proti `offset`) s vyrovnáním otevřené položky faktury, hned zaúčtovaný. */
async function payWith(ctx: EventContext, inv: RecordData, date: string, journalType: string, offset: RecordData, accountText: string) {
  const data = ctx.data;
  const { tr, amount } = await openItem(data, inv);
  const num = String(inv.externalNum || inv.invoiceNum || "");
  const text = ctx.t("@BANK:PayText", { num }).slice(0, 255);
  const [jn] = await data.find("gl.journalName", { journalType }, { take: 1 });
  const j = await data.create("gl.journal", { journalNameId: jn?.id ?? null, date, description: text, ...offset });
  const line = await data.create("gl.journalLine", { journalId: j.id, date, accountType: "vendor", vendorId: inv.vendorId, ...offset, text, vs: tr.vs ?? inv.vs ?? null, debit: fromCents(amount), credit: null });
  await data.create("gl.journalSettlement", { journalId: j.id, journalLineId: line.id, partnerType: "vendor", settleKind: "invoice", vendorTransId: tr.id, amount: fromCents(amount) });
  await data.update("gl.journalLine", String(line.id), { settleStatus: "full" });
  await runJournal(ctx, (await data.get("gl.journal", String(j.id)))!, false);
  await data.update("ap.invoice", String(inv.id), { paymentState: "paid" });
  const posted = await data.get("gl.journal", String(j.id));
  return { message: ctx.t("@BANK:PaidDone", { num, journal: String(posted?.journalNum ?? ""), account: accountText }) };
}

export const payInvoiceHandlers: Record<string, ObjectHandlers> = {
  "ap.invoice": {
    actions: {
      async pay(ctx, inv, _file, input) {
        const acc = await payingAccount(ctx.data, inv);
        const date = day(input?.paidDate) || new Date().toISOString().slice(0, 10);
        return payWith(ctx, inv, date, "bank", { offsetType: "bank", offsetBankAccountId: acc.id }, String(acc.code ?? acc.name ?? ""));
      },
      /**
       * Uhrazeno soukromě (podnikatel – fyzická osoba, osobní majetek): úhrada z vlastních peněz proti účtu 491,
       * datum úhrady = datum vystavení dokladu; jde i hromadně (převod z jiné evidence).
       */
      async payPrivate(ctx, inv) {
        const acc = await postingAccount(ctx.data, "491");
        if (!acc) throw new UserError("@BANK:PayNoPrivateAccount");
        const a = await ctx.data.get("gl.account", acc);
        return payWith(ctx, inv, day(inv.invoiceDate) || new Date().toISOString().slice(0, 10), "daily", { offsetType: "ledger", offsetAccountId: acc }, String(a?.accountNum ?? ""));
      },
      /**
       * Zrušit úhradu (Uhradit / Uhrazeno soukromě): deník úhrady jen s touto fakturou se odúčtuje a smaže, faktura je
       * zase otevřená (stav úhrady jako z dokladu). Úhradu z výpisu nebo z deníku s dalšími řádky ruší jejich deník.
       */
      async unpay(ctx, inv) {
        const data = ctx.data;
        const num = String(inv.externalNum || inv.invoiceNum || "");
        if (inv.status !== "posted") throw new UserError("@SYS:Locked");
        const [tr] = await data.find("ap.trans", { invoiceId: String(inv.id), kind: "invoice" }, { take: 1 });
        const sets = tr ? await data.find("gl.journalSettlement", { vendorTransId: String(tr.id) }, { take: 50 }) : [];
        const journals = (await Promise.all([...new Set(sets.map((s) => String(s.journalId)))].map((id) => data.get("gl.journal", id)))).filter((j): j is RecordData => j?.status === "posted");
        if (!tr || !journals.length) throw new UserError("@BANK:UnpayNone", { num });
        // nejdřív vše ověřit, pak měnit (jedna transakce, chyba vrátí vše)
        const plan: { j: RecordData; mine: RecordData[]; vouchers: RecordData[] }[] = [];
        for (const j of journals) {
          const all = await data.find("gl.journalSettlement", { journalId: String(j.id) }, { take: 100 });
          const lines = await data.find("gl.journalLine", { journalId: String(j.id) }, { take: 3 });
          if (lines.length !== 1 || all.some((s) => String(s.vendorTransId ?? "") !== String(tr.id))) throw new UserError("@BANK:UnpayJournal", { journal: String(j.journalNum ?? "") });
          const vouchers = await data.find("gl.voucher", { sourceObject: "gl.journal", sourceId: String(j.id) }, { take: 10 });
          for (const v of vouchers) await assertOpenPeriod(data, day(v.date));
          if (vouchers.length && (await data.find("tax.trans", { voucherId: { in: vouchers.map((v) => String(v.id)) } }, { take: 1 }).catch(() => [])).length)
            throw new UserError("@BANK:UnpayJournal", { journal: String(j.journalNum ?? "") });
          plan.push({ j, mine: all, vouchers });
        }
        let paid = toCents(tr.paidAmount ?? 0);
        for (const { j, mine, vouchers } of plan) {
          for (const s of mine) paid -= toCents(s.amount ?? 0);
          const vIds = vouchers.map((v) => String(v.id));
          if (vIds.length) {
            for (const t of await data.find("ap.trans", { voucherId: { in: vIds } }, { take: 100 })) await data.remove("ap.trans", String(t.id));
            for (const t of await data.find("gl.trans", { voucherId: { in: vIds } }, { take: 1000 })) await data.remove("gl.trans", String(t.id));
          }
          for (const s of mine) await data.remove("gl.journalSettlement", String(s.id));
          await data.update("gl.journal", String(j.id), { status: "draft", voucherId: null });
          for (const v of vIds) await data.remove("gl.voucher", v);
          await data.remove("gl.journal", String(j.id));
        }
        if (paid < zero) paid = zero;
        await data.update("ap.trans", String(tr.id), { paidAmount: fromCents(paid), closed: false });
        // stav úhrady jako při zalistování (zaplatil zaměstnanec / k úhradě)
        const [doc] = await data.find("int.document", { resultObject: "ap.invoice", resultId: String(inv.id) }, { take: 1 }).catch(() => [] as RecordData[]);
        await data.update("ap.invoice", String(inv.id), { paidAmount: fromCents(paid), paymentState: doc?.paymentState === "employee" ? "employee" : "toPay" });
        return { message: ctx.t("@BANK:UnpayDone", { num, journals: plan.map((x) => String(x.j.journalNum ?? "")).join(", ") }) };
      },
      async payQr(ctx, inv) {
        const data = ctx.data;
        const { tr, amount } = await openItem(data, inv);
        const vendor = await data.get("ap.vendor", String(inv.vendorId));
        let ba = vendor?.bankAccountId ? await data.get("gab.bankAccount", String(vendor.bankAccountId)) : null;
        if (!ba && vendor?.subjectId) {
          const list = await data.find("gab.bankAccount", { subjectId: String(vendor.subjectId) }, { take: 20 });
          ba = list.find((b) => b.isDefault) ?? list[0] ?? null;
        }
        const iban = ba ? String(ba.iban ?? "").replace(/\s/g, "") || czIban(String(ba.accountNum ?? "")) : null;
        if (!iban) throw new UserError("@BANK:PayNoVendorAccount");
        const cur = inv.currencyId ? await data.get("sys.currency", String(inv.currencyId)) : null;
        const num = String(inv.externalNum || inv.invoiceNum || "");
        const vs = String(tr.vs ?? inv.vs ?? "").replace(/\D/g, "") || num.replace(/\D/g, "").slice(0, 10);
        const currency = String(cur?.code ?? "CZK");
        const text = spayd({ iban, amount: fromCents(amount), currency, vs: vs || null, message: num });
        const subj = vendor?.subjectId ? await data.get("gab.subject", String(vendor.subjectId)) : null;
        const who = String(subj?.name ?? "");
        return { qr: { text, caption: ctx.t("@BANK:PayQrCaption", { amount: Number(fromCents(amount)).toLocaleString("cs-CZ", { minimumFractionDigits: 2 }), currency, account: String(ba?.accountNum ?? iban), vs: vs || "–", who }) } };
      },
    },
  },
};
