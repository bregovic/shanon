/**
 * Sériový port přes WebUSB s vlastním ovladačem Prolific PL2303 (druhá cesta vedle Web Serial).
 *
 * Proč: Chrome na Androidu nemá ovladač pro PL2303, Web Serial tam vidí jen zařízení třídy CDC-ACM.
 * `WebUsbPort` má stejné rozhraní jako port Web Serial (`open`, `close`, `readable`, `writable`, `getInfo`),
 * takže vrstvy nad ním (`scale.ts`, `scale-driver.ts`) nepoznají, kudy jedou.
 *
 * Ovladač je vlastní zápis v TypeScriptu podle popisu chování knihovny usb-serial-for-android
 * (ProlificSerialDriver, MIT, © Mike Wakerly a spol.) a dokumentace linuxového ovladače pl2303.
 * Přesné vendor sekvence je nutné ověřit na fyzickém zařízení (HX × HXN/GC/GS).
 */

export const PROLIFIC_VID = 0x067b;
const HX_PID = 0x2303;
/** HXN / GC / GS (PID 0x23A3 a příbuzné) */
const HXN_PIDS = [0x23a3, 0x23b3, 0x23c3, 0x23d3, 0x23e3, 0x23f3];

export type Pl2303Chip = "HX" | "HXN" | "neznámý";

/** Typ čipu podle PID a bcdDevice (HXN = 0x0100 / PID 0x23A3…, HX = 0x0300 a vyšší). */
export function chipOf(vendorId: number, productId: number, bcd: number): Pl2303Chip {
  if (vendorId !== PROLIFIC_VID) return "neznámý";
  if (HXN_PIDS.includes(productId) || bcd === 0x0100) return "HXN";
  if (productId === HX_PID) return "HX";
  return "neznámý";
}

// --- minimální typy WebUSB (lib.dom je nemá) ---
export interface UsbEndpointLike {
  endpointNumber: number;
  direction: "in" | "out";
  type: string;
  packetSize?: number;
}
export interface UsbDeviceLike {
  vendorId: number;
  productId: number;
  deviceVersionMajor?: number;
  deviceVersionMinor?: number;
  deviceVersionSubminor?: number;
  opened: boolean;
  configuration?: { interfaces: { interfaceNumber: number; claimed?: boolean; alternate: { endpoints: UsbEndpointLike[] } }[] } | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  releaseInterface(n: number): Promise<void>;
  controlTransferOut(setup: UsbSetup, data?: BufferSource): Promise<{ status: string }>;
  controlTransferIn(setup: UsbSetup, length: number): Promise<{ status: string; data?: DataView }>;
  transferIn(endpoint: number, length: number): Promise<{ status: string; data?: DataView }>;
  transferOut(endpoint: number, data: BufferSource): Promise<{ status: string }>;
}
interface UsbSetup {
  requestType: "standard" | "class" | "vendor";
  recipient: "device" | "interface" | "endpoint" | "other";
  request: number;
  value: number;
  index: number;
}
export interface UsbApi {
  getDevices(): Promise<UsbDeviceLike[]>;
  requestDevice(o: { filters: { vendorId?: number }[] }): Promise<UsbDeviceLike>;
  addEventListener?(type: "connect" | "disconnect", fn: (e: { device: UsbDeviceLike }) => void): void;
  removeEventListener?(type: "connect" | "disconnect", fn: (e: { device: UsbDeviceLike }) => void): void;
}
export const usbApi = (): UsbApi | undefined => (typeof navigator !== "undefined" ? (navigator as unknown as { usb?: UsbApi }).usb : undefined);

export interface LineSettings {
  baudRate: number;
  dataBits?: number;
  stopBits?: number;
  parity?: string;
}

