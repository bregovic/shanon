/**
 * Úložiště obsahu souborů. Výchozí ovladač drží data v databázi
 * (sys_file_blob, pod RLS tenanta). Další ovladač — vlastní bucket tenanta
 * (Cloudflare R2 / S3, konfigurace v sys_tenant.storage) — doplní stejné
 * rozhraní; DocuRef si pamatuje, kde jeho soubor leží (storage + storageKey).
 */
import { createHash, createHmac } from "node:crypto";
import type { Tx } from "./db";

export interface FileStorage {
  id: string;
  put(tx: Tx, tenantId: string, data: Buffer): Promise<string>;
  get(tx: Tx, tenantId: string, key: string): Promise<Buffer | null>;
  remove(tx: Tx, tenantId: string, key: string): Promise<void>;
}

export const dbStorage: FileStorage = {
  id: "db",
  async put(tx, tenantId, data) {
    const blob = await tx.sysFileBlob.create({ data: { tenantId, data: new Uint8Array(data) }, select: { id: true } });
    return blob.id;
  },
  async get(tx, tenantId, key) {
    const blob = await tx.sysFileBlob.findFirst({ where: { id: key, tenantId } });
    return blob ? Buffer.from(blob.data) : null;
  },
  async remove(tx, tenantId, key) {
    await tx.sysFileBlob.deleteMany({ where: { id: key, tenantId } });
  },
};

/**
 * Cizí úložiště jen ke čtení (odkaz na soubor jiného systému, např. sken dokladu v DMS — nic se nekopíruje).
 * Konfigurace z prostředí: SHANON_LINK_<ID>_ENDPOINT, _BUCKET, _KEY_ID, _SECRET (S3 / Cloudflare R2, path style).
 * Odkaz v DocuRef: storage = id (malými písmeny), storageKey = klíč objektu v bucketu. Smazání přílohy maže jen odkaz.
 */
export interface LinkConfig {
  endpoint: string;
  bucket: string;
  keyId: string;
  secret: string;
}

export function linkConfig(id: string, env: Record<string, string | undefined> = process.env): LinkConfig | null {
  const p = `SHANON_LINK_${id.toUpperCase()}_`;
  const [endpoint, bucket, keyId, secret] = ["ENDPOINT", "BUCKET", "KEY_ID", "SECRET"].map((k) => env[p + k]?.trim() ?? "");
  return endpoint && bucket && keyId && secret ? { endpoint: endpoint.replace(/\/+$/, ""), bucket, keyId, secret } : null;
}

/** Id úložiště odkazu: malá písmena a číslice, ne „db“. */
export const isLinkStorageId = (id: string) => /^[a-z][a-z0-9]{1,9}$/.test(id) && id !== "db";

const sha256 = (d: string | Buffer) => createHash("sha256").update(d).digest("hex");
const hmac = (k: Buffer | string, d: string) => createHmac("sha256", k).update(d).digest();
const encodeKey = (key: string) => key.split("/").map(encodeURIComponent).join("/");

/** Podepsaný GET (AWS Signature V4) na objekt v bucketu. */
export function signedGet(cfg: LinkConfig, key: string, now = new Date()): { url: string; headers: Record<string, string> } {
  const u = new URL(`${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${encodeKey(key)}`);
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const region = "auto";
  const payload = sha256("");
  const canonical = ["GET", u.pathname, "", `host:${u.host}`, `x-amz-content-sha256:${payload}`, `x-amz-date:${amzDate}`, "", "host;x-amz-content-sha256;x-amz-date", payload].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${cfg.secret}`, day), region), "s3"), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign).digest("hex");
  return {
    url: u.toString(),
    headers: {
      "x-amz-date": amzDate,
      "x-amz-content-sha256": payload,
      authorization: `AWS4-HMAC-SHA256 Credential=${cfg.keyId}/${scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}`,
    },
  };
}

function linkStorage(id: string): FileStorage {
  return {
    id,
    async put() {
      throw new Error(`úložiště ${id} je jen ke čtení`);
    },
    async get(_tx, _tenantId, key) {
      const cfg = linkConfig(id);
      if (!cfg) return null;
      const { url, headers } = signedGet(cfg, key);
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
      if (!res.ok) return null;
      return Buffer.from(await res.arrayBuffer());
    },
    // soubor patří cizímu systému — smazání přílohy ruší jen odkaz
    async remove() {},
  };
}

const drivers: Record<string, FileStorage> = { db: dbStorage };

export const storageFor = (id: string | null | undefined): FileStorage => {
  const k = id ?? "db";
  if (drivers[k]) return drivers[k];
  if (isLinkStorageId(k)) return (drivers[k] = linkStorage(k));
  return dbStorage;
};

/** Úložiště pro nové soubory tenanta (zatím vždy databáze). */
export const defaultStorage = (): FileStorage => dbStorage;
