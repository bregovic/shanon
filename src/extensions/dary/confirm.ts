/**
 * Potvrzení o přijetí daru: tisková sestava žádosti o dar (náhled, PDF, Odeslat e-mailem).
 * Obdarovaný = organizace firmy, dárce = údaje uložené při vystavení (nevystavená žádost ukazuje kartu dárce
 * a nápis Náhled). Text potvrzení, místo a podepisující osoba jsou v Parametrech darů.
 */
import type { DataApi, RecordData } from "@/core/module";
import type { PrintElement, PrintLayout, PrintableDef, PrintSignatures } from "@/core/print";
import { COMPANY_FIELDS, companyData } from "@/modules/prt/printables";
import { castkaSlovy } from "@/lib/amount-words";
import { personName } from "@/modules/gab/person-name";
import { donorSnapshot } from "./donors";

/** Výchozí text potvrzení; {amount} {from} {to} {year} se doplní. */
export const DEFAULT_TEXT =
  "Potvrzujeme, že jsme od výše uvedeného dárce přijali peněžní dar v celkové výši {amount} Kč v období od {from} do {to}. " +
  "Dar bude použit na veřejně prospěšné účely v souladu s posláním organizace. " +
  "Potvrzení se vydává pro účely uplatnění odpočtu hodnoty daru ze základu daně podle § 15 odst. 1 a § 20 odst. 8 zákona č. 586/1992 Sb., o daních z příjmů.";

