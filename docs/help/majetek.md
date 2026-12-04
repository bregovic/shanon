---
title: Majetek – karty, pořízení z faktury, odpisy
module: fa
objects: fa.asset, fa.assetVendor, fa.workReport, fa.book, fa.trans, fa.depreciationRun, fa.assetType, fa.taxGroup, fa.bookDef, fa.parameters
order: 40
summary: Firemní i osobní majetek ve stromu, pořízení z přijaté faktury, zařazení, účetní a daňové odpisy, vyřazení.
---
## Tři režimy karty

Každá karta má **Režim** – ten určuje, co se s majetkem děje:

| Režim | Knihy | Účtuje se? | Typicky |
|---|---|---|---|
| **Firemní** | účetní + daňová | ano (042, 02x, 08x, 551) | stroje, auta, budovy firmy |
| **Osobní – daňově** | jen daňová | ne | pronájem nemovitosti (§ 9), auto v podnikání fyzické osoby |
| **Osobní** | žádná | ne | chata, byt, auto rodiny – jen evidence nákladů a dokladů |

Firemní karta potřebuje **Typ majetku** (Majetek → Nastavení → Typy majetku): typ doplní druh, účty, odpisovou skupinu a dobu účetních odpisů.

## Strom

Pole **Nadřízená karta** skládá majetek do stromu – např. *Areál* (druh Seskupení) → *Hala* → *Vzduchotechnika*. Seskupení nemá vlastní cenu, sčítá podřízené karty. Fakturu ke seskupení přiřadit nejde – vyberte konkrétní kartu.

## Pořízení z přijaté faktury

Na řádku přijaté faktury vyberte v oddílu **Majetek** kartu a případně **účel**:

- **Pořízení** (výchozí u karty v pořizování) – firemní karta: účet řádku se sám změní na účet pořízení (042), po zaúčtování přibude na kartě pohyb Pořízení.
- **Technické zhodnocení** (výchozí u karty v užívání) – firemní karta: rovnou na účet majetku (02x), daňově se pak odpisuje zvýšenou sazbou.
- **Náklad** (oprava, údržba) – účet se nemění, na kartě se jen sečte do **Náklady celkem**.

Drobný majetek (typ DROBNY) jde rovnou do nákladů. U osobního majetku se účet řádku nemění; na kartu se zapíše cena včetně DPH.
Řádek nad **hranicí dlouhodobého majetku** (Parametry, výchozí 80 000 Kč) bez karty vyvolá upozornění.

## Zařazení do užívání

Akce **Zařadit do užívání** s datem: firemní karta zaúčtuje pořizovací cenu z 042 na účet majetku (02x). Pak se začne odpisovat.

Převzetí majetku z jiného systému: na kartě v záložce **Knihy** vyplňte **Počáteční vstupní cenu**, **Počáteční oprávky**, u daňové knihy **Odepsáno let** a u účetní **Odpisy od** (původní zařazení). Pak kartu zařaďte – nic se neúčtuje, hodnota už je na 02x.

## Odpisy

Majetek → **Odpisy** → nový běh: vyberte knihu a období.

- **Účetní kniha** – měsíčně lineárně podle doby odpisů (měsíce); období se zarovná na konec měsíce. Odpisuje se od měsíce po zařazení (lze změnit v Parametrech).
- **Daňová kniha** – ročně k 31. 12. podle odpisové skupiny, rovnoměrně nebo zrychleně (§ 31 a 32 ZDP), zaokrouhleno na koruny nahoru. **Přerušit odpisy v roce** na knize karty odpis daného roku vynechá.

**Spočítat** připraví náhled (řádky po kartách a upozornění, např. karty bez doby odpisů nebo dlouho v pořizování), **Zaúčtovat** zapíše odpisy na karty a u účetní knihy zaúčtuje 551 / 08x. **Stornovat** jde jen poslední běh knihy – odpisy z karet zmizí a zaúčtování se vyrovná opačným dokladem.

Sazby odpisových skupin (Nastavení → Odpisové skupiny) jsou podle stavu 2026 – při změně zákona je upravte tam.

## Vyřazení

Nejdřív zaúčtujte odpisy do měsíce vyřazení. Na kartě zvolte **Způsob vyřazení** a akci **Vyřadit**: zaúčtuje se odúčtování ceny (02x), oprávek (08x) a zůstatkové ceny – prodej na účet zůstatkové ceny (541), likvidace na účet odpisů (551), manko na 549. V daňové knize se v roce vyřazení uplatní polovina ročního odpisu. Tržbu za prodej vystavte vydanou fakturou (641).

## Dodavatelé v Portálu – doklady a výkazy práce

Na kartě v záložce **Dodavatelé (Portál)** přidejte dodavatele, kteří se o majetek starají (servis, stavba, údržba). Jejich kontakt v Portálu musí mít vyplněného dodavatele (Integrace → Kontakty portálu).

- **Doklady** – při nahrání faktury nebo jiného dokladu dodavatel vybere kartu majetku. Doklad ke zpracování ji nese (pole Majetek) a řádky přijaté faktury, které z něj vzniknou, ji převezmou – účet řádku se nastaví podle karty jako u ručního zadání.
- **Výkaz práce** – nová agenda v Portálu: karta, datum, co bylo uděláno, hodiny, materiál, orientační cena a fotky nebo protokoly (revize, předávací protokol). Výkaz vznikne ve stavu **Ke schválení** a odpovědná osoba karty (případně nadřízené karty, jinak odpovědný za doklady v Parametrech integrace) dostane úkol ke schválení. **Schválit** / **Zamítnout** úkol uzavře; důvod zamítnutí napište do pole Důvod.

Výkaz nic neúčtuje – cenu účtuje až přijatá faktura. Výkazy karty najdete na kartě v záložce **Výkazy práce** a v Majetek → Výkazy práce.

## Sestavy

- **Majetek ke dni** – karty podle stromu s cenou, oprávkami a zůstatkovou cenou ve vybrané knize.
- **Účetní a daňové odpisy** – odpisy v roce a rozdíl účetní a daňové zůstatkové ceny (podklad pro přiznání a odloženou daň).
