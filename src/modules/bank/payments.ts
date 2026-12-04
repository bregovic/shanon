/**
 * Platební příkazy (deník plateb závazků) a deníky hlavní knihy z výpisů.
 *
 * Příkaz: Navrhnout úhrady (otevřené faktury dodavatelů splatné do data, které
 * ještě nejsou v jiném příkazu) → kontrola (účet, registr DPH: nespolehlivý
 * plátce, nezveřejněný účet — projde jen s Odsouhlaseno) → soubor pro banku
 * podle transformace platební metody (ABO, SEPA). Úhradu pak zaúčtuje výpis
 * (párování podle VS).
 *
 * Výpis: kontrola návaznosti (zůstatek, chybějící čísla) a Vytvořit deník HK
 * (banka proti odběrateli / dodavateli / účtu podle spárování; nespárované
 * řádky doplní účetní v deníku).
 */
import { qrGlAccount } from "./qr-account";
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type DownloadFile, type ObjectHandlers, type RecordData } from "@/core/module";
import { transformByCode } from "@/core/transform";
import { aboFile, sepaFile, type PayOrder } from "./payment-formats";

const zero = BigInt(0);
const remaining = (t: RecordData) => toCents(t.amountCur ?? t.amount) - toCents(t.paidAmount);

async function assertDraftOrder(data: DataApi, id: unknown) {
  const o = id ? await data.get("bank.paymentOrder", String(id)) : null;
  if (o && o.status !== "draft") throw new UserError("@GL:Locked");
  return o;
}

async function recalcOrder(data: DataApi, id: string) {
  const lines = await data.find("bank.paymentOrderLine", { paymentOrderId: id }, { take: 5000 });
  await data.update("bank.paymentOrder", id, { total: fromCents(lines.reduce((s, l) => s + toCents(l.amount), zero)) });
}

/** Výchozí údaje platby z otevřené položky a dodavatele + upozornění z registru DPH. */
async function fillLine(data: DataApi, d: RecordData, t: (r: string) => string) {
  if (d.vendorTransId) {
    const tr = await data.get("ap.trans", String(d.vendorTransId));
    if (tr) {
      d.vendorId ??= tr.vendorId;
      if (!d.amount) d.amount = fromCents(remaining(tr));
      d.vs ??= tr.vs ?? null;
      d.documentNum ??= tr.documentNum ?? null;
      d.dueDate = tr.dueDate ?? null;
      d.currencyId ??= tr.currencyId ?? null;
    }
  }
  const vend = d.vendorId ? await data.get("ap.vendor", String(d.vendorId)) : null;
  const subj = vend ? await data.get("gab.subject", String(vend.subjectId)) : null;
  if (vend && !d.accountNum && !d.iban && vend.bankAccountId) {
    const a = await data.get("gab.bankAccount", String(vend.bankAccountId));
    if (a) {
      d.accountNum = a.accountNum ?? null;
      d.iban = a.iban ?? null;
      d.bic ??= a.bic ?? null;
    }
  }
  // registr DPH: nespolehlivý plátce, účet mimo zveřejněné
  const warn: string[] = [];
  if (subj?.vatReliability === "unreliable") warn.push(t("@BANK:Unreliable"));
  if (subj && subj.vatReliability === "reliable" && (d.accountNum || d.iban)) {
    const accs = await data.find("gab.bankAccount", { subjectId: subj.id, published: true }, { take: 200 });
    const key = (x: unknown) => String(x ?? "").replace(/\s/g, "").toUpperCase();
    const ok = accs.some((a) => (d.accountNum && key(a.accountNum) === key(d.accountNum)) || (d.iban && key(a.iban) === key(d.iban)));
    if (accs.length && !ok) warn.push(t("@BANK:Unpublished"));
  }
  d.warning = warn.join(" · ") || null;
}

