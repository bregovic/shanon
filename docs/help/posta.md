---
title: Odesílání dokladů e-mailem
module: int
objects: int.mail, int.connection, org.entity, gab.contactPurpose, sys.mailLog, int.docFeedback
order: 20
summary: Pošta dokladů (Systémová pošta Shanonu nebo vlastní SMTP), šablona e-mailu v Organizaci, odeslání faktury, zálohy a účtenky s PDF, příznak odeslání, testovací prostředí.
---
## Pošta dokladů

Každá firma má ve výchozím nastavení napojení **POSTA – Systémová pošta Shanonu** ([Napojení](/int/connection)):
e-maily odcházejí z adresy Shanonu, **jako odesílatel se ukáže název firmy** a **odpovědi chodí na e-mail z
[Organizace](/org/entity)**. Nic se nenastavuje a funguje vždy.

Chcete posílat z vlastní schránky? [Napojení](/int/connection) → **Nový**: druh **Pošta (e-mail)**, ovladač **SMTP server**
(má pak přednost před Systémovou poštou):

| Pole | Příklad |
|---|---|
| Server SMTP | `smtp.seznam.cz`, `smtp.gmail.com`, `smtp.office365.com` |
| Zabezpečení / Port | STARTTLS 587, nebo SSL/TLS 465 |
| Uživatel, Heslo | přihlášení ke schránce (u Gmailu heslo aplikace) |
| Odesílatel | e-mail a jméno, které uvidí odběratel |

> Na serveru Shanonu (Railway) je odchozí SMTP blokované — vlastní SMTP funguje jen na vlastním hostingu. Na Railway
> používejte Systémovou poštu.

## Šablona e-mailu

V [Organizaci](/org/entity) ve skupině **Šablona e-mailu dokladů** je předmět a text pro **fakturu**, **zálohovou fakturu**
a **účtenku** a **podpis**. Výchozí nastavení je předvyplní obecnými texty, upravte je podle sebe. Proměnné:
`{num}` číslo dokladu, `{amount}` částka, `{currency}` měna, `{due}` splatnost, `{company}` název firmy, `{customer}`
odběratel. E-mail má hlavičku s názvem firmy a dole kontakty organizace (adresa, telefon, e-mail, web). Podpis u napojení
pošty (pole *Podpis*) má přednost před podpisem organizace.

## Odeslání dokladu

1. Na vydané faktuře, záloze nebo **účtence** (i v seznamu účtenek) → **Tisk ▾ → Odeslat e-mailem**. V pokladně rovnou
   po prodeji (zadáte adresu a Odeslat).
2. Otevře se **koncept**: příjemci = všechny e-maily typu z pole *Kontakty pro doklady* na odběrateli (např. Fakturace – jeden i víc e-mailů),
   bez něj e-maily s účelem pro doklady (viz níže), jinak e-mail v adresáři; předmět a text
   ze šablony a v **Přílohách** PDF dokladu (faktura obsahuje ISDOC).
3. Upravte příjemce (víc adres oddělte čárkou), kopii nebo text, případně přidejte další přílohu → **Odeslat**.
4. Na dokladu se vyplní **Odesláno e-mailem** (kdy) a **Odesláno na** (komu). Záznam je v [Odeslané poště](/int/mail)
   a v protokolu napojení.

## Příjemci podle účelu kontaktu

V adresáři má subjekt **kontakty** (e-mail, telefon…) a každý kontakt má **účel** z číselníku [Účely kontaktů](/gab/contactPurpose)
(Adresář → Nastavení): Firemní, Soukromý, Fakturace, Doklady a upomínky, Nabídky a objednávky, Informace, Jiný. U účelu
zaškrtnete, kam se jeho e-maily doplní: **Faktury a zálohy**, **Nabídky a objednávky**, **Upomínky**, **Účtenky**
(výchozí Fakturace = faktury, zálohy a účtenky). Odběratel může mít e-mailů s účelem Fakturace víc – faktura půjde na všechny.

Výchozí účely zadané ve [Společných datech](/system/dat) dostanou všechny firmy; účel, který si firma založí sama, ostatní
firmy nevidí.

## Kopie odeslaných dokladů

