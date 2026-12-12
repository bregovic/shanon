/**
 * Vytěžování dokladů přes OpenAI (Responses API, strukturovaný výstup).
 *
 * Napojení druhu „ocr“: ovladač `openai` (klíč v napojení, šifrovaně) nebo
 * `openaiTest` (testovací prostředí — klíč z proměnné prostředí serveru
 * `SHANON_TEST_OCR_KEY`, do databáze se neukládá). Denní strop dokladů
 * na napojení hlídá `dailyLimit` (počet volání v int.log za den).
 *
 * Volá se vždy mimo databázovou transakci (`src/server/doc-import.ts`).
 */
import { UserError, type RecordData } from "@/core/module";
import { revealSecret } from "@/server/secrets";

export const DEFAULT_OCR_MODEL = "gpt-5.4-mini";
/** Modely, které OpenAI vyřadil (volání vrací 404) — nahradí se výchozím, v nastavení napojení je přepíše setup. */
export const RETIRED_OCR_MODELS = ["gpt-5-mini"];
/** Model napojení; prázdný nebo vyřazený = výchozí. */
export const ocrModel = (conn: RecordData): string => {
  const m = String(conn.model ?? "").trim();
  return !m || RETIRED_OCR_MODELS.includes(m) ? DEFAULT_OCR_MODEL : m;
};
const API = "https://api.openai.com/v1";

const str = { type: ["string", "null"] };
const num = { type: ["number", "null"] };
const party = {
  type: "object",
  additionalProperties: false,
  required: ["name", "regNo", "vatId", "street", "city", "zip", "country", "bankAccount", "iban"],
  properties: { name: str, regNo: str, vatId: str, street: str, city: str, zip: str, country: str, bankAccount: str, iban: str },
};

/** Schéma odpovědi — všechna pole povinná (strict), chybějící = null. */
export const OCR_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["docType", "confidence", "uncertainFields", "issuer", "recipient", "docNumber", "orderNumber", "issueDate", "taxDate", "dueDate", "vs", "currency", "amountNet", "taxAmount", "amountGross", "reverseCharge", "lines", "note"],
  properties: {
    docType: { type: "string", enum: ["invoice", "advance", "order", "receipt", "creditNote", "donation", "other"] },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    uncertainFields: { type: "array", items: { type: "string" } },
    issuer: party,
    recipient: party,
    docNumber: str,
    orderNumber: str,
    issueDate: str,
    taxDate: str,
    dueDate: str,
    vs: str,
    currency: str,
    amountNet: num,
    taxAmount: num,
    amountGross: num,
    reverseCharge: { type: "boolean" },
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["description", "qty", "unit", "unitPrice", "taxRate", "amountNet", "kind"],
        properties: { description: str, qty: num, unit: str, unitPrice: num, taxRate: num, amountNet: num, kind: { type: ["string", "null"], enum: ["goods", "service", null] } },
      },
    },
    note: str,
  },
};

export interface OcrParty {
  name: string | null;
  regNo: string | null;
  vatId: string | null;
  street: string | null;
  city: string | null;
  zip: string | null;
  country: string | null;
  bankAccount: string | null;
  iban: string | null;
}
export interface OcrResult {
  docType: "invoice" | "advance" | "order" | "receipt" | "creditNote" | "donation" | "other";
  /** jak jistě je doklad přečtený (nečitelný sken, ručně psané, chybějící údaje → medium / low) */
  confidence?: "high" | "medium" | "low";
  /** názvy polí, kterými si vytěžení není jisté (amountGross, issuer.regNo…) */
  uncertainFields?: string[];
  issuer: OcrParty;
  recipient: OcrParty;
  docNumber: string | null;
  orderNumber: string | null;
  issueDate: string | null;
  taxDate: string | null;
  dueDate: string | null;
  vs: string | null;
  currency: string | null;
  amountNet: number | null;
  taxAmount: number | null;
  amountGross: number | null;
  /** zaokrouhlení celkové částky (ISDOC PayableRoundingAmount) — k úhradě = amountGross + rounding */
  rounding?: number | null;
  /** tuzemská přenesená daňová povinnost (§ 92a) — daň přizná odběratel; ISDOC i vytěžení */
  reverseCharge?: boolean | null;
  /** khItemCode: kód předmětu plnění PDP (jen z ISDOC) */
  lines: { description: string | null; qty: number | null; unit: string | null; unitPrice: number | null; taxRate: number | null; amountNet: number | null; khItemCode?: string | null; kind?: "goods" | "service" | null }[];
  note: string | null;
}

