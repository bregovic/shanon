/** Protokol otevření zásuvky: zápis jen systémem (kasa), uživatel ho ručně nezaloží ani nezmění. */
import { describe, expect, it } from "vitest";
import { createPrisma } from "@/server/db";
import { inTenant, listRecords, saveRecord } from "@/server/data";
import { provisionTenant } from "@/server/provision";
import { openShiftOf } from "@/modules/pos/sale";

const client = createPrisma();
const run = Date.now().toString(36);

describe("protokol otevření zásuvky", () => {
  it("zápis ke směně, ručně nejde", async () => {
    const T = (await provisionTenant(client, { code: `t-dr-${run}`, name: "DR", adminEmail: `dr-${run}@test.local`, adminPassword: "heslo-12345", modules: ["pos"], company: { code: "T", name: "DR s.r.o." } })).ctx;
    const C = { ...T, dims: undefined };
    let reg = (await listRecords(C, "pos.register", {}, client)).rows[0];
    if (!reg) reg = await saveRecord(C, "pos.register", null, { code: "K1", name: "Kasa 1" }, undefined, client);
    await saveRecord(C, "pos.shift", null, { registerId: reg.id, openingCash: "1000" }, undefined, client);
    await inTenant(T, async (s) => {
      const api = s.sys().api();
      const sh = await openShiftOf(api, String(reg.id));
      await api.create("pos.drawerOpen", { openedAt: new Date(), registerId: reg.id, shiftId: sh?.id ?? null, userId: T.userId ?? null });
    }, client);
    const rows = (await listRecords(C, "pos.drawerOpen", {}, client)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].shiftId).toBeTruthy();
    await expect(saveRecord(C, "pos.drawerOpen", null, { openedAt: new Date().toISOString(), registerId: reg.id }, undefined, client)).rejects.toThrow();
  });
});
