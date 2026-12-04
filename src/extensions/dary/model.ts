/** Rozšíření Dary: společné výčty a pomocné funkce (jméno dárce, identita účtu). */
import { defineEnum } from "@/core/edt";

export const DarSource = defineEnum({
  id: "XDarSource",
  label: "@XDAR:Source",
  values: [
    { value: "vs", label: "@XDAR:SrcVs" },
    { value: "counterAccount", label: "@XDAR:SrcCounterAccount" },
    { value: "counterName", label: "@XDAR:SrcCounterName" },
    { value: "text", label: "@XDAR:SrcText" },
  ],
});
export const DarDirection = defineEnum({
  id: "XDarDirection",
  label: "@XDAR:Direction",
  values: [
    { value: "any", label: "@XDAR:DirAny" },
    { value: "in", label: "@XDAR:DirIn" },
    { value: "out", label: "@XDAR:DirOut" },
  ],
});
export const DarPartnerType = defineEnum({
  id: "XDarPartnerType",
  label: "@XDAR:PartnerType",
  values: [
    { value: "organization", label: "@XDAR:Organization" },
    { value: "person", label: "@XDAR:Person" },
  ],
});
export const DarNameCase = defineEnum({
  id: "XDarNameCase",
  label: "@XDAR:NameCase",
  values: [
    { value: "capsToTitle", label: "@XDAR:CapsToTitle" },
    { value: "keep", label: "@XDAR:KeepCase" },
  ],
});
export const DarStatus = defineEnum({
  id: "XDarStatus",
  label: "@XDAR:Status",
  values: [
    { value: "ok", label: "@XDAR:StOk" },
    { value: "unsorted", label: "@XDAR:StUnsorted" },
    { value: "check", label: "@XDAR:StCheck" },
  ],
});

/** Účet pro porovnání: 16 číslic (předčíslí + číslo) a kód banky, pokud je známý. Z IBAN CZ i z „pp-nnn/bbbb“. */
export function accountIdentity(v: unknown): { digits: string; bank: string } | null {
  const raw = String(v ?? "").replace(/\s/g, "").toUpperCase();
  if (!raw) return null;
  if (/^CZ\d{22}$/.test(raw)) return { digits: raw.slice(8).replace(/^0+/, ""), bank: raw.slice(4, 8) };
  const [left, bank = ""] = raw.split("/");
  const [prefix, num] = left.includes("-") ? left.split("-") : ["", left];
  if (!/^\d*$/.test(prefix) || !/^\d+$/.test(num ?? "")) return null;
  const digits = (prefix.padStart(6, "0") + num.padStart(10, "0")).replace(/^0+/, "");
  return digits ? { digits, bank: /^\d{4}$/.test(bank) ? bank : "" } : null;
}

export const LEGAL = /\b(s\.\s?r\.\s?o\.?|spol\.|a\.\s?s\.?|z\.\s?s\.?|z\.\s?ú\.?|o\.\s?p\.\s?s\.?|v\.\s?o\.\s?s\.?|k\.\s?s\.?|s\.\s?p\.?|o\.\s?s\.?)(?=\s|,|$)/giu;

/**
 * Jméno dárce z výpisu: bez krajních a zdvojených mezer; celé velkými písmeny → první písmena slov velká
 * (zkratky právních forem malými). Smíšená velikost zůstává, diakritika vždy.
 */
export function donorName(v: unknown, capsToTitle = true): string {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  const letters = s.replace(/[^\p{L}]/gu, "");
  if (!capsToTitle || letters.length < 2 || letters !== letters.toUpperCase()) return s;
  return s
    .toLocaleLowerCase("cs")
    .replace(/(^|[\s\-.,(/])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toLocaleUpperCase("cs"))
    .replace(LEGAL, (m) => m.toLocaleLowerCase("cs"));
}