const SYSTEM = [
  "Čteš české i zahraniční účetní doklady (faktury, zálohové faktury, objednávky, účtenky, dobropisy).",
  "Vrať údaje přesně podle dokladu, nic nedomýšlej; co na dokladu není, dej null.",
  "Data ve formátu RRRR-MM-DD. Částky jako čísla s tečkou, bez měny a mezer.",
  "issuer = vystavitel (dodavatel), recipient = příjemce (odběratel). IČO do regNo bez mezer, DIČ do vatId i s předponou země.",
  "Řádky: vypiš všechny položky dokladu, žádnou nevynechávej ani nespojuj (i dlouhá účtenka má desítky řádků); součet amountNet řádků = amountNet dokladu. Zálohy na obaly a vratné lahve jsou samostatné řádky se sazbou 0.",
  "Řádky: unitPrice a amountNet bez DPH; když doklad uvádí ceny s DPH, přepočti je na základ podle sazby. taxRate v procentech (21, 12, 0).",
  "Řádky: kind = goods pro hmotné věci (materiál, zboží, náhradní díly, spotřební materiál, kancelářské potřeby, elektronika, nábytek, nářadí, PHM) a dopravu či balné k nim; kind = service pro služby (práce, montáž, oprava, nájem, telefon a internet, poradenství, předplatné, ubytování, samostatně fakturovaná doprava osob). Nevíš-li, null.",
  "Měna jako kód ISO (CZK, EUR). vs = variabilní symbol, jen číslice.",
  "reverseCharge: true, když doklad uvádí přenesenou daňovou povinnost (\"daň odvede zákazník\", \"§ 92a\", \"reverse charge\", \"přenesení daňové povinnosti\"); taxRate pak uveď sazbu z dokladu (např. 21) a taxAmount tak, jak je na dokladu (obvykle 0). Jinak false.",
  "confidence: high jen když jsou všechny důležité údaje (dodavatel s IČO, číslo dokladu, data, částky) dobře čitelné a sedí; jinak medium nebo low. Do uncertainFields vypiš názvy polí, kterými si nejsi jistý (např. amountGross, issueDate, issuer.regNo, lines).",
  "Potvrzení o přijetí daru, darovací smlouva nebo dar bez protiplnění = docType donation (issuer = obdarovaný, který potvrzení vystavil; recipient = dárce; bez DPH).",
].join(" ");

/** HTTP stav, při kterém je vytěžování dočasně nedostupné (ne chyba dokladu). */
export const ocrUnavailableStatus = (status: number) => [401, 402, 403, 408, 429].includes(status) || status >= 500;

/** Důvody, kdy se doklad nevytěžil, protože vytěžování není k dispozici — doklad zůstává Nový a počká na další pokus. */
export const OCR_UNAVAILABLE = ["@INT:OcrUnavailable", "@INT:OcrNoConnection", "@INT:OcrNoKeyIn", "@INT:OcrNoKey", "@INT:OcrNoTestKey", "@INT:OcrDailyLimit"];

/** Klíč napojení (testovací z prostředí serveru, ostrý z napojení). */
export function ocrKey(conn: RecordData): string {
  const key = conn.driver === "openaiTest" ? (process.env.SHANON_TEST_OCR_KEY ?? "") : (revealSecret(conn.apiKey) ?? "");
  if (!key) throw new UserError(conn.driver === "openaiTest" ? "@INT:OcrNoTestKey" : "@INT:OcrNoKey");
  return key;
}

export interface OcrFile {
  name: string;
  mime: string;
  data: Buffer;
}

