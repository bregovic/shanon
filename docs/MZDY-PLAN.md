# Mzdy — plán modulu

Stav k 15. 12. 2026. Rozhodnuto: stavíme **plnou mzdovou agendu včetně hlášení na úřady (JMHZ)**.

## Proč samostatný modul `pay`

Mzdy nejdou do `hr`. Důvody:

- **Jiný okruh lidí.** Docházku vidí každý vedoucí, mzdy dva lidé ve firmě. Oddělený modul znamená oddělená práva, ne výjimky uvnitř jednoho modulu.
- **Jiný životní cyklus.** `hr` se mění, když se mění firma; `pay` se mění, když se mění zákon. Každý leden.
- **Jiná citlivost.** Mzdy obsahují rodná čísla, čísla účtů, exekuce a přes nemocenskou i údaje o zdraví. To je jiná kategorie než „kdo byl kdy v práci".

`hr` zůstává zdrojem vstupů (vztahy, podmínky, docházka, nepřítomnosti) a `pay` si je čte. Opačně ne.

## Šifrování: nic nového se stavět nemusí

Shanon už šifrování citlivých polí má — `FieldDef.secret`: AES-256-GCM, klíč `SHANON_SECRET_KEY` z prostředí, ven jen maska, čte se jen logikou modulu přes `revealSecret()`. Pro mzdy stačí správně označit pole, žádný vlastní mechanismus.

