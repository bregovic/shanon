/**
 * Položky účtenky výdaje akce a jejich dělení: Načíst položky účtenky (z vytěženého dokladu, cena s DPH; zálohy na
 * obaly se poznají samy) a Rozdělit podle položek — co není „za všechny“, jde do odděleného výdaje se stejnou účtenkou:
 * osobní nákup a zálohy na obaly jen za plátce, „vybraní“ s prázdným Za koho k doplnění. Původní výdaj se o ně zmenší.
 * Jen žadatel (osobní žádanka z nákupního seznamu): oddělený výdaj za každého žadatele zvlášť.
 * Smazání odděleného výdaje rozdělení vrátí (částka i položky zpět do původního).
 */
import { fromCents, toCents } from "@/core/money";
import { UserError, type EventContext, type ObjectHandlers, type RecordData } from "@/core/module";

/** záloha na obal / vratná lahev / přepravka (vytěžení je dává samostatně se sazbou 0) */
export const isDeposit = (description: unknown, taxRate: unknown) =>
  /z[áa]loh|vratn|obal|p[řr]epravk|l[áa]hev|lahv|pfand|deposit/i.test(String(description ?? "")) && Math.abs(Number(taxRate ?? 0)) < 0.01;

const GROUPS = ["payer", "selected", "deposit"] as const;

/**
 * Položky výdaje z vytěžené účtenky dokladu (cena s DPH, zálohy na obaly se poznají samy):
 * dosavadní položky nahradí. Vrátí, kolik jich založila. Používá Načíst položky účtenky
 * i Rozdělit podle položek (to si je načte samo, když ještě žádné nejsou).
 */
async function loadReceiptItems(ctx: EventContext, e: RecordData): Promise<number> {
  if (!e.documentId) throw new UserError("@GAB:ItemsNoDocument");
  if ((await ctx.data.find("gab.eventExpense", { parentId: e.id }, { take: 1 })).length) throw new UserError("@GAB:ItemsAlreadySplit");
  const lines = (await ctx.data.find("int.documentLine", { documentId: e.documentId }, { take: 1000 })).sort((a, b) => Number(a.lineNum ?? 0) - Number(b.lineNum ?? 0));
  if (!lines.length) throw new UserError("@GAB:ItemsNoLines");
  for (const it of await ctx.data.find("gab.eventExpenseItem", { expenseId: e.id }, { take: 1000 })) await ctx.data.remove("gab.eventExpenseItem", String(it.id));
  for (const l of lines) {
    // cena s DPH: základ × (1 + sazba); u neplátce stejně — platilo se s daní
    const gross = (toCents(l.amountNet ?? 0) * BigInt(Math.round((100 + Number(l.taxRate ?? 0)) * 100)) + BigInt(5000)) / BigInt(10000);
    await ctx.data.create("gab.eventExpenseItem", {
      expenseId: e.id,
      eventId: e.eventId,
      description: String(l.description ?? "").slice(0, 255) || "—",
      amount: fromCents(gross),
      split: isDeposit(l.description, l.taxRate) ? "deposit" : "all",
    });
  }
  return lines.length;
}

