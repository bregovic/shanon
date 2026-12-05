/**
 * Majetek — události a akce: knihy karty podle režimu, řádek přijaté faktury → karta (účet pořízení 042, technické
 * zhodnocení, náklad), pohyby po zaúčtování faktury, zařazení, vyřazení a hromadné odpisy (náhled → zaúčtování → storno).
 *
 * Účtuje jen Firemní režim a jen kniha s „Účtuje do hlavní knihy“. Osobní – daňově vede jen daňovou knihu,
 * Osobní jen pohyby mimo knihy (náklady, doklady).
 */
import { fromCents, toCents } from "@/core/money";
import { UserError, type DataApi, type EventContext, type ObjectHandlers, type RecordData, type ValidationErrors } from "@/core/module";
import { dimsOf } from "@/modules/gl/dimensions";
import { postVoucher, type PostingLine } from "@/modules/gl/posting";
import { postingAccount } from "@/modules/gl/setup";
import { deductPctOf, shareOf } from "@/modules/tax/document";
import { closeWorkItems, createWorkItem } from "@/modules/wf/work";
import { depreciationStart, linearAmount, recalcAssets, taxAmount } from "./depreciation";

const zero = BigInt(0);
const on = (ctx: EventContext) => !ctx.modules || ctx.modules.has("fa");
const today = () => new Date().toISOString().slice(0, 10);
/** druhy bez vlastní hodnoty / bez odpisů */
const NO_BOOKS = new Set(["group", "leased"]);
const NO_DEPRECIATION = new Set(["land", "small", "group", "leased"]);

