---
title: Pracovní výkazy a kontrakty
module: hr
objects: hr.timesheet, hr.timesheetLine, hr.contract, hr.activity, int.importMap, int.importMapLine
order: 20
summary: Fakturační období, denní zadávání práce, kontrakty se sazbami, import z jiných systémů a fakturace.
---
## Jednou na začátku

1. **Zaměstnanci → [Zaměstnanci](/hr/employee)**: na kartě zaměstnance vyplňte pole **Uživatel**. Řádky výkazu pak dostanou
   zaměstnance podle přihlášeného uživatele (jde přepsat).
2. **[Kontrakty](/hr/contract)**: kontrakt = práce pro odběratele – název, **odběratel**, **měna** (prázdné = účetní měna; cizí
   měna se při zaúčtování faktury přepočte kurzem ČNB), **zaokrouhlení hodin** (výchozí 0,25 = čtvrthodiny, nahoru) a platnost.
3. V řádcích kontraktu **Činnosti a sazby** vyberte **vaši položku** (např. Mytí podlah, Mytí oken, Účtování závazků) –
   kód, název a **sazba** se doplní z položky (prodejní cena bez DPH); jinou dohodnutou cenu pro zákazníka přepište. Dál
   **fakturovatelná** ano / ne. Faktura z položky vezme DPH a účet tržeb. Pro jednoho odběratele může být víc činností s různými
   sazbami. **Jednotka** = za co je sazba (doplní se z položky): prázdná nebo hodina = vykazují se hodiny; jiná jednotka
   (m², ks, úkon) = ve výkazu se zadává **množství** a částka = množství × sazba. Činnost s vyplněným zaměstnancem
   je jen pro něj, prázdné = pro všechny, kdo na kontraktu pracují.

## Kdo vidí ceny

Sazby a částky (na činnostech i na řádcích výkazů, v součtech, exportu i historii) vidí jen uživatel, který smí číst
**Kontrakty**. Zaměstnancům dejte v roli právo jen na **Pracovní výkazy**, **Řádky výkazů** (Upravovat) a **Činnosti**
(Číst) – ne na celý modul Zaměstnanci ani na Kontrakty. Činnost vybírají sami, kontrakt se doplní z ní.

## Fakturační období (výkaz)

**[Pracovní výkazy](/hr/timesheet)** → **Nový**: výkaz = fakturační období společné pro všechny zaměstnance a kontrakty
(např. *Prosinec 2026*). Stačí datum **Období od** – konec měsíce a název se doplní. Stav:

- **Otevřený** – zadávají se řádky,
- **Uzavřený** (tlačítko **Uzavřít**) – nové řádky už nepřijme; **Otevřít** ho vrátí,
- **Vyfakturovaný** – po **Vyfakturovat**.

## Zadávání

- Nejrychleji: **Zaměstnanci → [Zadat práci](/hr/timesheetLine?quick=1)** (nebo tlačítko **Zadat práci** v seznamu Řádky
  výkazů). Malý dialog: datum (dnes), popis, kontrakt (nabídka činností se podle něj zúží; vidí ho jen ten, kdo smí číst
  Kontrakty), činnost, hodiny – **Enter** skočí na další pole, na posledním uloží. Datum,
  kontrakt a činnost zůstanou pro další záznam, vpravo je přehled toho, co máte za den zadáno, se součtem hodin. Množství se ukáže
  jen u činnosti v jednotkách.
- V mřížce řádků výkazu, nebo v seznamu **[Řádky výkazů](/hr/timesheetLine)** → Nový: **datum** (dnes), **popis**, **činnost**
  a hodiny (nebo množství). Činnost se předvyplní naposledy použitou; klik do pole ukáže všechny činnosti, psaním hledáte.
- Řádek bez výkazu dostane **nejnovější otevřený výkaz** (ten, do jehož období datum patří, jinak nejnovější). Když žádný
  otevřený není, založí se výkaz za měsíc data.
- Kontrakt se doplní z činnosti, sazba, částka a měna z kontraktu, hodiny se zaokrouhlí podle kontraktu. Nefakturovatelná
  činnost se ocení svou sazbou, ale do faktury nejde. U činnosti v jednotkách vyplňte **Množství**; hodiny jsou nepovinné.

## Import z jiných systémů (Jira, cDesk, Excel)

1. **Integrace → [Mapování importu](/int/importMap)**: nové mapování s cílovým objektem `hr.timesheetLine` a pravidly:
   - **Sloupec** – název sloupce v souboru → pole (např. *Time Spent* → *Hodiny*, *Started* → *Datum*),
   - **Hodnota** – text ve sloupci → hodnota v Shanonu (např. projekt *SEY* → kontrakt *KON00001*),
   - **Pevná hodnota** – pole, které soubor nemá (např. zaměstnanec, činnost).
   - **Hodnota `*`** = jakákoli jiná hodnota (např. *REZ Administratívne činnosti* → činnost P00001, `*` → P00002),
   - **složený sloupec** `{Timesheet ID}-{Daily reporting - Date}-{Daily reporting - Reference text}` → *Id ve zdroji*,
     když soubor nemá jedinečné číslo řádku,
   - **Sloupce souboru** na mapování (např. `Číslo plnění; Účetní položka`): Import pak soubor pozná sám.
2. V seznamu Řádky výkazů → **Import** → soubor nebo **víc souborů najednou** (CSV, Excel .xlsx i starší .xls, např.
   Seyfor i IGS) → Zkontrolovat → Importovat. Mapování se vybere podle hlavičky každého souboru (nebo ho zvolte ručně);
   výsledek kontroly ukáže po souborech, které mapování se použilo a kolik řádků přibude.
3. Sloupec **Id ve zdroji** (např. id worklogu) zajistí, že opakovaný import řádky aktualizuje, a ne zdvojí.
4. Činnost se hledá v kontraktu řádku – dva kontrakty můžou mít činnosti se stejným kódem.
5. Řádky dostanou otevřený výkaz, který pokrývá celé období souboru; když žádný není, založí se výkaz od nejstaršího do
   nejnovějšího data souboru.

Mapování je obecné – jde použít pro import do kteréhokoli seznamu.

## Fakturace

- **Z výkazu:** [Pracovní výkazy](/hr/timesheet) → **Vyfakturovat** (i víc označených): za každý kontrakt výkazu vznikne koncept
  vydané faktury – řádek za činnost a sazbu se součtem hodin, jen fakturovatelné a dosud nevyfakturované řádky. Výkaz je pak
  **Vyfakturovaný**.
- **Z kontraktu:** [Kontrakty](/hr/contract) → **Vyfakturovat** → datum *Vyfakturovat práci do* – řádky kontraktu ze všech výkazů.

Řádky výkazu dostanou stav **Vyfakturováno** a odkaz na fakturu a už nejdou měnit. **Odeslat e-mailem** u faktury
přiloží vedle PDF i **výkaz práce v Excelu** – řádky, které se do faktury vyfakturovaly (datum, popis, činnost,
zaměstnanec, hodiny, množství, sazba, částka a součet). Smazáním konceptu faktury se vrátí
k fakturaci a vyfakturovaný výkaz se vrátí na **Uzavřený**.