/** SET_LINE_CODING: 7 bajtů – rychlost (LE 32 b), stop bity (0 = 1, 2 = 2), parita (0 N, 1 O, 2 E), datové bity. */
export function lineCoding(o: LineSettings): Uint8Array {
  const b = new Uint8Array(7);
  new DataView(b.buffer).setUint32(0, o.baudRate, true);
  b[4] = o.stopBits === 2 ? 2 : 0;
  b[5] = o.parity === "odd" ? 1 : o.parity === "even" ? 2 : 0;
  b[6] = o.dataBits === 7 ? 7 : 8;
  return b;
}

/** Česká hlášení chyb WebUSB (zařízení nenalezeno, zamítnuto, obsazeno, bez WebUSB). */
export function usbErrorText(e: unknown): string {
  const err = e as { name?: string; message?: string };
  if (!usbApi()) return "Tento prohlížeč nepodporuje WebUSB. Použijte Chrome na Androidu.";
  if (err?.name === "NotFoundError") return "Zařízení nenalezeno – zkontrolujte kabel a hub.";
  if (err?.name === "SecurityError" || err?.name === "NotAllowedError") return "Přístup k USB zařízení byl zamítnut.";
  if (err?.name === "NetworkError" || err?.name === "InvalidStateError") return "Zařízení je obsazené jinou aplikací – zavřete ji a zkuste to znovu.";
  return err?.message ?? String(e);
}

/** Náhrada za port Web Serial nad zařízením PL2303. */
export class WebUsbPort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  chip: Pl2303Chip;
  private iface = 0;
  private epIn = 0x83;
  private epOut = 0x02;
  private closed = true;
  private errorStream: ((e: unknown) => void) | null = null;

  constructor(readonly device: UsbDeviceLike) {
    this.chip = chipOf(device.vendorId, device.productId, bcdOf(device));
  }

  getInfo() {
    return { usbVendorId: this.device.vendorId, usbProductId: this.device.productId };
  }

  private vendorOut(value: number, index: number) {
    return this.device.controlTransferOut({ requestType: "vendor", recipient: "device", request: 0x01, value, index });
  }
  private vendorIn(value: number, index: number) {
    return this.device.controlTransferIn({ requestType: "vendor", recipient: "device", request: 0x01, value, index }, 1);
  }
  private classOut(request: number, value: number, data?: Uint8Array) {
    return this.device.controlTransferOut({ requestType: "class", recipient: "interface", request, value, index: this.iface }, data as BufferSource | undefined);
  }

  /** DTR / RTS (SET_CONTROL_LINE_STATE). */
  setSignals(s: { dtr?: boolean; rts?: boolean }) {
    return this.classOut(0x22, (s.dtr ? 1 : 0) | (s.rts ? 2 : 0));
  }

  async open(o: LineSettings): Promise<void> {
    const d = this.device;
    if (!d.opened) await d.open();
    if (!d.configuration) await d.selectConfiguration(1);
    const ifc = d.configuration?.interfaces.find((i) => i.alternate.endpoints.some((e) => e.type === "bulk")) ?? d.configuration?.interfaces[0];
    if (!ifc) throw new Error("USB: zařízení nemá sériové rozhraní");
    this.iface = ifc.interfaceNumber;
    const bulk = ifc.alternate.endpoints.filter((e) => e.type === "bulk");
    this.epIn = bulk.find((e) => e.direction === "in")?.endpointNumber ?? 3;
    this.epOut = bulk.find((e) => e.direction === "out")?.endpointNumber ?? 2;
    if (!ifc.claimed) await d.claimInterface(this.iface);
    // inicializace čipu (HXN ji nepotřebuje)
    if (this.chip !== "HXN") {
      await this.vendorIn(0x8484, 0);
      await this.vendorOut(0x0404, 0);
      await this.vendorIn(0x8484, 0);
      await this.vendorIn(0x8383, 0);
      await this.vendorIn(0x8484, 0);
      await this.vendorOut(0x0404, 1);
      await this.vendorIn(0x8484, 0);
      await this.vendorIn(0x8383, 0);
      await this.vendorOut(0, 1);
      await this.vendorOut(1, 0);
      await this.vendorOut(2, 0x44);
    }
    await this.classOut(0x20, 0, lineCoding(o));
    await this.setSignals({ dtr: true, rts: true });
    if (this.chip !== "HXN") {
      await this.vendorOut(0x08, 0).catch(() => undefined); // vyprázdnit příjem
      await this.vendorOut(0x09, 0).catch(() => undefined); // vyprázdnit odesílání
    }
    this.closed = false;
    const dev = d;
    this.readable = new ReadableStream<Uint8Array>({
      start: (c) => {
        this.errorStream = (e) => {
          try {
            c.error(e);
          } catch {
            /* už zavřeno */
          }
        };
      },
      pull: async (c) => {
        // smyčka transferIn (64 B); prázdný přenos = nic nepřišlo, zkusit znovu
        while (!this.closed) {
          let r: { status: string; data?: DataView };
          try {
            r = await dev.transferIn(this.epIn, 64);
          } catch (e) {
            if (this.closed) return c.close();
            this.closed = true;
            throw e;
          }
          if (r.status === "stall") continue;
          if (r.status !== "ok") throw new Error(`USB: přenos selhal (${r.status})`);
          if (r.data && r.data.byteLength) {
            c.enqueue(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength).slice());
            return;
          }
        }
        c.close();
      },
      cancel: () => {
        this.closed = true;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: async (chunk) => {
        for (let i = 0; i < chunk.length; i += 64) {
          const r = await dev.transferOut(this.epOut, chunk.slice(i, i + 64));
          if (r.status !== "ok") throw new Error(`USB: zápis selhal (${r.status})`);
        }
      },
    });
  }

  /** Zařízení bylo odpojeno: čtení skončí chybou, ovladač váhy přejde do Odpojeno a připojí znovu. */
  notifyDisconnected() {
    this.closed = true;
    this.errorStream?.(new Error("USB: zařízení odpojeno"));
  }

  async close(): Promise<void> {
    this.closed = true;
    this.readable = null;
    this.writable = null;
    const d = this.device;
    if (d.opened) {
      await this.setSignals({ dtr: false, rts: false }).catch(() => undefined);
      await d.releaseInterface(this.iface).catch(() => undefined);
      await d.close().catch(() => undefined);
    }
  }
}