/** Návrh úhrad: otevřené faktury dodavatelů splatné do data, ještě v žádném příkazu. */
async function suggest(data: DataApi, o: RecordData, t: (r: string) => string) {
  const due = String(o.dueTo ?? o.paymentDate);
  // položky už v jiném (nezrušeném) příkazu — řádky hromadně, ne dotaz za příkaz
  const live = (await data.find("bank.paymentOrder", {}, { take: 1000 })).filter((x) => x.status !== "cancelled").map((x) => String(x.id));
  const busy = new Set<string>();
  for (let i = 0; i < live.length; i += 500)
    for (const l of await data.find("bank.paymentOrderLine", { paymentOrderId: { in: live.slice(i, i + 500) } }, { take: 100_000 })) if (l.vendorTransId) busy.add(String(l.vendorTransId));
  const method = await data.get("bank.paymentMethod", String(o.paymentMethodId));
  const open = (await data.find("ap.trans", { kind: "invoice", closed: false }, { take: 5000, orderBy: { dueDate: "asc" } })).filter(
    (tr) => !busy.has(String(tr.id)) && remaining(tr) > zero && !(tr.dueDate && String(tr.dueDate) > due),
  );
  // faktury a dodavatelé kandidátů jedním dotazem
  const byId = async (obj: string, ids: unknown[]) => {
    const list = [...new Set(ids.filter(Boolean).map(String))];
    return new Map(list.length ? (await data.find(obj, { id: { in: list } }, { take: list.length })).map((r) => [String(r.id), r]) : []);
  };
  const invoices = await byId("ap.invoice", open.map((tr) => tr.invoiceId));
  const vendors = await byId("ap.vendor", open.map((tr) => tr.vendorId));
  for (const tr of open) {
    // doklad zaplacený jinak (karta, hotově) do příkazu nepatří
    if (tr.invoiceId && invoices.get(String(tr.invoiceId))?.paymentState === "paid") continue;
    const vend = vendors.get(String(tr.vendorId));
    if (vend?.blocked) continue;
    // dodavatel s jinou platební metodou do příkazu nepatří
    if (vend?.paymentMethodId && method && vend.paymentMethodId !== method.id) continue;
    const line: RecordData = { paymentOrderId: o.id, vendorTransId: tr.id };
    await fillLine(data, line, t);
    await data.create("bank.paymentOrderLine", line);
  }
}

async function exportOrder(data: DataApi, o: RecordData, companyId: string | null): Promise<DownloadFile> {
  const method = await data.get("bank.paymentMethod", String(o.paymentMethodId));
  const tr = method?.transformationId ? await data.get("sys.transformation", String(method.transformationId)) : null;
  const def = transformByCode(tr?.code);
  if (!def || def.purpose !== "paymentOrder" || tr?.active === false) throw new UserError("@BANK:NoTransform");
  const acc = await data.get("bank.account", String(o.bankAccountId ?? ""));
  if (!acc || (!acc.accountNum && !acc.iban)) throw new UserError("@BANK:NoPayerAccount");
  const lines = await data.find("bank.paymentOrderLine", { paymentOrderId: o.id }, { take: 5000 });
  if (!lines.length) throw new UserError("@BANK:EmptyOrder");
  const missing = lines.find((l) => !l.accountNum && !l.iban);
  if (missing) throw new UserError("@BANK:NoPayeeAccount", { doc: String(missing.documentNum ?? "") });
  const blocked = lines.filter((l) => l.warning && !l.approved);
  if (blocked.length) throw new UserError("@BANK:Blocked", { docs: blocked.map((l) => String(l.documentNum ?? "?")).join(", ") });
  const org = (await data.find("org.entity", {}, { take: 1 }).catch(() => []))[0] as RecordData | undefined;
  const company = companyId ? await data.get("sys.company", companyId) : null;
  const cur = acc.currencyId ? await data.get("sys.currency", String(acc.currencyId)) : null;
  // dodavatelé, subjekty a měny řádků hromadně
  const byId = async (obj: string, ids: unknown[]) => {
    const list = [...new Set(ids.filter(Boolean).map(String))];
    return new Map(list.length ? (await data.find(obj, { id: { in: list } }, { take: list.length })).map((r) => [String(r.id), r]) : []);
  };
  const vendors = await byId("ap.vendor", lines.map((l) => l.vendorId));
  const subjects = await byId("gab.subject", [...vendors.values()].map((v) => v.subjectId));
  const currencies = await byId("sys.currency", lines.map((l) => l.currencyId));
  const order: PayOrder = {
    number: String(o.orderNum),
    date: String(o.paymentDate),
    companyName: String(org?.legalName ?? company?.name ?? ""),
    account: (acc.accountNum as string) ?? null,
    iban: (acc.iban as string) ?? null,
    bic: null,
    currency: String(cur?.code ?? "CZK"),
    lines: lines.map((l) => {
        const vend = vendors.get(String(l.vendorId));
        const subj = vend ? subjects.get(String(vend.subjectId)) : null;
        const c = l.currencyId ? currencies.get(String(l.currencyId)) : null;
        return {
          accountNum: (l.accountNum as string) ?? null,
          iban: (l.iban as string) ?? null,
          bic: (l.bic as string) ?? null,
          name: String(subj?.name ?? ""),
          amount: String(l.amount),
          currency: String(c?.code ?? cur?.code ?? "CZK"),
          vs: (l.vs as string) ?? null,
          ks: (l.ks as string) ?? null,
          ss: (l.ss as string) ?? null,
          message: (l.message as string) ?? (l.documentNum as string) ?? null,
          endToEndId: String(l.vs || l.documentNum || ""),
        };
      }),
  };
  let text: string;
  try {
    text = def.code === "ABO" ? aboFile(order) : sepaFile(order);
  } catch (e) {
    throw new UserError("@BANK:NoPayeeAccount", { doc: e instanceof Error ? e.message : "" });
  }
  await data.update("bank.paymentOrder", String(o.id), { status: "exported", exportedAt: new Date().toISOString().slice(0, 10) });
  return { name: `${o.orderNum}.${def.ext}`, mime: def.mime ?? "text/plain", data: text };
}

