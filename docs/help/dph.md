---
title: Přiznání k DPH a kontrolní hlášení
module: tax
objects: tax.return, tax.trans, tax.taxCode, tax.taxCodePart, tax.parameters, tax.taxGroup, tax.itemTaxGroup
order: 10
video: 05-dph-priznani
summary: Výpočet z daňových transakcí, kontrola, XML pro EPO a podání.
---
## Odkud se berou údaje

Každé zaúčtování dokladu s DPH (faktury, zálohy, pokladní doklady, směny pokladny) zapíše **daňové transakce**. Kam patří (řádek přiznání, oddíl KH), určuje daňový kód. Přehled je v [Daňových transakcích](/tax/trans) – podle DUZP.

## Skupina DPH × položka DPH → daňový kód

Daňový kód se na dokladech určuje jako v AX: ze dvou údajů.

- **Skupina DPH** ([Skupiny DPH](/tax/taxGroup)) říká *kde a komu*: Tuzemsko, Přenesená daňová povinnost, EU, EU bez DIČ, Třetí země, Dodavatel neplátce. Nastavuje se u skupiny odběratelů / dodavatelů nebo přímo u partnera a faktura ji převezme.
- **Položka DPH** ([Položky DPH](/tax/itemTaxGroup)) říká *co*: Zboží 21 %, Zboží 12 %, Služby 21 %, Služby 12 %, Osvobozeno, Mimo předmět. Nastavuje se u **skupiny položek** (u položky jen výjimka, např. kniha 12 % ve skupině 21 %), pro řádky bez položky u účtu hlavní knihy.
- Daňový kód se do položek ani skupin položek nezadává: na faktuře ho dá kombinace skupina DPH partnera × položka DPH, v **pokladně a e-shopu** Tuzemsko × položka DPH (stejně se počítá cena s DPH na kartě položky).
- V detailu skupiny DPH je tabulka **položka → kód při prodeji / kód při nákupu**.

Kód jde vždy zadat i ručně – ručně zadaný kód se při změně skupin nepřepíše. V účetním deníku stačí zadat rovnou **Daňový kód** (sloupec v mřížce), skupina a položka DPH jsou v záložce **DPH**.

### Výchozí kódy pro české firmy

| Kód | Plnění | Řádek přiznání | KH |
|---|---|---|---|
| V21 / V12 | tuzemsko na výstupu | 1 / 2 | A.4, A.5 |
| P21 / P12 | tuzemsko na vstupu | 40 / 41 | B.2, B.3 |
| VPDP | přenesená povinnost – dodavatel | 25 | A.1 |
| PPDP21 / PPDP12 | přenesená povinnost – odběratel | 10 / 11 + nárok 43 / 44 | B.1 |
| PEUZ21 / PEUZ12 | pořízení zboží z EU | 3 / 4 + nárok 43 / 44 | A.2 |
| PEUS21 / PEUS12 | přijetí služby z EU | 5 / 6 + nárok 43 / 44 | A.2 |
| PZAH21 / PZAH12 | služba ze třetí země | 12 / 13 + nárok 43 / 44 | A.2 |
| PDOV21 / PDOV12 | dovoz (daň vyměřil celní úřad) | 42 | – |
| V0EU / V0SEU / V0EX | dodání zboží do EU / služba do EU / vývoz | 20 / 21 / 22 | – |
| V0OST | ostatní plnění s nárokem mimo tuzemsko | 26 | – |
| VOSV | osvobozeno bez nároku | 50 | – |
| VMIMO / P0 | mimo předmět, nákup od neplátce | – | – |

**Samovyměření** (přenesená povinnost, EU, služby ze zahraničí): faktura je bez daně, daň se při zaúčtování přizná na výstupu (MD i D 343) a zároveň uplatní nárok – vzniknou dvě daňové transakce. Kód předmětu plnění pro A.1 / B.1 je u daňového kódu (výchozí 4 = stavební a montážní práce); jiný jde zadat na řádku faktury (pole *Kód předmětu plnění (KH)*).

