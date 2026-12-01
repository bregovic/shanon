---
title: Pracovní výkazy a kontrakty
module: hr
objects: hr.timesheet, hr.timesheetLine, hr.contract, hr.activity, int.importMap, int.importMapLine
order: 20
summary: Kontrakty se sazbami, denní zadávání hodin, import z jiných systémů a fakturace za období.
---
## Jednou na začátku

1. **Zaměstnanci → [Zaměstnanci](/hr/employee)**: na kartě zaměstnance vyplňte pole **Uživatel**. Nový výkaz pak předvyplní
   vaši kartu (jde přepsat na jiného zaměstnance).
2. **[Kontrakty](/hr/contract)**: kontrakt = práce pro odběratele – název, **odběratel**, **měna** (prázdné = účetní měna; cizí
   měna se při zaúčtování faktury přepočte kurzem ČNB), **zaokrouhlení hodin** (výchozí 0,25 = čtvrthodiny, nahoru) a platnost.
3. V řádcích kontraktu **Činnosti a sazby** vyberte **vaši položku** (např. Mytí podlah, Mytí oken, Účtování závazků) –
   kód, název a **sazba** se doplní z položky (prodejní cena bez DPH); jinou dohodnutou cenu pro zákazníka přepište. Dál
   **fakturovatelná** ano / ne. Faktura z položky vezme DPH a účet tržeb. Pro jednoho odběratele může být víc činností s různými
   sazbami. **Jednotka** = za co je sazba (doplní se z položky): prázdná nebo hodina = vykazují se hodiny; jiná jednotka
   (m², ks, úkon) = ve výkazu se zadává **množství** a částka = množství × sazba. Činnost s vyplněným zaměstnancem je jen pro něj, prázdné = pro všechny, kdo na kontraktu pracují.

## Zadávání

- **[Pracovní výkazy](/hr/timesheet)** → **Nový**: výkaz = zaměstnanec × měsíc. V mřížce řádků zadáváte den, kontrakt,
  činnost, hodiny a popis (např. 3 h Účtování závazků). Datum, kontrakt a činnost se přenáší z předchozího řádku, Enter = další řádek.
- U činnosti v jednotkách (např. mytí podlah za m²) vyplňte **Množství** (120 m²); hodiny jsou nepovinné, jen pro přehled času.
- Sazba, částka a měna se doplní z kontraktu, hodiny se zaokrouhlí podle kontraktu. Nefakturovatelná činnost se ocení svou
  sazbou, ale do faktury nejde.
- **[Řádky výkazů](/hr/timesheetLine)** = všechny řádky v jednom seznamu (filtr podle zaměstnance, kontraktu, stavu). Řádek zadaný
  nebo naimportovaný bez výkazu si výkaz zaměstnance za měsíc najde nebo založí.

## Import z jiných systémů (Jira, cDesk, Excel)

1. **Integrace → [Mapování importu](/int/importMap)**: nové mapování s cílovým objektem `hr.timesheetLine` a pravidly:
   - **Sloupec** – název sloupce v souboru → pole (např. *Time Spent* → *Hodiny*, *Started* → *Datum*),
   - **Hodnota** – text ve sloupci → hodnota v Shanonu (např. projekt *SEY* → kontrakt *KON00001*),
   - **Pevná hodnota** – pole, které soubor nemá (např. zaměstnanec, činnost).
2. V seznamu Řádky výkazů → **Import** → vyberte **mapování** a soubor (CSV, Excel) → Zkontrolovat → Importovat.
3. Sloupec **Id ve zdroji** (např. id worklogu) zajistí, že opakovaný import řádky aktualizuje, a ne zdvojí.

Mapování je obecné – jde použít pro import do kteréhokoli seznamu.

## Fakturace

**[Kontrakty](/hr/contract)** → označte kontrakty → **Vyfakturovat** → datum *Vyfakturovat práci do*. Za každý kontrakt vznikne
koncept vydané faktury: řádek za činnost a sazbu se součtem hodin, jen fakturovatelné a dosud nevyfakturované řádky. Řádky
výkazu dostanou stav **Vyfakturováno** a odkaz na fakturu a už nejdou měnit. Smazáním konceptu faktury se vrátí k fakturaci.