// ---------------------------------------------------------------------------
// Výpisy: kontrola návaznosti a deník HK
// ---------------------------------------------------------------------------

/** Návaznost na předchozí výpis účtu (zůstatek) a chybějící čísla výpisů. */
export async function checkStatementChain(data: DataApi, st: RecordData, t: (r: string, p?: Record<string, string>) => string) {
  const all = (await data.find("bank.statement", { bankAccountId: st.bankAccountId }, { take: 5000 })) as RecordData[];
  // výpis za období (CSV z bankovnictví): pořadí podle data, čísla se nekontrolují
  const period = (x: RecordData) => /^\d{8}-\d{8}$/.test(String(x.statementNum));
  const num = (x: RecordData) => (period(x) ? Number(String(x.statementNum).slice(0, 8)) : Number(String(x.statementNum).replace(/\D/g, "")) || 0);
  // gap: číslo výpisu v roce (BEST „2026/007“ → 7), jinak celé číslo
  const seq = (x: RecordData) => Number(/^\d{4}\/(\d+)$/.exec(String(x.statementNum))?.[1] ?? num(x));
  const prev = period(st)
    ? all.filter((x) => x.id !== st.id && String(x.date) < String(st.date)).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]
    : all.filter((x) => x.id !== st.id && num(x) < num(st)).sort((a, b) => num(b) - num(a))[0];
  const msgs: string[] = [];
  let status = "ok";
  if (prev) {
    if (toCents(prev.closingBalance) !== toCents(st.openingBalance)) {
      msgs.push(t("@BANK:BalanceGap", { prev: String(prev.statementNum), closing: fromCents(toCents(prev.closingBalance)), opening: fromCents(toCents(st.openingBalance)) }));
      status = "error";
    }
    const gap: number[] = [];
    // BEST (KB) čísluje od začátku roku („2026/007“): chybějící čísla jen v rámci roku
    const year = (x: RecordData) => /^(\d{4})\//.exec(String(x.statementNum))?.[1];
    if (!period(st) && !period(prev) && year(prev) === year(st)) for (let n = seq(prev) + 1; n < seq(st) && gap.length < 20; n++) gap.push(n);
    if (gap.length) {
      msgs.push(t("@BANK:MissingStatements", { nums: gap.join(", ") }));
      if (status === "ok") status = "warning";
    }
  }
  await data.update("bank.statement", String(st.id), { checkStatus: status, checkMessage: msgs.join(" ").slice(0, 255) || null });
  return status;
}

/** Vyrovnání řádku deníku podle spárování řádku výpisu (kladná částka). */
function statementSettlement(l: RecordData, amt: bigint): RecordData | null {
  const a = fromCents(amt < zero ? -amt : amt);
  if (l.matchKind === "customer" && l.customerTransId) return { partnerType: "customer", settleKind: "invoice", customerTransId: l.customerTransId, amount: a };
  if (l.matchKind === "vendor" && l.vendorTransId) return { partnerType: "vendor", settleKind: "invoice", vendorTransId: l.vendorTransId, amount: a };
  if (l.matchKind === "customerAdvance" && l.customerAdvanceId) return { partnerType: "customer", settleKind: "advance", customerAdvanceId: l.customerAdvanceId, amount: a };
  if (l.matchKind === "vendorAdvance" && l.vendorAdvanceId) return { partnerType: "vendor", settleKind: "advance", vendorAdvanceId: l.vendorAdvanceId, amount: a };
  if (l.matchKind === "customerAgreement" && l.agreementId) return { partnerType: "customer", settleKind: "agreement", agreementId: l.agreementId, amount: a };
  return null;
}

