/**
 * Ukázková firma pro zkušební organizaci bez IČO (žádost o demo): fiktivní uzenářství s organizací, bankou,
 * odběrateli, dodavatelem, položkami do kasy a několika fakturami — ať demo nevypadá prázdně.
 * Všechny údaje jsou vymyšlené (domény .test, IČO 12345678).
 */
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import type { RecordData } from "@/core/module";
import { inTenant, runAction, type Ctx } from "./data";

export const DEMO_COMPANY = { code: "VZOR", name: "Uzeniny Vzor s.r.o.", regNo: "12345678", vatId: "CZ12345678", vatPayer: true };

export async function seedDemoCompany(ctx: Ctx, client: PrismaClient): Promise<void> {
  const toPost: string[] = [];
  await inTenant(
    ctx,
    async (s) => {
      const api = s.api();
      const first = async (o: string, where: RecordData = {}) => (await api.find(o, where, { take: 1 }))[0] ?? null;
      const save = (o: string, id: string | null, v: RecordData) => s.save(o, id, v);
      const org = await first("org.entity");
      const orgValues = { legalName: DEMO_COMPANY.name, regNo: DEMO_COMPANY.regNo, vatId: DEMO_COMPANY.vatId, street: "Masná", houseNo: "12", city: "Brno", zipCode: "602 00", bankAccount: "2401234567/2010", email: "fakturace@uzeniny-vzor.test", phone: "+420 777 123 456" };
      if (org) await save("org.entity", String(org.id), orgValues);
      const gl221 = await first("gl.account", { accountNum: "221000" });
      if (gl221 && !(await first("bank.account"))) await save("bank.account", null, { code: "FIO", name: "Fio běžný účet", accountNum: "2401234567/2010", glAccountId: gl221.id, isDefault: true });

      // odběratelé a dodavatel
      const cg = await first("ar.group");
      const customers: string[] = [];
      for (const [name, regNo, email, city] of [
        ["Restaurace U Lípy s.r.o.", "87654321", "faktury@ulipy.test", "Brno"],
        ["Bistro Na Rohu", "11223344", "bistro@narohu.test", "Brno"],
        ["Hotel Zámeček a.s.", "55667788", "ucetni@zamecek.test", "Mikulov"],
      ]) {
        const subj = await save("gab.subject", null, { name, regNo, vatId: `CZ${regNo}`, email, city });
        customers.push(String((await save("ar.customer", null, { subjectId: subj.id, groupId: cg?.id, paymentDays: 14 })).id));
      }
      const vg = await first("ap.group");
      if (vg) {
        const vs = await save("gab.subject", null, { name: "Jatka Pohoda a.s.", regNo: "99887766", vatId: "CZ99887766", city: "Tišnov" });
        await save("ap.vendor", null, { subjectId: vs.id, groupId: vg.id, paymentDays: 30 });
      }

      // položky (potraviny 12 %) a kategorie pokladny
      const grp = await first("inv.itemGroup");
      const kg = await first("inv.unit", { code: "KG" });
      const ks = (await first("inv.unit", { code: "KS" })) ?? kg;
      const z12 = await first("tax.itemTaxGroup", { code: "Z12" });
      const cat: Record<string, string> = {};
      for (const [code, name, sortOrder] of [["UZE", "Uzeniny", 10], ["PAS", "Paštiky a pomazánky", 20]] as const) cat[code] = String((await save("inv.category", null, { code, name, sortOrder })).id);
      const items: Record<string, string> = {};
      for (const [itemNum, name, price, unit, c, weighed] of [
        ["SUN01", "Šunka dušená", "289", kg, "UZE", true],
        ["KLO01", "Klobása selská", "159", kg, "UZE", true],
        ["SLA01", "Slanina anglická", "239", kg, "UZE", true],
        ["PAR01", "Párky jemné", "189", kg, "UZE", true],
        ["PAS01", "Paštika domácí 150 g", "45", ks, "PAS", false],
        ["POM01", "Škvarková pomazánka 200 g", "59", ks, "PAS", false],
      ] as const) {
        if (!grp || !unit) continue;
        items[itemNum] = String((await save("inv.item", null, { itemNum, name, groupId: grp.id, unitId: unit.id, salesPrice: price, itemTaxGroupId: z12?.id ?? null, categoryId: cat[c], weighed })).id);
      }

      // vystavené faktury: dvě zaúčtované, jedna rozpracovaná
      const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
      for (const [ci, days, lines, post] of [
        [0, 20, [["SUN01", "12.5"], ["KLO01", "8"]], true],
        [1, 9, [["PAR01", "6"], ["PAS01", "24"], ["POM01", "18"]], true],
        [2, 1, [["SLA01", "4.2"], ["SUN01", "5"]], false],
      ] as const) {
        if (!customers[ci]) continue;
        const inv = await save("ar.invoice", null, { customerId: customers[ci], invoiceDate: day(days) });
        for (const [it, qty] of lines) if (items[it]) await save("ar.invoiceLine", null, { invoiceId: inv.id, itemId: items[it], qty });
        if (post) toPost.push(String(inv.id));
      }
    },
    client,
  );
  // zaúčtování každé zvlášť (vlastní transakce) — nepovede-li se, demo zůstane s konceptem
  for (const id of toPost) await runAction(ctx, "ar.invoice", id, "post", client).catch((e) => console.error("demo: zaúčtování ukázkové faktury", e));
}
