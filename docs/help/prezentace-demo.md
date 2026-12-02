---
title: Prezentační stránka a žádosti o demo
module: int
objects: int.demoRequest
order: 60
summary: Veřejná stránka se sloganem, videem a tlačítkem Mám zájem; zájemce dostane zkušební prostředí se svou firmou z ARES.
---
## Založení stránky

**Integrace → [Portály](/int/portal)** → Nový, **Účel: Prezentace a žádost o demo**:

- **Nadpis stránky** = slogan, **Text pro dodavatele** = krátký popis (u prezentace se ukáže pod sloganem),
- **Video** – adresa videa (.mp4), nebo název videa z nápovědy (např. `01-vydana-faktura`),
- **Přednosti** – jedna na řádek, ukážou se jako odrážky,
- **Text tlačítka** – prázdné = *Mám zájem o demo*,
- vzhled (logo, barvy, pozadí) jako u ostatních portálů.

Adresa stránky je v poli **Odkaz pro dodavatele** (Kopírovat / E-mailem) – tu můžete poslat zprávou nebo vložit do QR kódu.

## Co se stane po kliknutí na Mám zájem

1. Zájemce vyplní jméno, e-mail a případně IČO (nepovinné) a souhlasí se zpracováním údajů. IČO se ověří v ARES.
2. Na e-mail přijde **odkaz k potvrzení** (platí 48 hodin) – bez něj se nic nezaloží, nikdo tak nemůže
   žádat na cizí e-mail.
3. Po potvrzení se na **testovacím prostředí** založí zkušební organizace a zájemce je v ní správce:
   - s IČO: jeho firma z ARES (sídlo, DIČ, plátcovství DPH, bankovní účty z registru),
   - bez IČO: ukázková firma *Uzeniny Vzor s.r.o.* s odběrateli, dodavatelem, položkami do kasy a fakturami.

   Zájemci přijde **pozvánka** s odkazem na nastavení hesla.
4. Vám přijde upozornění (zvoneček) a žádost je v **[Žádostech o demo](/int/demoRequest)** se stavem.

Pozvánka platí **7 dní**. Kdo ji do té doby nepřijme, tomu se zkušební organizace i s účtem sama smaže.

## Nastavení serveru (jednou, správce Shanonu)

- Oba servery (produkční i testovací) mají stejnou proměnnou `SHANON_DEMO_KEY` (dlouhý náhodný klíč).
- Produkční server zná adresu testovacího (`SHANON_TEST_URL`) a posílá e-maily (systémová pošta).
- Bez klíče se žádosti uloží, ale potvrzení skončí chybou *zkušební prostředí není nastavené*.
