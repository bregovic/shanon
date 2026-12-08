/** WebUSB sériový port (PL2303): sekvence inicializace, nastavení linky, čtení / zápis, odpojení, chyby. */
import { describe, expect, it } from "vitest";
import { chipOf, lineCoding, usbErrorText, WebUsbPort, type UsbDeviceLike } from "@/lib/webusb-serial";

interface Call { kind: string; req?: number; value?: number; index?: number; type?: string; data?: number[] }

function fake(pid = 0x23a3, rx: number[][] = []) {
  const calls: Call[] = [];
  const out: number[][] = [];
  const queue = [...rx];
  let fail = false;
  const dev = {
    vendorId: 0x067b, productId: pid, deviceVersionMajor: pid === 0x2303 ? 3 : 1, deviceVersionMinor: 0, deviceVersionSubminor: 0,
    opened: false,
    configuration: { interfaces: [{ interfaceNumber: 0, claimed: false, alternate: { endpoints: [
      { endpointNumber: 1, direction: "in", type: "interrupt" },
      { endpointNumber: 3, direction: "in", type: "bulk" },
      { endpointNumber: 2, direction: "out", type: "bulk" },
    ] } }] },
    async open() { dev.opened = true; },
    async close() { dev.opened = false; },
    async selectConfiguration() {},
    async claimInterface() {},
    async releaseInterface() {},
    async controlTransferOut(s, d) { calls.push({ kind: "out", type: s.requestType, req: s.request, value: s.value, index: s.index, data: d ? [...new Uint8Array(d as ArrayBuffer)] : undefined }); return { status: "ok" }; },
    async controlTransferIn(s) { calls.push({ kind: "in", type: s.requestType, req: s.request, value: s.value, index: s.index }); return { status: "ok", data: new DataView(new ArrayBuffer(1)) }; },
    async transferIn() {
      if (fail) throw Object.assign(new Error("gone"), { name: "NotFoundError" });
      const n = queue.shift();
      if (!n) { await new Promise((r) => setTimeout(r, 5)); return { status: "ok", data: new DataView(new ArrayBuffer(0)) }; }
      return { status: "ok", data: new DataView(Uint8Array.from(n).buffer) };
    },
    async transferOut(ep, d) { out.push([...new Uint8Array(d as ArrayBuffer)]); void ep; return { status: "ok" }; },
  } as UsbDeviceLike;
  return { dev, calls, out, breakIt: () => (fail = true) };
}

describe("WebUSB PL2303", () => {
  it("typ čipu podle PID a bcdDevice", () => {
    expect(chipOf(0x067b, 0x23a3, 0x0100)).toBe("HXN");
    expect(chipOf(0x067b, 0x23c3, 0)).toBe("HXN");
    expect(chipOf(0x067b, 0x2303, 0x0300)).toBe("HX");
    expect(chipOf(0x1234, 0x2303, 0)).toBe("neznámý");
  });

  it("SET_LINE_CODING: 7 bajtů pro rychlost, stop bity, paritu, datové bity", () => {
    expect([...lineCoding({ baudRate: 9600, dataBits: 8, parity: "none", stopBits: 1 })]).toEqual([0x80, 0x25, 0, 0, 0, 0, 8]);
    expect([...lineCoding({ baudRate: 115200, dataBits: 7, parity: "even", stopBits: 2 })]).toEqual([0x00, 0xc2, 0x01, 0, 2, 2, 7]);
    expect([...lineCoding({ baudRate: 1200, dataBits: 8, parity: "odd", stopBits: 1 })]).toEqual([0xb0, 0x04, 0, 0, 0, 1, 8]);
  });

  it("HXN: bez vendor inicializace, linka + DTR/RTS; čtení a zápis", async () => {
    const { dev, calls, out } = fake(0x23a3, [[0x06, 0x02], [0x31, 0x03]]);
    const port = new WebUsbPort(dev);
    expect(port.chip).toBe("HXN");
    await port.open({ baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none" });
    expect(calls.some((c) => c.type === "vendor")).toBe(false);
    expect(calls.find((c) => c.req === 0x20)?.data).toEqual([0x80, 0x25, 0, 0, 0, 0, 8]);
    expect(calls.find((c) => c.req === 0x22)?.value).toBe(3);
    const r = port.readable!.getReader();
    const got: number[] = [];
    while (got.length < 4) got.push(...((await r.read()).value ?? []));
    expect(got).toEqual([0x06, 0x02, 0x31, 0x03]);
    const w = port.writable!.getWriter();
    await w.write(Uint8Array.from([5, 0x11]));
    w.releaseLock();
    expect(out).toEqual([[5, 0x11]]);
    await r.cancel();
    r.releaseLock();
    await port.close();
    expect(dev.opened).toBe(false);
  });

  it("HX: vendor inicializace před nastavením linky", async () => {
    const { dev, calls } = fake(0x2303);
    const port = new WebUsbPort(dev);
    await port.open({ baudRate: 9600 });
    const i = calls.findIndex((c) => c.type === "vendor");
    const l = calls.findIndex((c) => c.req === 0x20);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(l);
    await port.close();
  });

  it("odpojení ukončí čtení chybou", async () => {
    const { dev } = fake();
    const port = new WebUsbPort(dev);
    await port.open({ baudRate: 9600 });
    const r = port.readable!.getReader();
    const p = r.read();
    port.notifyDisconnected();
    await expect(p).rejects.toThrow();
  });

  it("česká hlášení chyb", () => {
    expect(usbErrorText({ name: "NotFoundError" })).toMatch(/nenalezeno|nepodporuje/);
  });
});