function filePart(f: OcrFile) {
  const b64 = f.data.toString("base64");
  if (f.mime === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")) return { type: "input_file", filename: f.name, file_data: `data:application/pdf;base64,${b64}` };
  if (f.mime.startsWith("image/")) return { type: "input_image", image_url: `data:${f.mime};base64,${b64}` };
  throw new UserError("@INT:OcrFileType");
}

/** Vytěžit jeden doklad. `context` = kdo jsme (ať model pozná směr dokladu). */
export async function extractWithOpenAi(
  conn: RecordData,
  file: OcrFile,
  context: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ result: OcrResult; inTokens: number; outTokens: number; responseId: string }> {
  const key = ocrKey(conn);
  // výpadek sítě / vypršený čas = služba nedostupná, doklad počká na další pokus
  const unavailable = (e: unknown): never => {
    throw new UserError("@INT:OcrUnavailable", { reason: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
  };
  const ask = async (effort: "low" | "medium", hint: string) => {
    const res = await fetchImpl(`${API}/responses`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(240_000),
      body: JSON.stringify({
        model: ocrModel(conn),
        input: [
          { role: "system", content: SYSTEM },
          { role: "user", content: [{ type: "input_text", text: hint ? `${context}\n${hint}` : context }, filePart(file)] },
        ],
        text: { format: { type: "json_schema", name: "doklad", strict: true, schema: OCR_SCHEMA } },
        reasoning: { effort },
        max_output_tokens: 32_000,
      }),
    }).catch(unavailable);
    const j = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !j) {
      const reason = String((j?.error as { message?: string })?.message ?? `HTTP ${res.status}`).slice(0, 200);
      // služba nedostupná (klíč, kredit, přetížení, výpadek): doklad počká na další pokus, nejde o chybu dokladu
      throw new UserError(ocrUnavailableStatus(res.status) ? "@INT:OcrUnavailable" : "@INT:OcrFailed", { reason });
    }
    const output = (j.output as { type: string; content?: { type: string; text?: string }[] }[]) ?? [];
    const text = output.find((o) => o.type === "message")?.content?.find((c) => c.type === "output_text")?.text;
    if (!text) throw new UserError("@INT:OcrFailed", { reason: String(j.status ?? "empty") });
    const usage = (j.usage as { input_tokens?: number; output_tokens?: number }) ?? {};
    return { result: JSON.parse(text) as OcrResult, inTokens: usage.input_tokens ?? 0, outTokens: usage.output_tokens ?? 0, responseId: String(j.id ?? "") };
  };
  const first = await ask("low", "");
  const gap = linesGap(first.result);
  if (gap === null) return first;
  // řádky nedávají základ (vynechané položky dlouhé účtenky): jednou znovu a pečlivěji, lepší výsledek vyhrává
  const again = await ask("medium", `Předchozí čtení vynechalo položky: součet řádků se liší od základu o ${gap}. Projdi doklad celý shora dolů a vypiš všechny řádky.`).catch(() => null);
  const best = again && (linesGap(again.result) ?? 0) <= gap ? again.result : first.result;
  return { result: best, inTokens: first.inTokens + (again?.inTokens ?? 0), outTokens: first.outTokens + (again?.outTokens ?? 0), responseId: again && best === again.result ? again.responseId : first.responseId };
}

/** O kolik (Kč, absolutně) se součet základů řádků liší od základu dokladu; null = sedí (do 1 Kč) nebo nejde porovnat. */
export function linesGap(r: OcrResult): number | null {
  if (!r.lines?.length || r.amountNet === null || r.amountNet === undefined) return null;
  const sum = r.lines.reduce((a, l) => a + Math.round(100 * (l.amountNet ?? (l.qty ?? 1) * (l.unitPrice ?? 0))), 0);
  const gap = Math.abs(sum - Math.round(100 * r.amountNet)) / 100;
  return gap > 1 ? gap : null;
}

/** Test napojení: model je dostupný a klíč platí (bez dokladu, nic se neúčtuje). */
export async function testOpenAi(conn: RecordData, fetchImpl: typeof fetch = fetch): Promise<string> {
  const key = ocrKey(conn);
  const model = ocrModel(conn);
  const res = await fetchImpl(`${API}/models/${encodeURIComponent(model)}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new UserError("@INT:OcrFailed", { reason: String(j?.error?.message ?? `HTTP ${res.status}`).slice(0, 200) });
  }
  return model;
}