/** Poslední den měsíce data. */
function monthEnd(date: string): string {
  const [y, m] = date.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

/** Knihy, které karta v režimu má mít (Firemní = všechny aktivní, Osobní – daňově = daňové, Osobní = žádné). */
function booksFor(regime: unknown, defs: RecordData[]): RecordData[] {
  const active = defs.filter((d) => d.active !== false);
  if (regime === "company") return active;
  if (regime === "personalTax") return active.filter((d) => d.kind === "tax");
  return [];
}

/** Založí chybějící knihy karty (výchozí metoda, skupina a doba z typu). */
async function ensureBooks(data: DataApi, asset: RecordData): Promise<void> {
  if (NO_BOOKS.has(String(asset.kind))) return;
  const [defs, have] = await Promise.all([data.find("fa.bookDef", {}, { take: 50 }), data.find("fa.book", { assetId: asset.id }, { take: 50 })]);
  const want = booksFor(asset.regime, defs).filter((d) => !have.some((b) => b.bookDefId === d.id));
  if (!want.length) return;
  const type = asset.typeId ? await data.get("fa.assetType", String(asset.typeId)) : null;
  const none = NO_DEPRECIATION.has(String(asset.kind));
  for (const d of want) {
    const tax = d.kind === "tax";
    await data.create("fa.book", {
      assetId: asset.id,
      bookDefId: d.id,
      method: none ? "none" : tax ? (type?.taxMethod ?? "straight") : "linear",
      taxGroupId: tax ? (type?.taxGroupId ?? null) : null,
      lifeMonths: tax ? null : (type?.lifeMonths ?? null),
    });
  }
}

/** Účty typu karty (Firemní režim); chybějící povinný účet = srozumitelná chyba. */
async function typeOf(data: DataApi, asset: RecordData, need: string[]): Promise<RecordData> {
  const type = asset.typeId ? await data.get("fa.assetType", String(asset.typeId)) : null;
  if (!type) throw new UserError("@FA:ErrNoType");
  if (need.some((f) => !type[f])) throw new UserError("@FA:ErrNoAccounts", { type: String(type.code) });
  return type;
}

/** Účetní kniha (účtuje do HK) a její záznam na kartě. */
async function postingBook(data: DataApi, assetId: unknown): Promise<{ def: RecordData; book: RecordData } | null> {
  const defs = await data.find("fa.bookDef", { postsToGl: true }, { take: 5 });
  if (!defs.length) return null;
  const [book] = await data.find("fa.book", { assetId, bookDefId: { in: defs.map((d) => d.id) } }, { take: 1 });
  return book ? { def: defs.find((d) => d.id === book.bookDefId)!, book } : null;
}

async function placeInService(ctx: EventContext, a: RecordData, input?: RecordData) {
  const data = ctx.data;
  if (a.status !== "acquiring") throw new UserError("@FA:ErrNotInUse");
  const date = String(input?.date || today());
  await ensureBooks(data, a);
  await recalcAssets(data, [String(a.id)]);
  const fresh = (await data.get("fa.asset", String(a.id)))!;
  if (a.kind !== "group" && toCents(fresh.cost ?? 0) === zero) throw new UserError("@FA:ErrNothingToPlace");
  let voucherId: unknown = null;
  // Firemní: pořizovací cena z faktur 042 → 02x (počáteční stav už na 02x je)
  if (a.regime === "company" && a.kind !== "small" && a.kind !== "group") {
    const pb = await postingBook(data, a.id);
    if (pb) {
      const acq = await data.find("fa.trans", { assetId: a.id, bookDefId: pb.def.id, type: "acquisition" }, { take: 1000 });
      const amount = acq.reduce((s, t) => s + toCents(t.amount), zero);
      if (amount !== zero) {
        const type = await typeOf(data, a, ["assetAccountId", "inProgressAccountId"]);
        const text = ctx.t("@FA:TextPlace", { asset: `${a.assetNum} ${a.name}` });
        const dims = dimsOf(a);
        const v = await postVoucher(data, {
          date,
          description: text,
          sourceObject: "fa.asset",
          sourceId: String(a.id),
          lines: [
            { accountId: String(type.assetAccountId), amount: fromCents(amount), text, dims },
            { accountId: String(type.inProgressAccountId), amount: fromCents(-amount), text, dims },
          ],
        });
        voucherId = v.id;
      }
    }
  }
  await data.create("fa.trans", { assetId: a.id, date, type: "placeInService", amount: fresh.cost ?? "0", description: ctx.t("@FA:TtPlaceInService"), sourceObject: "fa.asset", sourceId: String(a.id), voucherId });
  await data.update("fa.asset", String(a.id), { status: "inUse", inServiceDate: date, acquisitionDate: a.acquisitionDate ?? date });
  return { message: ctx.t("@FA:PlaceDone", { date, cost: String(fresh.cost ?? "0") }) };
}

async function dispose(ctx: EventContext, a: RecordData, input?: RecordData) {
  const data = ctx.data;
  if (a.status !== "inUse") throw new UserError(a.status === "disposed" ? "@FA:ErrDisposed" : "@FA:ErrNotInUse");
  const kids = await data.find("fa.asset", { parentId: a.id, status: "inUse" }, { take: 20 });
  if (kids.length) throw new UserError("@FA:ErrChildren", { list: kids.map((k) => String(k.assetNum)).join(", ") });
  const date = String(input?.date || today());
  const year = date.slice(0, 4);
  const [books, defs] = await Promise.all([data.find("fa.book", { assetId: a.id }, { take: 50 }), data.find("fa.bookDef", {}, { take: 50 })]);
  const defOf = new Map(defs.map((d) => [String(d.id), d]));
  // daňová kniha: v roce vyřazení polovina ročního odpisu (§ 26 odst. 7 ZDP), pokud se za rok ještě neuplatnil
  for (const b of books) {
    if (defOf.get(String(b.bookDefId))?.kind !== "tax" || b.method === "none" || Number(b.suspendYear) === Number(year)) continue;
    if (b.depreciatedTo && String(b.depreciatedTo).slice(0, 4) >= year) continue;
    const group = b.taxGroupId ? await data.get("fa.taxGroup", String(b.taxGroupId)) : null;
    const full = taxAmount(b, group, String(b.method));
    const half = (full + BigInt(1)) / BigInt(2);
    if (half > zero) await data.create("fa.trans", { assetId: a.id, bookDefId: b.bookDefId, date, type: "depreciation", amount: fromCents(half), description: ctx.t("@FA:TextDisposal", { asset: String(a.assetNum) }), sourceObject: "fa.asset", sourceId: String(a.id) });
  }
  await recalcAssets(data, [String(a.id)]);
  const fresh = await data.find("fa.book", { assetId: a.id }, { take: 50 });
  let voucherId: unknown = null;
  const text = ctx.t("@FA:TextDisposal", { asset: `${a.assetNum} ${a.name}` });
  if (a.regime === "company" && a.kind !== "small") {
    const pb = fresh.find((b) => defOf.get(String(b.bookDefId))?.postsToGl);
    const cost = pb ? toCents(pb.cost) : zero;
    if (pb && cost !== zero) {
      const type = await typeOf(data, a, ["assetAccountId", "accumAccountId"]);
      const accum = toCents(pb.accumulated);
      const net = cost - accum;
      const kind = String(a.disposalKind ?? "liquidation");
      const netAccount = kind === "loss" ? await postingAccount(data, "549") : kind === "liquidation" ? (type.depreciationAccountId as string) : (type.disposalAccountId as string);
      if (net !== zero && !netAccount) throw new UserError("@FA:ErrNoAccounts", { type: String(type.code) });
      const dims = dimsOf(a);
      const lines: PostingLine[] = [{ accountId: String(type.assetAccountId), amount: fromCents(-cost), text, dims }];
      if (accum !== zero) lines.push({ accountId: String(type.accumAccountId), amount: fromCents(accum), text, dims });
      if (net !== zero) lines.push({ accountId: String(netAccount), amount: fromCents(net), text, dims });
      voucherId = (await postVoucher(data, { date, description: text, sourceObject: "fa.asset", sourceId: String(a.id), lines })).id;
    }
  }
  let net = "0";
  for (const b of fresh) {
    await data.create("fa.trans", { assetId: a.id, bookDefId: b.bookDefId, date, type: "disposal", amount: b.netValue ?? "0", description: text, sourceObject: "fa.asset", sourceId: String(a.id), voucherId: defOf.get(String(b.bookDefId))?.postsToGl ? voucherId : null });
    if (defOf.get(String(b.bookDefId))?.postsToGl || net === "0") net = String(b.netValue ?? "0");
  }
  if (!fresh.length) await data.create("fa.trans", { assetId: a.id, date, type: "disposal", amount: a.netValue ?? "0", description: text, sourceObject: "fa.asset", sourceId: String(a.id) });
  await data.update("fa.asset", String(a.id), { status: "disposed", disposalDate: date });
  await recalcAssets(data, [String(a.id)]);
  return { message: ctx.t("@FA:DisposeDone", { date, net }) };
}

/** Náhled odpisů: řádky běhu pro všechny karty knihy v užívání. */
async function compute(ctx: EventContext, run: RecordData) {
  const data = ctx.data;
  const def = await data.get("fa.bookDef", String(run.bookDefId));
  if (!def) throw new UserError("@FA:ErrNoBook", { book: "" });
  const dateTo = String(run.dateTo);
  await assertNotPosted(data, run);
  for (const l of await data.find("fa.depreciationLine", { runId: run.id }, { take: 100000 })) await data.remove("fa.depreciationLine", String(l.id));
  const [books, params, groups] = await Promise.all([
    data.find("fa.book", { bookDefId: def.id, method: { not: "none" } }, { take: 100000 }),
    data.find("fa.parameters", {}, { take: 1 }),
    data.find("fa.taxGroup", {}, { take: 50 }),
  ]);
  const assets = books.length ? await data.find("fa.asset", { id: { in: [...new Set(books.map((b) => String(b.assetId)))] } }, { take: books.length }) : [];
  const assetOf = new Map(assets.map((a) => [String(a.id), a]));
  const groupOf = new Map(groups.map((g) => [String(g.id), g]));
  const nextMonth = params[0]?.startNextMonth !== false;
  const accounting = def.kind !== "tax";
  const year = Number(dateTo.slice(0, 4));
  let total = zero;
  let count = 0;
  let noPlan = 0;
  for (const b of books) {
    const a = assetOf.get(String(b.assetId));
    if (!a || a.status !== "inUse" || !a.inServiceDate || String(a.inServiceDate) > dateTo) continue;
    let amount = zero;
    let months = 0;
    if (accounting) {
      if (!Number(b.lifeMonths)) {
        noPlan++;
        continue;
      }
      const start = depreciationStart(b, a, nextMonth, true);
      if (!start) continue;
      ({ amount, months } = linearAmount(b, start, dateTo));
    } else {
      if (!b.taxGroupId) {
        noPlan++;
        continue;
      }
      if (Number(b.suspendYear) === year || (b.depreciatedTo && Number(String(b.depreciatedTo).slice(0, 4)) >= year)) continue;
      amount = taxAmount(b, groupOf.get(String(b.taxGroupId)) ?? null, String(b.method));
      months = 12;
    }
    if (amount <= zero) continue;
    await data.create("fa.depreciationLine", { runId: run.id, assetId: a.id, bookId: b.id, amount: fromCents(amount), months, netBefore: b.netValue ?? "0" });
    total += amount;
    count++;
  }
  // karty dlouho v pořizování (zapomenuté zařazení)
  const limit = new Date(dateTo);
  limit.setMonth(limit.getMonth() - 6);
  const stale = await data.find("fa.asset", { status: "acquiring", acquisitionDate: { lt: limit.toISOString().slice(0, 10) } }, { take: 1000 });
  const warnings = [noPlan ? ctx.t("@FA:WarnNoPlan", { n: String(noPlan) }) : "", stale.length ? ctx.t("@FA:WarnInProgress", { n: String(stale.length) }) : ""].filter(Boolean).join("\n");
  await data.update("fa.depreciationRun", String(run.id), { total: fromCents(total), count, warnings: warnings || null });
}

/** Za období a knihu smí být zaúčtovaný jen jeden běh a jen navazující. */
async function assertNotPosted(data: DataApi, run: RecordData) {
  const posted = await data.find("fa.depreciationRun", { bookDefId: run.bookDefId, status: "posted", dateTo: { gte: String(run.dateTo) } }, { take: 1 });
  if (posted.length) throw new UserError("@FA:ErrRunPosted", { run: String(posted[0].runNum) });
}

async function postRun(ctx: EventContext, run: RecordData) {
  const data = ctx.data;
  await assertNotPosted(data, run);
  const lines = await data.find("fa.depreciationLine", { runId: run.id }, { take: 100000 });
  if (!lines.length) throw new UserError("@FA:ErrRunEmpty");
  const def = (await data.get("fa.bookDef", String(run.bookDefId)))!;
  const dateTo = String(run.dateTo);
  const ids = [...new Set(lines.map((l) => String(l.assetId)))];
  const assets = new Map((await data.find("fa.asset", { id: { in: ids } }, { take: ids.length })).map((a) => [String(a.id), a]));
  const text = ctx.t("@FA:TextDepreciation", { period: def.kind === "tax" ? dateTo.slice(0, 4) : dateTo.slice(0, 7) });
  let voucherId: unknown = null;
  if (def.postsToGl) {
    const typeIds = [...new Set([...assets.values()].map((a) => String(a.typeId ?? "")).filter(Boolean))];
    const types = new Map((typeIds.length ? await data.find("fa.assetType", { id: { in: typeIds } }, { take: typeIds.length }) : []).map((t) => [String(t.id), t]));
    const posting: PostingLine[] = [];
    for (const l of lines) {
      const a = assets.get(String(l.assetId))!;
      if (a.regime !== "company") continue;
      const type = types.get(String(a.typeId ?? ""));
      if (!type?.depreciationAccountId || !type.accumAccountId) throw new UserError("@FA:ErrNoAccounts", { type: String(type?.code ?? a.assetNum) });
      const t = `${text} · ${a.assetNum}`;
      const dims = dimsOf(a);
      posting.push({ accountId: String(type.depreciationAccountId), amount: String(l.amount), text: t, dims }, { accountId: String(type.accumAccountId), amount: fromCents(-toCents(l.amount)), text: t, dims });
    }
    if (posting.length) voucherId = (await postVoucher(data, { date: dateTo, description: `${run.runNum} · ${text}`, sourceObject: "fa.depreciationRun", sourceId: String(run.id), lines: posting })).id;
  }
  for (const l of lines) {
    await data.create("fa.trans", { assetId: l.assetId, bookDefId: def.id, date: dateTo, type: "depreciation", amount: l.amount, description: text, documentNum: String(run.runNum), sourceObject: "fa.depreciationRun", sourceId: String(run.id), runId: run.id, voucherId });
  }
  await data.update("fa.depreciationRun", String(run.id), { status: "posted", voucherId });
  await recalcAssets(data, ids);
}

/** Storno posledního běhu knihy: pohyby pryč, zaúčtování opačným dokladem. */
async function cancelRun(ctx: EventContext, run: RecordData) {
  const data = ctx.data;
  const later = await data.find("fa.depreciationRun", { bookDefId: run.bookDefId, status: "posted", dateTo: { gt: String(run.dateTo) } }, { take: 1 });
  if (later.length) throw new UserError("@FA:ErrRunOrder", { date: String(later[0].dateTo) });
  const trans = await data.find("fa.trans", { runId: run.id }, { take: 100000 });
  for (const t of trans) await data.remove("fa.trans", String(t.id));
  if (run.voucherId) {
    const gl = await data.find("gl.trans", { voucherId: run.voucherId }, { take: 100000 });
    if (gl.length)
      await postVoucher(data, {
        date: String(run.dateTo),
        description: `${ctx.t("@FA:CancelRun")} ${run.runNum}`,
        sourceObject: "fa.depreciationRun",
        sourceId: String(run.id),
        lines: gl.map((g) => ({ accountId: String(g.accountId), amount: fromCents(-toCents(g.amount)), text: (g.text as string) ?? null, dims: dimsOf(g) })),
      });
  }
  await data.update("fa.depreciationRun", String(run.id), { status: "draft", voucherId: null });
  await recalcAssets(data, [...new Set(trans.map((t) => String(t.assetId)))]);
}

/** Zaúčtovaná přijatá faktura: pohyby na kartách z řádků s majetkem (kurz z otevřené položky faktury). */
async function invoicePosted(ctx: EventContext, inv: RecordData) {
  const data = ctx.data;
  const lines = await data.find("ap.invoiceLine", { invoiceId: inv.id, faAssetId: { not: null } }, { take: 5000 });
  if (!lines.length) return;
  if ((await data.find("fa.trans", { sourceObject: "ap.invoice", sourceId: String(inv.id) }, { take: 1 })).length) return;
  const ids = [...new Set(lines.map((l) => String(l.faAssetId)))];
  const [assets, books, open] = await Promise.all([
    data.find("fa.asset", { id: { in: ids } }, { take: ids.length }),
    data.find("fa.book", { assetId: { in: ids } }, { take: ids.length * 10 }),
    data.find("ap.trans", { invoiceId: inv.id, kind: "invoice" }, { take: 1 }),
  ]);
  const assetOf = new Map(assets.map((a) => [String(a.id), a]));
  // účetní měna: poměr částky a částky v měně dokladu z otevřené položky
  const accAmt = open[0] ? toCents(open[0].amount) : zero;
  const curAmt = open[0] ? toCents(open[0].amountCur) : zero;
  const conv = (c: bigint) => (curAmt !== zero && accAmt !== curAmt ? (c * accAmt) / curAmt : c);
  const date = String(inv.invoiceDate);
  const documentNum = String(inv.externalNum ?? inv.invoiceNum ?? "");
  for (const l of lines) {
    const a = assetOf.get(String(l.faAssetId));
    if (!a) continue;
    // náklad karty = základ + neuplatněná DPH (firemní s plným nárokem bez DPH, osobní bez nároku včetně DPH)
    const tax = toCents(l.taxAmount ?? 0);
    const amount = fromCents(conv(toCents(l.amountNet ?? 0) + tax - shareOf(tax, deductPctOf(l))));
    const use = String(l.faUse ?? "acquisition");
    const base = { assetId: a.id, date, amount, description: (l.description as string) ?? null, documentNum, sourceObject: "ap.invoice", sourceId: String(inv.id), voucherId: inv.voucherId ?? null };
    const own = books.filter((b) => b.assetId === a.id);
    if (use === "cost" || !own.length) await data.create("fa.trans", { ...base, type: use === "cost" ? "cost" : use });
    else for (const b of own) await data.create("fa.trans", { ...base, bookDefId: b.bookDefId, type: use });
  }
  await recalcAssets(data, ids);
}

/** Kdo schvaluje výkaz: odpovědná osoba karty (nebo nadřízené karty), jinak odpovědný za doklady (Integrace). */
async function approverOf(data: DataApi, asset: RecordData): Promise<string | null> {
  let a: RecordData | null = asset;
  for (let i = 0; a && i < 10; i++) {
    if (a.responsible) return String(a.responsible);
    a = a.parentId ? await data.get("fa.asset", String(a.parentId)) : null;
  }
  const [p] = await data.find("int.parameters", {}, { take: 1 }).catch(() => [] as RecordData[]);
  return (p?.responsible as string) ?? null;
}

async function decide(ctx: EventContext, r: RecordData, status: "approved" | "rejected") {
  if (r.status !== "submitted") throw new UserError("@SYS:Locked");
  await ctx.data.update("fa.workReport", String(r.id), { status, decidedBy: ctx.userId });
  await closeWorkItems(ctx.data, { sourceKey: `fa.workReport:${r.id}` }, status === "approved" ? "done" : "cancelled", ctx.t(status === "approved" ? "@FA:WsApproved" : "@FA:WsRejected"), ctx.userId);
}

/** Použití karty pro podnikání v % k datu (před datem „Od“ 0); null = podíl nezadán (firemní, nebo nárok podle kódu DPH). */
export function businessPctAt(a: RecordData, date: string): number | null {
  if (a.regime === "company" || a.businessPct === null || a.businessPct === undefined || a.businessPct === "") return null;
  if (a.businessFrom && date && date.slice(0, 10) < String(a.businessFrom).slice(0, 10)) return 0;
  const pct = Number(a.businessPct);
  return Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : null;
}

export const faHandlers: Record<string, ObjectHandlers> = {
  "fa.workReport": {
    async afterSave(ctx, r, isNew) {
      if (!isNew || r.status !== "submitted") return;
      const asset = await ctx.data.get("fa.asset", String(r.assetId));
      if (!asset) return;
      const vendor = r.vendorId ? await ctx.data.get("ap.vendor", String(r.vendorId)) : null;
      await createWorkItem(ctx.data, {
        title: ctx.t("@FA:WorkTask", { num: String(r.reportNum), asset: `${asset.assetNum} ${asset.name}` }),
        kind: "approval",
        assignedTo: await approverOf(ctx.data, asset),
        description: ctx.t("@FA:WorkNotice", { num: String(r.reportNum), asset: String(asset.name), vendor: String(r.senderName ?? vendor?.accountNum ?? "") }),
        ref: { object: "fa.workReport", id: String(r.id), title: String(r.reportNum) },
        sourceKey: `fa.workReport:${r.id}`,
      });
    },
    actions: {
      approve: (ctx, r) => decide(ctx, r, "approved"),
      reject: (ctx, r) => decide(ctx, r, "rejected"),
    },
  },
  "fa.asset": {
    async beforeSave(ctx, d, isNew): Promise<ValidationErrors | void> {
      // strom bez cyklu
      if (d.parentId) {
        let p: unknown = d.parentId;
        for (let i = 0; p && i < 30; i++) {
          if (p === d.id) return { parentId: "@FA:ParentHelp" };
          p = (await ctx.data.get("fa.asset", String(p)))?.parentId;
        }
      }
      if (isNew && d.typeId) {
        const type = await ctx.data.get("fa.assetType", String(d.typeId));
        if (type) d.kind = type.kind;
      }
      if (d.regime === "company" && !d.typeId && !NO_BOOKS.has(String(d.kind))) return { typeId: "@FA:ErrNoType" };
      // použití pro podnikání: firemní celé; osobní prázdné = nárok podle kódu DPH na dokladu
      if (d.regime === "company") d.businessPct = null;
      const pct = d.businessPct === null || d.businessPct === undefined || d.businessPct === "" ? null : Number(d.businessPct);
      if (pct !== null && (pct < 0 || pct > 100)) return { businessPct: "@FA:ErrBusinessPct" };
    },
    async afterSave(ctx, a) {
      await ensureBooks(ctx.data, a);
    },
    actions: {
      placeInService: (ctx, a, _f, input) => placeInService(ctx, a, input),
      dispose: (ctx, a, _f, input) => dispose(ctx, a, input),
      async recalc(ctx, a) {
        await recalcAssets(ctx.data, [String(a.id)]);
      },
    },
  },
  "fa.book": {
    async afterSave(ctx, b, isNew) {
      // počáteční stav: hodnoty knihy a karty hned (nová prázdná kniha nic nemění)
      if (!isNew || toCents(b.openingCost ?? 0) !== zero) await recalcAssets(ctx.data, [String(b.assetId)]);
    },
  },
  "fa.depreciationRun": {
    async beforeSave(ctx, d): Promise<ValidationErrors | void> {
      const def = d.bookDefId ? await ctx.data.get("fa.bookDef", String(d.bookDefId)) : null;
      if (!d.dateTo) return;
      // daňová kniha = roční odpis k 31. 12., účetní = měsíc
      if (def?.kind === "tax") d.dateTo = `${String(d.dateTo).slice(0, 4)}-12-31`;
      else d.dateTo = monthEnd(String(d.dateTo));
    },
    actions: {
      compute: (ctx, r) => compute(ctx, r),
      post: (ctx, r) => postRun(ctx, r),
      cancel: (ctx, r) => cancelRun(ctx, r),
    },
  },
  "ap.invoiceLine": {
    /** řádek s majetkem: účet podle režimu a účelu (pořízení 042, TZ zařazené karty 02x, drobný majetek náklad) */
    async beforeSave(ctx, d): Promise<ValidationErrors | void> {
      if (!on(ctx)) return;
      if (!d.faAssetId) {
        d.faUse = null;
        const [p] = await ctx.data.find("fa.parameters", {}, { take: 1 });
        if (p?.threshold && toCents(d.amountNet ?? 0) >= toCents(p.threshold)) ctx.data.warn?.("@FA:OverThreshold", { amount: String(d.amountNet) });
        return;
      }
      const a = await ctx.data.get("fa.asset", String(d.faAssetId));
      if (!a) return;
      if (a.kind === "group") return { faAssetId: "@FA:ErrGroupNoValue" };
      if (a.status === "disposed") return { faAssetId: "@FA:ErrDisposed" };
      if (!d.faUse) d.faUse = a.status === "inUse" ? "improvement" : "acquisition";
      // nárok na odpočet podle použití karty pro podnikání k DUZP (před datem „Od“ = bez nároku); bez podílu rozhoduje kód DPH
      const pct = businessPctAt(a, "");
      if (pct !== null) {
        const inv = d.invoiceId ? await ctx.data.get("ap.invoice", String(d.invoiceId)) : null;
        d.deductPct = String(businessPctAt(a, String(inv?.taxDate ?? inv?.invoiceDate ?? "")));
      }
      if (a.regime !== "company" || d.faUse === "cost") return;
      const type = await typeOf(ctx.data, a, []);
      const account = a.kind === "small" ? type.expenseAccountId : d.faUse === "improvement" && a.status === "inUse" ? type.assetAccountId : type.inProgressAccountId;
      if (!account) throw new UserError("@FA:ErrNoAccounts", { type: String(type.code) });
      d.expenseAccountId = account;
    },
  },
  "ap.invoice": {
    async afterSave(ctx, inv) {
      if (on(ctx) && inv.status === "posted") await invoicePosted(ctx, inv);
    },
  },
};