V [Organizaci](/org/entity) ve skupině Šablona e-mailu zapněte **Kopie odeslaných dokladů** a zadejte **E-mail pro kopie**
(prázdné = e-mail organizace). Každý doklad odeslaný e-mailem pak přijde i tam jako skrytá kopie – vidíte, co a jak odešlo.

## Testovací prostředí

Se zapnutým [Testovacím prostředím](/int/test-env) jde pošta přes **TEST-MAIL**: zprávu dostane **přihlášený
uživatel** (předmět začíná `[TEST]`, nahoře je, komu byla určena), zákazník nic. Na dokladu je pak *Odesláno na:
vaše adresa (test místo …)*.

Totéž platí na **testovacím serveru** pro ostrou poštu (Systémová pošta, vlastní SMTP): koncept e-mailu nahoře upozorní, že
zpráva nepůjde příjemci, ale vám. Skutečným příjemcům jde pošta až po zapnutí **Povolit ostrý provoz na testovacím serveru**
u napojení pošty (Integrace → Napojení) — pak má přednost i před TEST-MAIL a koncept upozorní, že zpráva odejde naostro.

## Na co si dát pozor

- U zálohy po přijetí platby se posílá daňový doklad k platbě.
- Odeslaný e-mail už nejde měnit; pro opravu pošlete nový.
- Nepovede-li se odeslání (adresa, server), koncept zůstane s chybou – opravte a pošlete znovu.

## Protokol pošty

[Protokol pošty](/sys/mailLog) (Správa systému → Údržba) zapisuje **každou odchozí zprávu**: pozvánky uživatelů,
obnovu hesla, přístupy do Portálu, e-maily k požadavkům i doklady firmy. U zprávy je komu, předmět, kdo ji odeslal
a výsledek:

- **Odesláno** – zprávu převzal poštovní server Shanonu. Sloupec **Doručení** se během 15 minut doplní podle
  serveru příjemce: Doručeno, Zpožděno, Odmítnuto (neexistující schránka, plná schránka) nebo Označeno jako spam.
- **Jen testovací kopie** – testovací server poslal zprávu přihlášenému uživateli místo adresáta (sloupec Skutečně
  odesláno na).
- **Neodesláno** – odeslání selhalo, důvod je ve sloupci Chyba.

Když zpráva neodejde nebo ji server příjemce odmítne, dostane ten, kdo ji odeslal, upozornění (zvoneček).
„Doručeno“ znamená, že zprávu převzal server příjemce. Pokud ji adresát přesto nevidí, je nejspíš ve spamu nebo
ve firemní karanténě.

Superuživatel vidí poštu celé organizace, ostatní jen poštu aktuální firmy. Text zpráv se neukládá (pozvánky
obsahují odkaz na nastavení hesla). Záznamy starší než rok se mažou.

## Nahlášené nesrovnalosti

E-mail s vydanou fakturou nebo zálohou nese pod textem tlačítko **Nahlásit nesrovnalost**. Zákazník se dostane na
stránku bez přihlášení: vidí číslo dokladu, data, VS, částku a kam a kdy doklad přišel. Napíše, co nesedí, a odešle.
Odkaz platí 90 dní, k jednomu e-mailu jde poslat nejvýš 5 připomínek.

- Připomínka se uloží do [Nahlášených nesrovnalostí](/int/docFeedback) (Integrace → Pošta) a zákazník dostane
  e-mailem potvrzení.
- Úkol vznikne podle workflow **WF-NESROVNALOST** (Workflow → Definice): dostane ho ten, kdo doklad odeslal. Doklad
  odeslaný automaticky (dávka, e-shop, API) dostane typ účastníka kroku, výchozí **Vlastník**. Ve workflow ho jde
  změnit třeba na Účetní. Když není typ účastníka obsazený, úkol dostane superuživatel. V úkolu je text připomínky,
  záznam úkolu otevře připomínku a číslo dokladu v ní fakturu.
- Splatnost jde opravit i u zaúčtované faktury (ostatní údaje zůstávají zamčené), saldo ji převezme.
- Vyřízení: do pole **Odpověď zákazníkovi** napište, co jste udělali, a stiskněte **Vyřešeno a odpovědět**. Odpověď
  odejde e-mailem a úkol se dokončí. Opravený doklad pošlete zvlášť z dokladu. **Uzavřít bez odpovědi** (nebo
  zamítnutí úkolu) připomínku uzavře bez e-mailu.
