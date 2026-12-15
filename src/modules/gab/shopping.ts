/**
 * Nákupní seznam akce: účastníci na stránce pozvánky zapisují, co koupit (žádanka `gab.eventRequest`: co, kolik,
 * kde, „jen pro mě“). Žádanky se skládají do seznamů podle obchodu (`gab.eventShop`); kdo nakupuje, se přihlásí
 * („Koupím to“), odškrtává a nahraje účtenku k seznamu. Položky vytěžené účtenky se spárují s žádankami podle textu:
 * osobní žádanka = položka jen za žadatele (dělení Jen žadatel), co na účtence chybí, je Nekoupeno.
 * U skutečného dodavatele (řeznictví na objednávku) jde ze seznamu udělat objednávku v nákupu.
 */
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { UserError, type DataApi, type ObjectHandlers, type RecordData } from "@/core/module";
import { defineObject } from "@/core/object";

export const ShopStatus = defineEnum({
  id: "GabShopStatus",
  label: "@GL:Status",
  values: [
    { value: "open", label: "@GAB:ShopOpen", color: "informative" },
    { value: "bought", label: "@GAB:ShopBought", color: "success" },
  ],
});

export const RequestStatus = defineEnum({
  id: "GabRequestStatus",
  label: "@GL:Status",
  values: [
    { value: "requested", label: "@GAB:ReqRequested", color: "informative" },
    { value: "bought", label: "@GAB:ReqBought", color: "success" },
    { value: "missing", label: "@GAB:ReqMissing", color: "warning" },
  ],
});

const ReqUnit = defineEdt({ id: "GabRequestUnit", kind: "string", label: "@GAB:ReqUnit", maxLength: 10, transform: "trim" });

export const eventShop = defineObject({
  id: "gab.eventShop",
  table: "gab_event_shop",
  label: "@GAB:Shop",
  labelPlural: "@GAB:Shops",
  scope: "company",
  fields: {
    eventId: { edt: refEdt("gab.event", "@GAB:Event"), mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    /** skutečný dodavatel (objednávka v nákupu) */
    vendorId: { edt: refEdt("ap.vendor", "@GAB:ShopVendor"), optionalRef: true, module: "ap", help: "@GAB:ShopVendorHelp" },
    buyerId: { edt: refEdt("gab.eventAttendee", "@GAB:ShopBuyer") },
    status: { edt: enumEdt(ShopStatus), mandatory: true, default: "open" },
    expenseId: { edt: refEdt("gab.eventExpense", "@GAB:Expense"), readOnly: true },
    orderId: { edt: refEdt("ap.order", "@AP:Order"), optionalRef: true, readOnly: true, module: "ap" },
  },
  titleField: "name",
  list: ["eventId", "name", "buyerId", "status", "vendorId", "expenseId", "orderId"],
  form: [{ label: "@GAB:Shop", fields: ["eventId", "name", "buyerId", "status", "vendorId", "expenseId", "orderId"] }],
  unique: [["eventId", "name"]],
  lines: [{ object: "gab.eventRequest", field: "shopId", label: "@GAB:Requests", inline: true, columns: ["description", "qty", "unit", "attendeeId", "personal", "status"] }],
  actions: [
    { id: "matchReceipt", label: "@GAB:ShopMatch", icon: "scan" },
    { id: "createOrder", label: "@GAB:ShopOrder", icon: "send", module: "ap", when: { field: "orderId", in: [null] } },
  ],
});

export const eventRequest = defineObject({
  id: "gab.eventRequest",
  table: "gab_event_request",
  label: "@GAB:Request",
  labelPlural: "@GAB:Requests",
  scope: "company",
  fields: {
    eventId: { edt: refEdt("gab.event", "@GAB:Event"), mandatory: true },
    /** prázdné = kdekoli */
    shopId: { edt: refEdt("gab.eventShop", "@GAB:Shop") },
    attendeeId: { edt: refEdt("gab.eventAttendee", "@GAB:ReqWho") },
    description: { edt: Edts.Description, mandatory: true },
    qty: { edt: Edts.Qty, default: "1" },
    unit: { edt: ReqUnit },
    /** jen pro žadatele: zaplatí ji sám */
    personal: { edt: Edts.NoYes, label: "@GAB:ReqPersonal" },
    status: { edt: enumEdt(RequestStatus), mandatory: true, default: "requested" },
    expenseItemId: { edt: refEdt("gab.eventExpenseItem", "@GAB:ExpenseItem"), readOnly: true },
  },
  titleField: "description",
  list: ["eventId", "shopId", "description", "qty", "unit", "attendeeId", "personal", "status"],
  form: [{ label: "@GAB:Request", fields: ["eventId", "shopId", "description", "qty", "unit", "attendeeId", "personal", "status", "expenseItemId"] }],
  indexes: [["eventId", "shopId"]],
  lines: [{ object: "gab.eventRequestShare", field: "requestId", label: "@GAB:ReqFor", inline: true, columns: ["attendeeId"] }],
});

/**
 * Za koho se kupuje (jmenovitě): prázdné = za všechny, „jen pro mě“ = jen žadatel. Vybraní lidé se přenesou
 * na položku účtenky — vyúčtování ji rozdělí jen mezi ně (hlídači dětí nekupují pivo celé partě).
 */
export const eventRequestShare = defineObject({
  id: "gab.eventRequestShare",
  table: "gab_event_request_share",
  label: "@GAB:ReqFor",
  labelPlural: "@GAB:ReqFor",
  scope: "company",
  fields: {
    requestId: { edt: refEdt("gab.eventRequest", "@GAB:Request"), mandatory: true },
    attendeeId: { edt: refEdt("gab.eventAttendee", "@GAB:Attendee"), mandatory: true },
  },
  titleField: "attendeeId",
  list: ["requestId", "attendeeId"],
  form: [{ label: "@GAB:ReqFor", fields: ["requestId", "attendeeId"] }],
  unique: [["requestId", "attendeeId"]],
});

/** text pro porovnání: malá písmena bez diakritiky, slova ≥ 3 znaky (účtenky zkracují: „ROHL.TUK“) */
const words = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w));

