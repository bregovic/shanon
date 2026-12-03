/** „Nemůžu se přihlásit“: aktivní účet dostane rovnou odkaz na nové heslo, neznámý e-mail → zpráva správci. */
import { afterAll, describe, expect, it, vi } from "vitest";

const mails: { to: string; subject: string; text: string }[] = [];
vi.mock("@/server/system-mail", async (orig) => ({
  ...(await orig<typeof import("@/server/system-mail")>()),
  sendSystemMail: async (m: { to: string; subject: string; text: string }) => (mails.push(m), true),
  supportEmail: () => "podpora@shanon.test",
  publicUrl: () => "https://shanon.test",
}));

import { createPrisma } from "@/server/db";
import { provisionTenant } from "@/server/provision";
import { requestLoginHelp } from "@/server/user-invite";

const client = createPrisma();
const run = Date.now().toString(36);
afterAll(() => client.$disconnect());

describe("nemůžu se přihlásit", () => {
  it("aktivní účet: odkaz na nové heslo uživateli, správce nic; neznámý e-mail: správci", async () => {
    const email = `help-${run}@test.local`;
    await provisionTenant(client, { code: `t-help-${run}`, name: "HELP", adminEmail: email, adminPassword: "heslo-12345", modules: [], company: { code: "H", name: "Help" } });
    await requestLoginHelp(email, "", "10.0.0.1");
    expect(mails.map((m) => m.to)).toEqual([email]);
    expect(mails[0].text).toContain("https://shanon.test/login/heslo?t=");
    const u = await client.sysUser.findUnique({ where: { email } });
    expect(u?.inviteTokenHash).toBeTruthy();

    await requestLoginHelp(`nikdo-${run}@test.local`, "Nejde mi to", "10.0.0.2");
    expect(mails.at(-1)?.to).toBe("podpora@shanon.test");
    expect(mails.at(-1)?.text).toContain("Nejde mi to");
  });
});
