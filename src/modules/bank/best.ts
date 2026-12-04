/**
 * Bankovní výpis Komerční banky ve formátu BEST (MojeBanka „export trans. hist.“, přípona .okm / .kmo).
 * Pevná šířka 473 znaků + CRLF, CP1250; popis formátu: KB „Klientský formát BEST“ v1.2, kap. 2.4.
 *
 * Věty: HO hlavička, 51 obratová (jedna na účet a den), 52 účetní transakce, 53 neúčetní (bez vlivu
 * na zůstatek — vynechává se), TO patička. Výsledek má stejný tvar jako GPC (`GpcStatement`), import
 * a kontrola součtů jsou společné.
 *
 * Pasti formátu:
 *  - Číslo výpisu (3 znaky) se čísluje od začátku roku → ukládá se s rokem („2026/007“), jinak by
 *    lednový výpis vypadal jako duplicita loňského.
 *  - Kód účtování: 0 debet, 1 kredit, 2 storno debet, 3 storno kredit. Obraty ve větě 51 jsou čisté
 *    (kredit − storno kredit), řádky se znaménkem se proto porovnávají s obraty upravenými o storna.
 *  - Kód banky protiúčtu má 7 znaků (0005500), číslo protiúčtu 16 (předčíslí 6 + číslo 10).
 */
import { unzipSync } from "fflate";
import { clean, counterAccountOf, decodeGpc, parseGpc, type GpcLine, type GpcStatement } from "./gpc";

const cents = (s: string) => BigInt(s.replace(/\D/g, "") || "0");
const signed = (s: string, sign: string) => (sign === "-" ? -cents(s) : cents(s));
const field = (row: string, offset: number, length: number) => row.slice(offset, offset + length);
const text = (s: string) => s.trim() || null;

/** rrrrmmdd → ISO, jinak null */
function date(s: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  return m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Je text výpis BEST (hlavička „HO“ + „BEST“)? */
export const isBest = (s: string) => s.startsWith("HO") && s.slice(2, 11).trim() === "BEST";

export function parseBest(content: string): GpcStatement[] {
  const out: GpcStatement[] = [];
  let cur: GpcStatement | null = null;
  // storna mění obraty ve větě 51 (čisté), řádky se znaménkem se počítají hrubě
  const storno = new Map<GpcStatement, bigint>();
  for (const row of content.split(/\r?\n/)) {
    const type = row.slice(0, 2);
    if (type === "51") {
      const day = date(field(row, 18, 8)) ?? "";
      cur = {
        account: clean(field(row, 2, 16)) ?? "",
        accountName: text(field(row, 106, 30)),
        statementNum: `${day.slice(0, 4)}/${field(row, 26, 3)}`,
        date: day,
        opening: signed(field(row, 42, 15), field(row, 57, 1)),
        closing: signed(field(row, 58, 15), field(row, 73, 1)),
        debit: signed(field(row, 74, 15), field(row, 89, 1)),
        credit: signed(field(row, 90, 15), field(row, 105, 1)),
        lines: [],
      };
      out.push(cur);
    } else if (type === "52" && cur) {
      const code = field(row, 46, 1);
      const amount = cents(field(row, 50, 15));
      const d = date(field(row, 175, 8));
      if (code === "2" || code === "3") storno.set(cur, (storno.get(cur) ?? BigInt(0)) + amount);
      const name = text(field(row, 439, 30));
      const line: GpcLine & { counterName: string | null } = {
        lineNum: cur.lines.length + 1,
        counterAccount: counterAccountOf(field(row, 23, 16), field(row, 39, 7).slice(-4)),
        counterName: name,
        vs: clean(field(row, 117, 10)),
        // kredit a storno debetu přičítají, debet a storno kreditu odečítají
        cents: code === "1" || code === "2" ? amount : -amount,
        date: d ?? cur.date,
        dateOk: d !== null,
        // zpráva pro příjemce, jinak poznámky, jinak systémový popis („Prichozi uhrada“)
        message: (text(field(row, 269, 140)) ?? text([field(row, 209, 30), field(row, 239, 30)].map((x) => x.trim()).filter(Boolean).join(" ")) ?? text(field(row, 409, 30)))?.slice(0, 140) ?? null,
      };
      cur.lines.push(line);
    }
  }
  // hrubé obraty pro kontrolu řádků: storno debetu je kladný řádek, storno kreditu záporný
  for (const [st, sum] of storno) {
    st.credit += sum;
    st.debit += sum;
  }
  return out;
}

const FIXED = /\.(okm|kmo|gpc|abo|txt)$/i;
const MAX_UNZIPPED = 20 * 1024 * 1024;

/**
 * Výpisy z pevně formátovaného souboru: BEST (KB) nebo GPC; ZIP z bankovnictví (víc denních .okm)
 * se rozbalí a výpisy jdou po sobě. CSV sem nepatří (má vlastní specifikaci) — vrací prázdné.
 */
export function parseFixedStatements(buf: Buffer): GpcStatement[] {
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    let files: Record<string, Uint8Array>;
    try {
      // jen výpisy a rozumná velikost (ochrana před „zip bombou“)
      let total = 0;
      files = unzipSync(new Uint8Array(buf), { filter: (f) => FIXED.test(f.name) && f.originalSize <= MAX_UNZIPPED && (total += f.originalSize) <= MAX_UNZIPPED });
    } catch {
      return [];
    }
    return Object.keys(files)
      .filter((n) => FIXED.test(n))
      .sort()
      .flatMap((n) => parseFixedStatements(Buffer.from(files[n])));
  }
  const content = decodeGpc(buf);
  try {
    return isBest(content) ? parseBest(content) : parseGpc(content);
  } catch {
    return [];
  }
}