const day = (v: unknown) => {
  const s = String(v ?? "").slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${Number(m[3])}. ${Number(m[2])}. ${m[1]}` : "";
};
const czk = (v: unknown) => Number(v ?? 0).toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** „Polní 22, 140 00 Praha 4“ → ulice zvlášť a PSČ s obcí zvlášť (dělí poslední čárka). */
const splitAddress = (a: string) => {
  const i = a.lastIndexOf(", ");
  return i < 0 ? { addrStreet: a, addrCity: "" } : { addrStreet: a.slice(0, i), addrCity: a.slice(i + 2) };
};

async function confirmationDataset(data: DataApi, companyId: string | null, id: string) {
  const r = await data.get("xdar.request", id);
  if (!r) throw new Error("not found");
  const company = await companyData(data, companyId);
  const [params] = await data.find("xdar.parameters", {}, { take: 1 });
  const issued = r.status === "issued";
  const live = issued ? null : await donorSnapshot(data, String(r.customerId));
  const donor = issued
    ? { name: String(r.donorName ?? ""), address: String(r.donorAddress ?? ""), regNo: String(r.donorRegNo ?? ""), birthDate: String(r.donorBirthDate ?? "").slice(0, 10) }
    : { name: live!.name, address: live!.address, regNo: live!.regNo, birthDate: live!.birthDate };
  // datum narození se netiskne (k potvrzení daru není potřeba — minimalizace osobních údajů)
  const ident = donor.regNo ? `IČO ${donor.regNo}` : "";
  const links = (await data.find("xdar.requestPayment", { requestId: id }, { take: 1000 })).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const amount = String(r.matchedAmount ?? "0");
  const issueDate = issued ? String(r.issueDate ?? "").slice(0, 10) : new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague" }).format(new Date());
  // konec období nejvýš datum vystavení — potvrzení nesmí tvrdit nic o dnech, které ještě neproběhly
  const periodTo = String(r.periodTo ?? "").slice(0, 10);
  const to = issueDate && periodTo > issueDate ? issueDate : periodTo;
  const text = String((params as RecordData | undefined)?.confirmationText || DEFAULT_TEXT)
    .replaceAll("{amount}", czk(amount))
    .replaceAll("{from}", day(r.periodFrom))
    .replaceAll("{to}", day(to))
    .replaceAll("{year}", String(r.year ?? ""));
  const place = String(params?.issuePlace ?? "").trim();
  // podepisující: seznam v Parametrech darů (osoba z adresáře + funkce, podle pořadí), jinak dřívější jedno jméno
  const signRows = params ? (await data.find("xdar.signer", { parametersId: params.id }, { take: 10 })).sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0)) : [];
  const people = signRows.length ? await data.find("gab.subject", { id: { in: signRows.map((x) => String(x.subjectId)) } }, { take: 10 }) : [];
  // jméno s tituly („MUDr. Jana Nová, Ph.D.“) – tituly jsou na kartě osoby v adresáři
  const nameOf = new Map(people.map((p) => [String(p.id), personName(p)]));
  const signers = signRows.length
    ? signRows.map((x) => ({ name: nameOf.get(String(x.subjectId)) ?? "", role: String(x.role ?? ""), subjectId: String(x.subjectId) }))
    : params?.signerName ? [{ name: String(params.signerName), role: String(params.signerRole ?? ""), subjectId: "" }] : [];
  // obrázek podpisu = příloha druhu Podpis u osoby v adresáři (doplní tisk do sig.signer…)
  const signatures: PrintSignatures = {};
  signers.forEach((x, i) => {
    if (x.subjectId) signatures[`signer${i ? i + 1 : ""}`] = { objectId: "gab.subject", recordId: x.subjectId };
  });
  // číslo potvrzení = variabilní symbol dárce (nejčastější VS připojených plateb, jinak VS z karty dárce), bez VS číslo žádosti
  const vsCount = new Map<string, number>();
  for (const l of links) if (l.vs) vsCount.set(String(l.vs), (vsCount.get(String(l.vs)) ?? 0) + 1);
  let vs = [...vsCount].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  if (!vs && r.customerId) vs = String((await data.find("xdar.donorKey", { customerId: r.customerId }, { take: 1 }))[0]?.vs ?? "");
  const orgCity = String(company.city ?? "").split(/\s[–-]\s/)[0].trim();
  return {
    company,
    doc: {
      number: String(r.requestNum ?? ""),
      vs,
      confNum: vs || String(r.requestNum ?? ""),
      issueDate,
      periodFrom: r.periodFrom ?? "",
      periodTo: to,
      year: String(r.year ?? ""),
      amount,
      // částka slovy („pět set korun českých“) – na potvrzeních o daru bývá zvykem
      amountWords: castkaSlovy(amount),
      text,
      place,
      // „V Praze dne 7. 12. 2026“; bez vyplněného místa obec sídla v 1. pádě („Praha, 7. 12. 2026“ — skloňovat ji nejde spolehlivě),
      // část obce za pomlčkou (Praha – Bubeneč) se vynechá; bez sídla jen „Dne …“
      placeDate: place ? `V ${place} dne ${day(issueDate)}` : orgCity ? `${orgCity}, ${day(issueDate)}` : `Dne ${day(issueDate)}`,
      signNote: params?.electronic ? "Potvrzení je vystaveno elektronicky." : "podpis a razítko obdarovaného",
      signer: signers[0]?.name ?? "",
      signerRole: signers[0]?.role ?? "",
      signer2: signers[1]?.name ?? "",
      signer2Role: signers[1]?.role ?? "",
      signer3: signers[2]?.name ?? "",
      signer3Role: signers[2]?.role ?? "",
      draft: issued ? "" : "NÁHLED – potvrzení zatím není vystavené",
      count: String(links.length),
    },
    donor: { ...donor, ident, ...splitAddress(donor.address) },
    signatures,
    lines: links.map((l) => ({ date: l.date, vs: l.vs ?? "", amount: l.amount })),
    vat: [],
  };
}

const INK = "#1f2a37";
const ACCENT = "#1f4e79";
const MUTED = "#6b7280";
const PANEL = "#f3f5f8";
const T = (id: string, x: number, y: number, w: number, h: number, text: string, style?: Record<string, unknown>) => ({ id, type: "text" as const, x, y, w, h, text, style });

function confirmationLayout(): PrintLayout {
  const H = (id: string, x: number, y: number, w: number, text: string) => T(id, x, y, w, 5, text, { size: 7, bold: true, color: MUTED });
  return {
    paper: "a4",
    fontSize: 10,
    elements: [
      { id: "band", type: "rect", x: 0, y: 0, w: 210, h: 3, style: { fill: ACCENT, color: ACCENT } },
      { id: "logo", type: "image", x: 15, y: 11, w: 55, h: 20, field: "company.logo" },
      T("title", 85, 12, 110, 6, "POTVRZENÍ O PŘIJETÍ DARU", { size: 9, bold: true, align: "right", color: MUTED }),
      T("num", 85, 18, 110, 10, "{doc.confNum}", { size: 18, bold: true, align: "right", color: INK }),
      { ...T("draft", 15, 33, 180, 6, "{doc.draft}", { size: 10, bold: true, align: "center", color: "#b42318" }), showIf: "doc.draft" },
      // obdarovaný
      H("orgH", 15, 41, 85, "OBDAROVANÝ"),
      T("orgN", 15, 46, 85, 5, "{company.name}", { size: 10, bold: true, color: INK }),
      T("orgA", 15, 51, 85, 4.5, "{company.addrStreet}", { size: 9, color: INK }),
      T("orgA2", 15, 55.5, 85, 4.5, "{company.addrCity}", { size: 9, color: INK }),
      T("orgI", 15, 60, 85, 5, "IČO {company.regNo}", { size: 9, color: INK }),
      T("orgR", 15, 65, 85, 8, "{company.registration}", { size: 7.5, color: MUTED }),
      // dárce
      { id: "donBox", type: "rect", x: 106, y: 39, w: 89, h: 34, style: { fill: PANEL, color: PANEL } },
      H("donH", 110, 41, 82, "DÁRCE"),
      T("donN", 110, 46, 82, 5, "{donor.name}", { size: 10, bold: true, color: INK }),
      T("donA", 110, 51, 82, 4.5, "{donor.addrStreet}", { size: 9, color: INK }),
      T("donA2", 110, 55.5, 82, 4.5, "{donor.addrCity}", { size: 9, color: INK }),
      T("donI", 110, 60, 82, 5, "{donor.ident}", { size: 9, color: INK }),
      // text potvrzení
      T("text", 15, 82, 180, 22, "{doc.text}", { size: 10, color: INK }),
      {
        id: "lines",
        type: "table",
        x: 15,
        y: 108,
        w: 120,
        h: 40,
        style: { fill: ACCENT, color: "#ffffff", size: 9, rowPad: 1.6 },
        columns: [
          { field: "date", label: "Datum přijetí", width: 40, format: "date" },
          { field: "vs", label: "Variabilní symbol", width: 45, hideEmpty: true },
          { field: "amount", label: "Částka Kč", width: 35, align: "right", format: "money" },
        ],
      },
      T("totWords", 140, 129, 55, 10, "slovy: {doc.amountWords}", { size: 7.5, italic: true, color: MUTED, align: "right" }),
      { id: "totBox", type: "rect", x: 140, y: 108, w: 55, h: 20, style: { fill: ACCENT, color: ACCENT } },
      T("totH", 143, 110, 49, 5, "DAR CELKEM", { size: 7.5, bold: true, color: "#dbe7f3", align: "right" }),
      T("tot", 143, 116, 49, 9, "{doc.amount:money} Kč", { size: 15, bold: true, color: "#ffffff", align: "right" }),
      // místo, datum, podpis
      T("place", 15, 160, 100, 6, "{doc.placeDate}", { size: 10, color: INK }),
      T("for", 15, 167, 180, 6, "Za {company.name}:", { size: 10, color: INK }),
      // až tři podepisující (Parametry darů): první vlevo, druhý vpravo, třetí uprostřed; další se ukážou jen vyplnění
      ...[["", 15], ["2", 139], ["3", 77]].flatMap(([n, x]) => {
        const show = (e: PrintElement): PrintElement => (n ? { ...e, showIf: `doc.signer${n}` } : e);
        return [
          // obrázek se v rámečku zarovnává na střed, takže podpis sedí kolem 182,5 mm — spodní tahy
          // (háček u „j“, podtržení) tak přesahují čáru na 186 mm, jako když se podepisuje na papír
          show({ id: `sign${n}Img`, type: "image" as const, x: Number(x) + 8, y: 175, w: 40, h: 15, field: `sig.signer${n}`, style: { align: "center" } }),
          show({ id: `signLine${n}`, type: "line" as const, x: Number(x), y: 186, w: 56, h: 1, style: { color: "#9ca3af" } }),
          show(T(`signer${n}`, Number(x), 190, 56, 5, `{doc.signer${n}}`, { size: 10, bold: true, align: "center", color: INK })),
          show(T(`signer${n}Role`, Number(x), 195, 56, 5, `{doc.signer${n}Role}`, { size: 9, align: "center", color: MUTED })),
        ];
      }),
      T("stamp", 15, 202, 180, 6, "{doc.signNote}", { size: 7.5, color: MUTED }),
      { id: "footLine", type: "line", x: 15, y: 280, w: 180, h: 1, style: { color: "#d1d5db" } },
      T("foot", 15, 282, 180, 5, "{company.email}   {company.phone}   {company.web}", { size: 7.5, color: MUTED, align: "right" }),
    ],
  };
}

export const confirmationPrintable: PrintableDef = {
  id: "xdar.request",
  label: "@XDAR:ConfirmationDoc",
  defaultPaper: "a4",
  numberField: "requestNum",
  fields: [
    ...COMPANY_FIELDS,
    { path: "doc.number", label: "@XDAR:RequestNum" },
    { path: "doc.vs", label: "@XDAR:Vs" },
    { path: "doc.confNum", label: "@XDAR:Vs" },
    { path: "doc.signer2", label: "@XDAR:Signer" },
    { path: "doc.signer2Role", label: "@XDAR:SignerRole" },
    { path: "doc.signer3", label: "@XDAR:Signer" },
    { path: "doc.signer3Role", label: "@XDAR:SignerRole" },
    { path: "doc.issueDate", label: "@XDAR:IssueDate", format: "date" },
    { path: "doc.periodFrom", label: "@XDAR:PeriodFrom", format: "date" },
    { path: "doc.periodTo", label: "@XDAR:PeriodTo", format: "date" },
    { path: "doc.amount", label: "@XDAR:MatchedAmount", format: "money" },
    { path: "doc.amountWords", label: "@XDAR:AmountWords" },
    { path: "doc.text", label: "@XDAR:ConfirmationText" },
    { path: "doc.place", label: "@XDAR:IssuePlace" },
    { path: "doc.placeDate", label: "@XDAR:IssuePlace" },
    { path: "doc.signNote", label: "@XDAR:Electronic" },
    { path: "doc.signer", label: "@XDAR:SignerName" },
    { path: "doc.signerRole", label: "@XDAR:SignerRole" },
    { path: "donor.name", label: "@XDAR:DonorName" },
    { path: "donor.address", label: "@XDAR:Address" },
    { path: "donor.addrStreet", label: "@PRT:AddrStreet" },
    { path: "donor.addrCity", label: "@PRT:AddrCity" },
    { path: "donor.ident", label: "@XDAR:DonorIdent" },
  ],
  lineFields: [
    { path: "date", label: "@XDAR:GiftDate", format: "date" },
    { path: "vs", label: "@XDAR:Vs" },
    { path: "amount", label: "@XDAR:Amount", format: "money" },
  ],
  dataset: confirmationDataset,
  defaultLayout: confirmationLayout,
};