/** Deník HK z výpisu: řádek = banka proti partnerovi / účtu podle spárování. */
export async function journalFromStatement(data: DataApi, st: RecordData, t: (r: string, p?: Record<string, string>) => string, only?: RecordData[]) {
  if (st.status === "posted") throw new UserError("@BANK:JournalExists", { num: String(st.statementNum) });
  // řádky, které ještě v deníku nejsou (celý výpis, nebo jen vybrané řádky)
  const all = only ?? (await data.find("bank.statementLine", { statementId: st.id }, { take: 5000, orderBy: { lineNum: "asc" } }));
  const lines = all.filter((l) => !l.journalId);
  if (!lines.length) {
    if (only?.length === 1 && only[0].journalId) {
      const jj = await data.get("gl.journal", String(only[0].journalId));
      throw new UserError("@BANK:LineInJournal", { line: String(only[0].lineNum ?? ""), journal: String(jj?.journalNum ?? "") });
    }
    throw new UserError("@BANK:JournalExists", { num: String(st.statementNum) });
  }
  // rozpracovaný deník výpisu se doplní, jinak nový (zaúčtovaný deník se nemění)
  const open = st.journalId ? await data.get("gl.journal", String(st.journalId)) : null;
  const acc = await data.get("bank.account", String(st.bankAccountId));
  const [jn] = await data.find("gl.journalName", { journalType: "bank" }, { take: 1 });
  // banka = pevný protiúčet deníku (hlavička), na řádku vpravo; vlevo partner / účet → dimenze partnera z účtu řádku
  const j =
    open && open.status !== "posted"
      ? open
      : await data.create("gl.journal", {
          journalNameId: jn?.id ?? null,
          date: st.date,
          description: `${acc?.code ?? ""} · ${st.statementNum}`.slice(0, 255),
          offsetType: "bank",
          offsetBankAccountId: st.bankAccountId,
        });
  for (const l of lines) {
    const amt = toCents(l.amount);
    // smlouva (první platba): partner smlouvy; aktivuje ji až zaúčtování deníku (vyrovnání níže)
    if (l.matchKind === "customerAgreement" && l.agreementId) {
      const agr = await data.get("ar.agreement", String(l.agreementId));
      if (agr) Object.assign(l, { customerId: agr.customerId });
    }
    // částky z pohledu účtu řádku: příjem na banku = Dal partnera (MD banky v protiúčtu)
    const base: RecordData = {
      journalId: j.id,
      date: l.date,
      offsetType: "bank",
      offsetBankAccountId: st.bankAccountId,
      text: [l.vs ? `VS ${l.vs}` : null, l.message].filter(Boolean).join(" · ").slice(0, 255) || null,
      vs: l.vs ?? null,
      counterAccount: l.counterAccount ?? null,
      counterName: l.counterName ?? null,
      statementLineId: l.id,
      debit: amt < zero ? fromCents(-amt) : null,
      credit: amt > zero ? fromCents(amt) : null,
    };
    if (l.matchKind === "customer" || l.matchKind === "customerAdvance") {
      const tr = l.customerTransId ? await data.get("ar.trans", String(l.customerTransId)) : null;
      const adv = l.customerAdvanceId ? await data.get("ar.advance", String(l.customerAdvanceId)) : null;
      Object.assign(base, { accountType: "customer", customerId: tr?.customerId ?? adv?.customerId ?? null });
    } else if (l.matchKind === "customerAccount" || l.matchKind === "customerAgreement") {
      Object.assign(base, { accountType: "customer", customerId: l.customerId ?? null });
    } else if (l.matchKind === "vendorAccount") {
      Object.assign(base, { accountType: "vendor", vendorId: l.vendorId ?? null });
    } else if (l.matchKind === "vendor" || l.matchKind === "vendorAdvance") {
      const tr = l.vendorTransId ? await data.get("ap.trans", String(l.vendorTransId)) : null;
      const adv = l.vendorAdvanceId ? await data.get("ap.advance", String(l.vendorAdvanceId)) : null;
      Object.assign(base, { accountType: "vendor", vendorId: tr?.vendorId ?? adv?.vendorId ?? null });
    } else if (l.matchKind === "posReceipt" && l.posReceiptId) {
      // QR platba účtenky: účet = účet QR plateb pokladny (stav účtenky mění jen zaúčtování výpisu)
      const r = await data.get("pos.receipt", String(l.posReceiptId));
      const reg = r?.registerId ? await data.get("pos.register", String(r.registerId)) : null;
      Object.assign(base, { accountType: "ledger", accountId: reg ? await qrGlAccount(data, reg) : null });
    } else if ((l.matchKind === "ledger" || l.matchKind === "rule") && l.offsetAccountId) {
      Object.assign(base, { accountType: "ledger", accountId: l.offsetAccountId });
    } else {
      // nespárované: účet doplní účetní v deníku
      Object.assign(base, { accountType: "ledger", accountId: null });
    }
    const jl = await data.create("gl.journalLine", base);
    await data.update("bank.statementLine", String(l.id), { journalId: j.id });
    // spárovaný doklad = označeno k vyrovnání (faktura, záloha, smlouva); zaúčtování deníku vyrovnání provede
    const settle = statementSettlement(l, amt);
    if (settle) {
      await data.create("gl.journalSettlement", { journalId: j.id, journalLineId: jl.id, ...settle });
      await data.update("gl.journalLine", String(jl.id), { settleStatus: "full" });
    }
  }
  await data.update("bank.statement", String(st.id), { journalId: j.id });
  void t;
}

