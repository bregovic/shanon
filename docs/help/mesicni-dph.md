---
title: Měsíční DPH krok za krokem
module: tax
objects: tax.return
order: 5
video: 07-dph-z-dokladu
summary: Od nahrání účtenek a faktur přes opravy vytěžených údajů až po přiznání, kontrolní hlášení a přílohy pro účetní.
---
## Postup za měsíc

1. **Přijaté doklady** – [Načíst doklady](/int/doc-import): nahrajte všechny soubory měsíce najednou (PDF, fotky, ISDOC).
   Jisté doklady se zalistují samy, ostatní čekají v [Dokladech ke zpracování](/int/document) ve stavu *Ke kontrole*.
2. **Doklady ke kontrole** – otevřete je po řadě. Originál je vedle formuláře (tlačítko **Originál**), výhrada říká, co chybí.
   Doplňte údaj, dejte **Zkontrolovat** a **Zalistovat**.
3. **Koncepty faktur** – v [Přijatých fakturách](/ap/invoice) zkontrolujte účet a kód DPH a **Zaúčtujte** (jde i hromadně).
4. **Vydané faktury** – když vznikly v jiném systému, nahrajte je na seznamu [Vydaných faktur](/ar/invoice) přes **Import** (ISDOC).
5. **Přílohy dokladů za období** – [sestava](/report/tax/attachments) ukáže, u kterého dokladu chybí soubor.
6. **Přiznání a kontrolní hlášení** – v [Podáních](/tax/return) založte obě za období, **Spočítejte** a projděte upozornění.
   Teprve potom podávejte. Podrobně v [DPH](/help/dph).

## Nejčastější opravy

| Co se stalo | Co s tím |
| --- | --- |
| Na účtence není číslo dokladu | Opište číslo účtenky nebo transakce z originálu, bez něj se doklad nezalistuje. |
| Chybí datum nebo je špatně | Rozhoduje datum zdanitelného plnění. Podle něj doklad spadne do měsíce. |
| Registr pod IČO / DIČ vede jinou firmu | Číslo se špatně přečetlo, opravte ho podle originálu. |
| **Možná duplicita** | Otevřete doklad z hlášky a porovnejte. Tentýž doklad **Zamítněte**; dva stejné nákupy v jeden den zalistujte ručně. |
| Víc řádků má jiný účet nebo nemá odpočet | Na faktuře označte řádky a dejte **Změnit vybrané**. Bez odpočtu = *Nárok na odpočet* 0. |
| Chyba na zaúčtované faktuře | **Další → Zrušit zaúčtování** (správce), oprava, znovu zaúčtovat. Jen dokud období není podané. |

Účet a nárok na odpočet si Shanon pamatuje: příští doklad téhož dodavatele je převezme z poslední zaúčtované faktury.

## Odpočet v jiném měsíci

Nárok na odpočet jde uplatnit i později – v [Daňových transakcích](/tax/trans) **Změnit datum vykázání**, nejpozději do konce
druhého kalendářního roku po roce DUZP. Daň na výstupu (vydané faktury) posunout nejde.

## Přílohy pro účetní v jednom PDF

[Přílohy dokladů za období](/report/tax/attachments): zvolte **Od – Do** a jestli chcete přijaté, vydané, nebo obojí.
**Přílohy v PDF** stáhne jeden soubor – vpředu seznam dokladů s číslem strany, za ním všechny přílohy v pořadí seznamu.
Na prvním listu každé přílohy je dole číslo dokladu ze Shanonu.

- období se bere podle DUZP; výchozí je minulý měsíc;
- **Jen s DPH** vynechá doklady bez daně (mzdy, nákupy od neplátců) i nezaúčtované koncepty; částky jsou v měně dokladu;
- patří sem i účtenky zaúčtované v deníku, pokud mají DPH;
- u vydaných faktur se přidá jejich vytištěné PDF;
- soubor, který do PDF vložit nejde (ISDOC, zaheslované PDF), je u dokladu v seznamu uvedený;
- přílohy označené jako *interní* se vynechají; do jednoho souboru se vejde 150 MB, u větších zvolte kratší období.