Plošné šifrování celého modulu pod heslem **nedoporučuji**: zašifrovaný sloupec nejde v SQL sčítat, filtrovat ani řadit. Mzdový modul přitom pořád něco sčítá — úhrny za firmu, podklady pro JMHZ, zaúčtování do deníku. Se šifrovanými částkami by se to dělalo v paměti aplikace a to je přesně to, co manifest zakazuje („součty agregací v DB, ne sčítáním v JS").

Dělba práce tedy vychází takhle:

| Vrstva | Co chrání | Proti čemu |
|---|---|---|
| Role a RLS (už je) | všechno v modulu | zvědavý uživatel aplikace |
| `FieldDef.secret` (už je) | rodné číslo, číslo účtu, údaje o exekuci, zdravotní stav | **únik dumpu databáze** — záloha, snapshot, ukradené přístupy k DB |
| `sys_audit` (už je) | kdo co změnil | dohledatelnost |

**Nešifruje se:** částky (hrubá, vyměřovací základy, pojistné, čistá). Modul je musí sčítat a report nad nimi je jeho smysl. Chrání je role a RLS.

**Šifruje se:** identifikátory, které se nikdy nesčítají, jen zobrazují a jednou měsíčně odesílají.

Dvě věci k rozhodnutí později, obě jsou rozšíření jádra, ne kód v modulu (manifest: nová vlastnost patří do `FieldDef`, ne do jednoho objektu):

- **Audit čtení**, ne jen zápisu. U mzdové agendy je „kdo se na to díval" stejně důležité jako „kdo to změnil". Dnes `sys_audit` loguje změny.
- **Trezor** — druhý klíč odvozený z hesla mzdové účetní, nad týmiž poli. Chránil by i proti úniku dumpu *a* serverových proměnných zároveň. Má ale důsledek, který je potřeba znát předem: **JMHZ potřebuje rodná čísla**, takže by hlášení nešlo vygenerovat bez člověka, který trezor odemkne. Mně to nevadí — odeslat ho stejně musí člověk — ale nesmí to být překvapení v dubnu.

Pozor na provozní past `secret`: **bez `SHANON_SECRET_KEY` produkce tajné údaje neuloží a ztráta klíče znamená zadat je znovu.** U rodných čísel celé firmy to není drobnost; klíč musí být v záloze dřív, než se zadá první zaměstnanec.

## Napojení na Zaměstnance: `pay` nic needuplikuje

Zaměstnanec se zakládá dál jen jednou, v `hr`. Modul `pay` si ho **přiváže** a vede u něj výhradně to, co je potřeba ke mzdě. Žádné druhé jméno, druhá pozice, druhý nástup.

To není jen pořádek. Kdyby rodné číslo sedělo na `hr.employee`, viděl by ho každý, kdo smí číst Zaměstnance — tedy vedoucí kvůli docházce. V `pay` zůstane za právy mzdového modulu. Oddělení modulů je tady zároveň bezpečnostní opatření.

Odkud se co bere:

| Údaj | Odkud |
|---|---|
| jméno, osobní číslo, pozice, nástup, konec | `hr.employee`, `hr.employment` — čte se |
| adresa, kontakty | `gab.subject` přes `hr.employee.subjectId` — čte se |
| úvazek, rozvrh, dovolená | `hr.employmentTerms` — čte se |
| odpracované hodiny, nepřítomnosti | `hr.attendance` po uzávěrce měsíce — čte se |
| **všechno ostatní** | vlastní objekty `pay` |

### Co dnes chybí

- `HrEmployee` nemá rodné číslo, datum a místo narození, státní občanství, zdravotní pojišťovnu, bankovní účet, ZTP/invaliditu — a **mít je nebude**, patří do `pay`.
- `HrEmployment` nemá **mzdu**. `HrEmploymentTerms.payRate` / `rateUnit` je sazba za den nebo hodinu pro druh vztahu *Spolupráce*, ne měsíční mzda, příplatky ani osobní ohodnocení.
- Chybí úplně: prohlášení poplatníka a slevy, vyživované děti, exekuce a srážky, náhrada mzdy prvních 14 dní nemoci.

Docházka naopak dává hodiny a nepřítomnosti, což je nejpracnější vstup. Ta část „připravená" v nápovědě platí.

### Navržené objekty modulu `pay`

| Objekt | Druh dat | Obsah |
|---|---|---|
| `pay.employee` | kmenová | 1:1 na `hr.employee`. Rodné číslo `secret`, datum a místo narození, občanství, daňová rezidence (JMHZ ji vyžaduje u všech), zdravotní pojišťovna, bankovní účet `secret`, ZTP/invalidita, poživatel důchodu (sleva pracujících důchodců) |
| `pay.wageTerms` | kmenová | Mzdové složky k `hr.employment`, **verzované platností** stejně jako `hr.employmentTerms`: měsíční mzda nebo hodinová sazba, osobní ohodnocení, příplatky |
| `pay.declaration` | kmenová | Prohlášení poplatníka po letech a uplatňované slevy |
| `pay.child` | kmenová | Vyživované děti — pořadí, ZTP/P, období uplatnění |
| `pay.garnishment` | kmenová | Exekuce a srážky, pořadí a přednostnost; podrobnosti `secret` |
| `pay.yearParams` | nastavení | Sazby a hranice roku (tabulka níže). Číselník, **ne konstanty v kódu** — každý leden se mění |
| `pay.payroll` + `pay.payrollLine` | transakce | Výpočet za měsíc: hlavička za firmu a měsíc, řádek za zaměstnance |
| `pay.submission` | transakce | Podání JMHZ — typ (řádné / opravné / storno), stav, protokol |

Mzda se počítá z `pay.wageTerms` a docházky; `pay.payrollLine` je výsledek, ne vstup.

## Parametry pro rok 2026

Ověřeno z více zdrojů:

| Co | Hodnota |
|---|---|
| Sociální pojištění zaměstnanec / zaměstnavatel | 7,1 % / 24,8 % |
| Zdravotní pojištění zaměstnanec / zaměstnavatel | 4,5 % / 9 % |
| Minimální zdravotní pojistné za měsíc | 3 024 Kč |
| Maximální vyměřovací základ SP (rok) | 2 350 416 Kč |
| Průměrná mzda | 48 967 Kč |
| Sazby daně | 15 % a 23 % |
| Hranice pro 23 % (měsíčně) | 146 901 Kč = 3× průměrná mzda |
| Sleva na poplatníka | 2 570 Kč / měsíc, 30 840 Kč / rok |
| Daňové zvýhodnění 1. / 2. / 3. dítě (rok) | 15 204 / 22 320 / 27 840 Kč (ZTP/P dvojnásobek) |
| Měsíční bonus — minimální příjem | 11 200 Kč (polovina minimální mzdy) |
| Roční bonus — minimální příjem | 134 400 Kč (šestinásobek) |
| Minimální mzda | 22 400 Kč / měsíc, 134,40 Kč / hodinu |
| Redukční hranice DVZ (denní) | 1 633 / 2 449 / 4 897 Kč |
| Redukční hranice pro náhradu mzdy (hodinové) | 285,78 / 428,58 / 856,98 Kč, započtení 90 / 60 / 30 % |
| Nezabavitelná částka na dlužníka | 14 102 Kč, na vyživovanou osobu 3 525 Kč |
| Hranice plné srážky | 31 521 Kč |

**Nedořešeno, nehádat:**

- Maximální roční daňový bonus — zdroje uvádějí 80 028 Kč i 85 644 Kč, některé tvrdí, že strop není. Ověřit v § 35c zákona o daních z příjmů.
- Rozhodný příjem pro účast na nemocenském pojištění u DPP a DPČ pro rok 2026.
- Zda je již schválena minimální mzda 2027 (uváděno 24 900 Kč).

## JMHZ

Zákon č. 323/2025 Sb. Nahrazuje zhruba 25 formulářů posílaných ČSSZ, MPSV, MF, Finanční správě a ČSÚ.

**Termín:** do 20. dne následujícího měsíce.

**Procesy a kódy:** registrace zaměstnavatele (`REGZEL`, doplnění `REGZEL_DOPL` — končí 31. 12. 2026, od 1. 1. 2027 ho nahrazuje `ZREZAM`), registrace zaměstnance (`PREZEC` předregistrace, `REGZEC` registrace), měsíční hlášení (`JMH`). Od 1. 7. 2026 je povinnost přihlásit české zaměstnance **před nástupem**.

**Typy podání:** řádné, opravné, storno. Stavy: Přijato, Částečně přijato, Zamítnuto.

**Kanály:** datová schránka (XML), nahrání XML na ePortál ČSSZ, ruční vyplnění na ePortálu, rozhraní APEP/VREP ze mzdového software. Papírově nelze. Pro Shanon dává smysl **datová schránka** — ISDS už v rodině projektů umíme.

**Rozsah hlášení** — z oficiálních pokynů (verze 1.4.14) je 231 atributů, z toho 177 má určený XML tag. Rozložení ukazuje, jak hluboko to jde:

| Oblast | Atributů |
|---|---|
| Roční úhrn jednotlivých položek | 30 |
| Pojistné | 19 |
| Trvání pojištění v daném měsíci | 17 |
| Výpočet zálohy na daň | 16 |
| Údaje ke mzdě | 15 |
| Průběh zaměstnání, neodpracované hodiny | 11 + 8 |
| Příjem zaměstnance za měsíc | 10 |
| Záloha na daň — vyživované dítě | 10 |
| ELDP — odečítané dny | 9 |
| Činnost, místo výkonu, fond pracovní doby | 8 + 5 + 3 |
| Roční zúčtování, srážky ze mzdy, slevy pracujících důchodců | 6 + 4 + 4 |

Seznam atributů je v `docs/jmhz/atributy-1.4.14.json` (ID, název, XML tag, povinnost, perioda, kapitola) — vytažený z oficiálního PDF *MH – Pokyny k vyplnění měsíčního hlášení*.

Z toho plyne důležitá věc pro rozsah: **JMHZ si vynucuje i roční zúčtování daně, slevy na manželku, vyživované děti a srážky ze mzdy.** Není možné udělat „jen výpočet mzdy" a hlášení dodělat později jako nádstavbu — datový model musí tyhle oblasti obsahovat od začátku, i kdyby se počítaly až v pozdější etapě.

**Ještě dohledat:** XSD schéma a jeho verze (na stránkách MPSV nebylo), ID datové schránky adresáta, Datový slovník 1.4.1.6 a Definici externí datové věty 1.4.0.7 (obojí xlsx na developers.mpsv.cz), Katalog kontrol s chybovými kódy.

## Etapy

1. **Kmenová data a bezpečnost.** Modul `pay`, rozšíření zaměstnance o osobní údaje, šifrování vybraných sloupců, role a audit. Mzdové složky na vztahu.
2. **Prohlášení, děti, slevy, exekuce.** Datově i do UI; výpočet zatím ne.
3. **Výpočet mzdy.** Hrubá ze složek a docházky, náhrady (dovolená, svátek, nemoc 14 dní), odvody, záloha na daň, slevy, bonus, čistá mzda. Parametry roku jako číselník, ne konstanty v kódu.
4. **Výstupy.** Výplatní páska, zaúčtování do deníku, platební příkaz, QR platba.
5. **JMHZ.** Registrace, měsíční hlášení, opravy a storno, odeslání datovou schránkou, zpracování protokolu.
6. **Roční.** Roční zúčtování daně, ELDP.

Etapa 1 odemyká 2 i 3; etapa 5 potřebuje mít hotové 1 až 3.