export const paymentHandlers: Record<string, ObjectHandlers> = {
  "bank.accountMethod": {
    // jedna výchozí metoda na účet
    async afterSave(ctx, d) {
      if (!d.isDefault) return;
      for (const o of await ctx.data.find("bank.accountMethod", { bankAccountId: d.bankAccountId, isDefault: true }, { take: 20 }))
        if (o.id !== d.id) await ctx.data.update("bank.accountMethod", String(o.id), { isDefault: false });
    },
  },
  "bank.paymentOrder": {
    async beforeSave(ctx, d) {
      // metody patří bankovnímu účtu: výchozí metoda účtu / účet, ke kterému je metoda přiřazená
      if (d.bankAccountId && !d.paymentMethodId) {
        const ms = await ctx.data.find("bank.accountMethod", { bankAccountId: d.bankAccountId }, { take: 20 });
        d.paymentMethodId = (ms.find((m) => m.isDefault) ?? ms[0])?.paymentMethodId ?? null;
      }
      if (d.paymentMethodId && !d.bankAccountId) {
        const [am] = await ctx.data.find("bank.accountMethod", { paymentMethodId: d.paymentMethodId, isDefault: true }, { take: 1 });
        const [any] = am ? [am] : await ctx.data.find("bank.accountMethod", { paymentMethodId: d.paymentMethodId }, { take: 1 });
        d.bankAccountId = any?.bankAccountId ?? null;
      }
      if (!d.paymentMethodId) return { paymentMethodId: "@SYS:Required" };
      if (d.bankAccountId && d.paymentMethodId) {
        const assigned = await ctx.data.find("bank.accountMethod", { bankAccountId: d.bankAccountId }, { take: 20 });
        if (assigned.length && !assigned.some((m) => m.paymentMethodId === d.paymentMethodId)) return { paymentMethodId: "@BANK:MethodNotOnAccount" };
      }
    },
    actions: {
      async suggest(ctx, o) {
        await assertDraftOrder(ctx.data, o.id);
        await suggest(ctx.data, o, ctx.t);
        await recalcOrder(ctx.data, String(o.id));
      },
      async cancel(ctx, o) {
        await ctx.data.update("bank.paymentOrder", String(o.id), { status: "draft", exportedAt: null });
      },
    },
    downloads: {
      async export(ctx, o) {
        if (o.status !== "draft") throw new UserError("@GL:Locked");
        return exportOrder(ctx.data, o, ctx.companyId);
      },
    },
  },
  "bank.paymentOrderLine": {
    async beforeSave(ctx, d) {
      await assertDraftOrder(ctx.data, d.paymentOrderId);
      await fillLine(ctx.data, d, ctx.t);
    },
    async afterSave(ctx, d) {
      await recalcOrder(ctx.data, String(d.paymentOrderId));
    },
    beforeDelete: async (ctx, d) => void (await assertDraftOrder(ctx.data, d.paymentOrderId)),
    async afterDelete(ctx, d) {
      await recalcOrder(ctx.data, String(d.paymentOrderId));
    },
  },
  "sys.transformation": {
    beforeSave(_ctx, d) {
      const def = transformByCode(d.code);
      if (!def) return { code: "@SYS:TrUnknown" };
      d.direction = def.direction;
      d.purpose = def.purpose;
    },
  },
};
