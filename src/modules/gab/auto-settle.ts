/**
 * Rozúčtování akce samo: změna výdaje, Za koho, účastníka (účast, příjezd/odjezd, koeficient) nebo akce (dělení, jízdné)
 * přepočítá Zaplatil / Podíl / Rozdíl účastníků — jednou na konci operace (`DataApi.defer`), i po hromadné změně.
 * Po vystavení pohledávek už ne: podíly jsou vyfakturované, další změnu řeší pořadatel ručně (Rozúčtovat).
 */
import type { DataApi, ObjectHandlers, RecordData } from "@/core/module";
import { settleEvent } from "./expenses";

async function autoSettle(data: DataApi, eventId: string): Promise<void> {
  const ev = await data.get("gab.event", eventId);
  // navržené vyúčtování deníkem: podíly drží, změnu přepočítá až další Vyúčtovat
  if (!ev || ev.settledAt) return;
  const att = await data.find("gab.eventAttendee", { eventId }, { take: 5000 });
  if (att.some((a) => a.claimInvoiceId)) return;
  // akce bez výdajů a bez dřívějšího rozúčtování: nic (pozvánky běžných schůzek nic nepřepisují)
  if (!att.some((a) => a.expShare !== null && a.expShare !== undefined) && !(await data.find("gab.eventExpense", { eventId }, { take: 1 })).length) return;
  await settleEvent(data, eventId);
}

export function queueSettle(data: DataApi, eventId: unknown): void {
  if (eventId) data.defer?.(`gab.settle:${String(eventId)}`, () => autoSettle(data, String(eventId)));
}

const byEvent: ObjectHandlers = {
  afterSave: (ctx, d) => queueSettle(ctx.data, d.eventId),
  afterDelete: (ctx, d) => queueSettle(ctx.data, d.eventId),
};

async function shareEvent(data: DataApi, d: RecordData): Promise<void> {
  const e = d.expenseId ? await data.get("gab.eventExpense", String(d.expenseId)) : null;
  if (e) queueSettle(data, e.eventId);
}

export const autoSettleHandlers: Record<string, ObjectHandlers> = {
  "gab.eventExpense": byEvent,
  "gab.eventAttendee": byEvent,
  "gab.eventExpenseShare": { afterSave: (ctx, d) => shareEvent(ctx.data, d), afterDelete: (ctx, d) => shareEvent(ctx.data, d) },
  "gab.event": { afterSave: (ctx, d, isNew) => (isNew ? undefined : queueSettle(ctx.data, d.id)) },
};