/** shoda žádanky s položkou účtenky: slova se shodují na prvních 4 znacích (kratší celé) */
export function matchScore(request: unknown, item: unknown): number {
  const a = words(request);
  const b = words(item);
  let n = 0;
  for (const x of a) if (b.some((y) => (x.length < 4 || y.length < 4 ? x === y : x.slice(0, 4) === y.slice(0, 4)))) n++;
  return n;
}

/**
 * Spárovat žádanky seznamu s položkami účtenky jeho výdaje: nejlepší dosud volná položka; osobní žádanka nastaví
 * položce Jen žadatel. Žádanky bez shody = Nekoupeno. Vrací počet spárovaných.
 */
export async function matchShop(data: DataApi, shop: RecordData): Promise<{ matched: number; missing: number }> {
  if (!shop.expenseId) throw new UserError("@GAB:ShopNoReceipt");
  const exps = [shop.expenseId, ...(await data.find("gab.eventExpense", { parentId: shop.expenseId }, { take: 50 })).map((x) => x.id)].map(String);
  const items = await data.find("gab.eventExpenseItem", { expenseId: { in: exps } }, { take: 2000 });
  const reqs = await data.find("gab.eventRequest", { shopId: shop.id }, { take: 2000 });
  const used = new Set(reqs.map((r) => String(r.expenseItemId ?? "")).filter(Boolean));
  let matched = 0;
  let missing = 0;
  for (const r of reqs) {
    if (r.expenseItemId) continue;
    let best: RecordData | null = null;
    let score = 0;
    for (const it of items) {
      if (used.has(String(it.id)) || it.requestId) continue;
      const s = matchScore(r.description, it.description);
      if (s > score) [best, score] = [it, s];
    }
    if (!best) {
      if (r.status !== "missing") await data.update("gab.eventRequest", String(r.id), { status: "missing" });
      missing++;
      continue;
    }
    used.add(String(best.id));
    // za koho se kupovalo: jen pro sebe = žadatel, jmenovitě vybraní = dělení Vybraní (lidi vezme rozdělení ze žádanky)
    const forWhom = r.personal && r.attendeeId ? { split: "requester", attendeeId: r.attendeeId } : (await data.find("gab.eventRequestShare", { requestId: r.id }, { take: 1 })).length ? { split: "selected" } : {};
    await data.update("gab.eventExpenseItem", String(best.id), { requestId: r.id, ...forWhom });
    await data.update("gab.eventRequest", String(r.id), { status: "bought", expenseItemId: best.id });
    matched++;
  }
  return { matched, missing };
}

export const shoppingHandlers: Record<string, ObjectHandlers> = {
  "gab.eventRequest": {
    // se žádankou zmizí i Za koho (cizí klíč by smazání zastavil)
    async beforeDelete(ctx, d) {
      for (const h of await ctx.data.find("gab.eventRequestShare", { requestId: d.id }, { take: 2000 })) await ctx.data.remove("gab.eventRequestShare", String(h.id));
    },
  },
  "gab.eventShop": {
    actions: {
      async matchReceipt(ctx, shop) {
        const r = await matchShop(ctx.data, shop);
        return { message: ctx.t("@GAB:ShopMatched", { n: String(r.matched), missing: String(r.missing) }) };
      },
      /** objednávka u dodavatele: řádek za žádanku (co, kolik, MJ v textu) */
      async createOrder(ctx, shop) {
        if (!shop.vendorId) throw new UserError("@GAB:ShopNeedVendor");
        const reqs = (await ctx.data.find("gab.eventRequest", { shopId: shop.id }, { take: 2000 })).filter((r) => r.status !== "missing");
        if (!reqs.length) throw new UserError("@GAB:ShopEmpty");
        const ev = await ctx.data.get("gab.event", String(shop.eventId));
        const o = await ctx.data.create("ap.order", { vendorId: shop.vendorId, ...(ev ? { description: String(ev.title ?? "").slice(0, 255) } : {}) });
        for (const r of reqs) await ctx.data.create("ap.orderLine", { orderId: o.id, description: `${String(r.description)}${r.unit ? ` (${String(r.unit)})` : ""}`.slice(0, 255), qty: r.qty ?? "1", unitPrice: "0" });
        await ctx.data.update("gab.eventShop", String(shop.id), { orderId: o.id });
        return { message: ctx.t("@GAB:ShopOrdered", { n: String(reqs.length) }), open: { object: "ap.order", id: String(o.id) } };
      },
    },
  },
};