export const expenseItemHandlers: Record<string, ObjectHandlers> = {
  // akce položky z výdaje (výběr Za koho jen z účastníků akce)
  "gab.eventExpenseItem": {
    async beforeSave(ctx, d) {
      if (d.eventId || !d.expenseId) return;
      d.eventId = (await ctx.data.get("gab.eventExpense", String(d.expenseId)))?.eventId ?? null;
    },
  },
  "gab.eventExpense": {
    // smazání odděleného výdaje: částka a položky zpět do původního
    async beforeDelete(ctx, d) {
      if (!d.parentId) return;
      const parent = await ctx.data.get("gab.eventExpense", String(d.parentId));
      if (!parent) return;
      for (const it of await ctx.data.find("gab.eventExpenseItem", { expenseId: d.id }, { take: 1000 }))
        await ctx.data.update("gab.eventExpenseItem", String(it.id), { expenseId: parent.id, split: it.split === "requester" ? "requester" : "all" });
      await ctx.data.update("gab.eventExpense", String(parent.id), { amount: fromCents(toCents(parent.amount ?? 0) + toCents(d.amount ?? 0)) });
    },
    actions: {
      async loadItems(ctx, e) {
        return { message: ctx.t("@GAB:ItemsLoaded", { n: String(await loadReceiptItems(ctx, e)) }) };
      },
      async splitItems(ctx, e) {
        if (e.currencyId && e.amountCur) throw new UserError("@GAB:ItemsForeignCurrency");
        let items = await ctx.data.find("gab.eventExpenseItem", { expenseId: e.id }, { take: 1000 });
        // bez položek není co dělit — z vytěžené účtenky se načtou rovnou, ať to není na dvě tlačítka
        let loaded = 0;
        if (!items.length && e.documentId) {
          loaded = await loadReceiptItems(ctx, e);
          items = await ctx.data.find("gab.eventExpenseItem", { expenseId: e.id }, { take: 1000 });
        }
        const by = new Map<string, RecordData[]>();
        // Jen žadatel: skupina za každého účastníka (requester:<id>); Jen plátce / záloha za jiného účastníka než plátce taky
        const other = (it: RecordData) => (it.split === "payer" || it.split === "deposit") && !!it.attendeeId && String(it.attendeeId) !== String(e.payerId ?? "");
        // Vybraní ze žádanky nákupního seznamu: za koho se kupovalo je jmenovitě u ní, každá tedy zvlášť
        const reqShares = new Map<string, string[]>();
        for (const it of items) {
          if (it.split !== "selected" || !it.requestId) continue;
          const who = (await ctx.data.find("gab.eventRequestShare", { requestId: it.requestId }, { take: 200 })).map((h) => String(h.attendeeId));
          if (who.length) reqShares.set(String(it.id), who);
        }
        const key = (it: RecordData) => (reqShares.has(String(it.id)) ? `request:${String(it.requestId)}` : it.split === "requester" || other(it) ? `requester:${String(it.attendeeId ?? "")}` : String(it.split));
        for (const it of items) if (it.split && it.split !== "all") by.set(key(it), [...(by.get(key(it)) ?? []), it]);
        // po samočinném načtení ještě nikdo neoznačil, co je za koho — není to chyba, jen další krok
        if (!by.size && loaded) return { message: ctx.t("@GAB:ItemsLoadedMark", { n: String(loaded) }) };
        if (!by.size) throw new UserError("@GAB:ItemsNothingToSplit");
        if (by.has("requester:")) throw new UserError("@GAB:ItemsNeedRequester");
        const att = new Map((await ctx.data.find("gab.eventAttendee", { eventId: e.eventId }, { take: 5000 })).map((a) => [String(a.id), String(a.name || a.email || "")]));
        if ((by.has("payer") || by.has("deposit")) && !e.payerId) throw new UserError("@GAB:ItemsNeedPayer");
        let moved = BigInt(0);
        let made = 0;
        for (const g of [...GROUPS, ...[...by.keys()].filter((k) => k.startsWith("requester:") || k.startsWith("request:"))]) {
          const list = by.get(g);
          const who = g.startsWith("requester:") ? g.slice(10) : null;
          if (!list?.length) continue;
          const sum = list.reduce((s, it) => s + toCents(it.amount ?? 0), BigInt(0));
          const part = await ctx.data.create("gab.eventExpense", {
            eventId: e.eventId,
            payerId: e.payerId ?? null,
            date: e.date,
            kind: "expense",
            description: `${String(e.description ?? "")} – ${who ? (att.get(who) ?? "") : g.startsWith("request:") ? (reqShares.get(String(list[0].id)) ?? []).map((a) => att.get(a) ?? "").filter(Boolean).join(", ") : ctx.t(`@GAB:ItemPart_${g}`)}`.slice(0, 255),
            amount: fromCents(sum),
            forAll: false,
            splitMode: e.splitMode ?? null,
            equalShare: e.equalShare ?? false,
            documentId: e.documentId ?? null,
            parentId: e.id,
          });
          const named = g.startsWith("request:") ? (reqShares.get(String(list[0].id)) ?? []) : null;
          if (named) for (const a of named) await ctx.data.create("gab.eventExpenseShare", { expenseId: part.id, attendeeId: a });
          else if (g !== "selected") await ctx.data.create("gab.eventExpenseShare", { expenseId: part.id, attendeeId: who ?? e.payerId });
          for (const it of list) await ctx.data.update("gab.eventExpenseItem", String(it.id), { expenseId: part.id });
          moved += sum;
          made++;
        }
        const rest = toCents(e.amount ?? 0) - moved;
        if (rest < BigInt(0)) throw new UserError("@GAB:ItemsOverAmount");
        await ctx.data.update("gab.eventExpense", String(e.id), { amount: fromCents(rest) });
        return { message: ctx.t(by.has("selected") ? "@GAB:ItemsSplitSelected" : "@GAB:ItemsSplitDone", { n: String(made) }) };
      },
    },
  },
};