function bcdOf(d: UsbDeviceLike): number {
  return ((d.deviceVersionMajor ?? 0) << 8) | ((d.deviceVersionMinor ?? 0) << 4) | (d.deviceVersionSubminor ?? 0);
}

/** Jedna instance portu na zařízení (getDevices vrací stále stejné objekty). */
const ports = new WeakMap<UsbDeviceLike, WebUsbPort>();
export function usbPortOf(d: UsbDeviceLike): WebUsbPort {
  let p = ports.get(d);
  if (!p) {
    p = new WebUsbPort(d);
    ports.set(d, p);
  }
  return p;
}

let listening = false;
function listenDisconnect() {
  if (listening) return;
  listening = true;
  usbApi()?.addEventListener?.("disconnect", (e) => ports.get(e.device)?.notifyDisconnected());
}

/** Dříve povolené zařízení PL2303 (bez dialogu). */
export async function grantedUsbScalePort(): Promise<WebUsbPort | null> {
  const api = usbApi();
  if (!api) return null;
  listenDisconnect();
  const d = (await api.getDevices()).find((x) => x.vendorId === PROLIFIC_VID);
  return d ? usbPortOf(d) : null;
}

/** Výběr zařízení PL2303 (dialog prohlížeče, jen po kliknutí). */
export async function requestUsbScalePort(): Promise<WebUsbPort | null> {
  const api = usbApi();
  if (!api) throw new Error("WebUSB chybí");
  listenDisconnect();
  const d = await api.requestDevice({ filters: [{ vendorId: PROLIFIC_VID }] });
  return usbPortOf(d);
}