### Deník a DPH

- **Částky včetně DPH** (na názvu deníku): z částky řádku se daň vypočte (1 210 → základ 1 000 + DPH 210).
- Bez té volby se DPH přičte: řádek s protiúčtem ho zahrne do protiúčtu, řádek bez protiúčtu zvýší částku dokladu (dorovnávací řádek s ní počítá).
- **Číslo daňového dokladu** v záložce DPH jde do kontrolního hlášení; prázdné = číslo dokladu.
- Před zaúčtováním ukáže **Zobrazit ▾ → Náhled dokladu** i řádek daně a oddíl DPH.

## Dělený kód DPH

Když se jedna cena dělí daňově na části (např. členství: část služba se sazbou 21 %, zbytek mimo předmět daně), není potřeba
dvou položek. Na kódu DPH vyplňte **Části (dělený kód)**: kód části a podíl z ceny v procentech (až 6 desetinných míst).
Podíly dávají dohromady 100 %, poslední část dostane zbytek po zaokrouhlení, takže součet vždy sedí na cenu řádku.

- Doklad má dál jeden řádek; základ a daň řádku jsou součtem částí.
- Zaúčtování, daňové transakce (přiznání, KH), rekapitulace DPH na faktuře a ISDOC počítají každou část jejím kódem.
- Sazba děleného kódu se dopočítá jako vážený průměr a slouží jen pro přehled cen.
- **Účet části** (nepovinný) pošle tu část ceny na jiný účet výnosu / nákladu než účet řádku — např. část mimo předmět
  daně, která se jen přeúčtuje dál (325). Prázdné = účet řádku.
- Dělený kód se zakládá jen ve firmě, která ho potřebuje (není ve výchozí sadě); položka na něj vede přes vlastní položkovou
  skupinu DPH a řádek kombinace skupin.

## Jazyk dokladů

Jazyk tisku a e-mailu dokladu se hledá v tomto pořadí: **Jazyk dokladů** na dokladu (faktura, objednávka, záloha, smlouva;
ze smlouvy se předá objednávce a faktuře) → odběratel / dodavatel → subjekt adresáře → země první adresy (jinak země subjektu)
v číselníku **Státy** (Správa systému; výchozí jazyk dokladů podle země, CZ a SK čeština, ostatní angličtina).
Šablona tisku má pole **Jazyk**: použije se šablona v nalezeném jazyce, jinak šablona bez jazyka.

## Postup

1. V [Přiznání k DPH](/tax/return) → **Nový**: druh *Přiznání* (DP3) nebo *Kontrolní hlášení*, rok a měsíc (čtvrtletí).
2. **Vypočítat** – sečte transakce období. Zkontrolujte řádky a **upozornění** (např. doklady bez DIČ odběratele nad limit).
3. **Stáhnout XML** – soubor pro EPO Finanční správy. Ověřte ho na portálu (kontrola formuláře) a podejte.

> Systém nic nepodává sám – XML vždy nahráváte a podáváte vy.

## Na co si dát pozor

- Po výpočtu ještě můžete opravit doklady a **Vypočítat** znovu.
- Zálohy: daň z přijaté platby se přizná v období platby, na konečné faktuře se odečte (záporné transakce).
- Údaje o plátci (FÚ, kontakt) jsou v [Parametrech DPH](/tax/parameters).

## Platba DPH

1. Finanční úřad založte jako **dodavatele** s bankovním účtem pro DPH (předčíslí 705, kód banky 0710) a vyplňte ho v **Daňových parametrech** (pole Finanční úřad (dodavatel)).
2. V **Přiznání a podání** založte záznam druhu **Platba DPH** za období a dejte **Spočítat**.
3. **Zaúčtovat závazek** zúčtuje účty DPH proti dodavateli Finanční úřad a založí otevřenou položku jeho salda: částka v celých Kč jako v přiznání, VS = DIČ (číslice), splatnost 25. den po skončení období. Nadměrný odpočet vznikne jako pohledávka.
4. **Tisk ▾** ukáže částku, účet finančního úřadu, VS, splatnost a **QR platbu**.

Závazek je uhrazený, jakmile platbu z bankovního výpisu spáruje banka (VS = DIČ) na tuto položku salda — stejně jako úhradu faktury.

## Daň z příjmů

Druh **Daň z příjmů** je připravený; výpočet a podání doplníme.

## Podání datovou schránkou

Přiznání i kontrolní hlášení jde podat přímo z Shanonu: XML (stejné jako **Stáhnout XML** pro EPO) odejde datovou zprávou
do schránky finančního úřadu — nic se nepodepisuje, podáním je samotná datová zpráva.

1. **Integrace → Napojení → Nový**: druh *Datová schránka*, ovladač *Datová schránka (ostrá)* nebo *veřejný test (czebox)*,
   přihlašovací jméno a heslo schránky firmy (heslo se ukládá šifrovaně). **Test spojení** ověří přihlášení (nic neodešle).
2. **Daňové parametry → Datová schránka finančního úřadu**: ID schránky příslušného finančního úřadu (7 znaků).
2b. **Daňové parametry → Datová schránka**: ID schránky **firmy** — Shanon podle něj ověří, že podání odchází z její schránky.
3. **Zkontrolovat odeslání** (nic neodešle): přihlásí se do schránky a ukáže, **odkud** (schránka firmy, napojení, ostrá / testovací)
   **kam** (schránka finančního úřadu) a jaký soubor by odešel. Zastaví se, když adresát chybí, je to schránka firmy samotné,
   nebo se napojení přihlásí do jiné schránky, než je schránka firmy v parametrech.
4. Na spočítaném podání **Odeslat datovou schránkou** a pro potvrzení opište období. Před odesláním proběhnou stejné kontroly.
   Po přijetí je podání *Podané* s číslem datové zprávy, záznam je i v protokolu napojení.

**Kód ekonomické činnosti** (CZ-NACE) jde do přiznání k DPH z Daňových parametrů; prázdné = převažující činnost z Organizace
(doplní **Doplnit z ARES**).

Odeslání je nevratné a nikdy neproběhne samo. Na testovacím serveru jde jen veřejný test (czebox), ostré podání jen z produkce.

## Přílohy dokladů za období

Sestava [Přílohy dokladů za období](/report/tax/attachments) stáhne všechny přílohy měsíce v jednom PDF – viz
[Měsíční DPH krok za krokem](/help/mesicni-dph).

## Nárok na odpočet v jiném období

Přijatou fakturu jde vykázat v pozdějším období (nárok uplatněný později): v **Daňových transakcích** vyberte transakce
a **Změnit datum vykázání**. DUZP zůstává (v KH se vykáže původní DUZP), přiznání, kontrolní hlášení i platba DPH je zařadí
podle data vykázání.

- jen **přijatá plnění** s kódem DPH, který má zapnuté **Nárok lze uplatnit později** (výchozí: přijatá plnění bez samovyměření);
- datum vykázání nejdřív DUZP, nejpozději do konce druhého kalendářního roku po roce DUZP
  (doklad z listopadu 2026 do 31. 12. 2028; u DUZP do konce roku 2024 platí ještě tři roky);
- původní ani nové období nesmí mít podané přiznání nebo KH;
- datum vykázání shodné s DUZP = zpět na vykázání podle DUZP.

## Oprava daňové transakce

V **Daňových transakcích** jde u transakce opravit **DUZP**, **DIČ partnera** a **číslo dokladu** (ostatní údaje vznikají zaúčtováním dokladu). Transakci, která patří do podaného přiznání nebo kontrolního hlášení (původní i nové DUZP), opravit nejde — tu opravte dodatečným podáním.
