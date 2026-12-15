---
title: Konfigurace firmy
module: sys
objects: sys.companyConfig
order: 35
summary: Pojmenovaný a datovaný balíček nastavení firmy. Jde obnovit do testovací firmy a přenést do nové firmy na produkci.
---

# Konfigurace firmy

Konfigurace je **balíček nastavení jedné firmy** – účtový rozvrh, dimenze, daňové kódy, názvy deníků, účtovací profily, číselné řady a všechno ostatní, co se ve firmě nastavuje. Má název, popis a datum pořízení, takže si vedle sebe můžete držet víc verzí a jednu z nich označit jako **Aktivní**.

K čemu to je:

- **Obnovit výchozí stav na testu** – vyčistíte data a vrátíte nastavení přesně do podoby, na které jste se domluvili.
- **Přenést nastavení na produkci** – novou firmu nenastavujete znovu klikáním, ale nasadíte do ní balíček.

## Jak se to používá

1. **Nová konfigurace** – zadejte kód (např. `NADACE-2026-12`), název a popis, k čemu je.
2. **I kmenová data** zaškrtněte, mají-li v balíčku být i subjekty adresáře, odběratelé, dodavatelé a položky (hodí se na testu, kde chcete zkoušet se skutečnými partnery).
3. **I napojení integrací** zaškrtněte, má-li se přenést nastavení napojení. **Klíče a hesla se nepřenášejí nikdy** – na cílovém prostředí je zadáte znovu. Které to jsou, vypíše hláška po nasazení.
4. **Pořídit z firmy** sebere nastavení aktuální firmy a přiloží balíček k záznamu (tlačítko **Přílohy**). Doplní se datum, počet agend a záznamů.
5. **Označit jako aktivní** – aktivní konfigurace je vždy jen jedna, ostatní jdou do archivu.

## Obnovení a přenos

**Na testu:** nejdřív *Správa systému → Firmy → Vyčistit data* (smaže transakce), potom u konfigurace **Obnovit do firmy**.

**Na produkci:** u konfigurace na testu otevřete **Přílohy** a soubor stáhněte. Na produkci založte firmu, zapněte jí moduly, založte konfiguraci se stejným kódem, soubor přiložte, dejte **Zkontrolovat** (doplní se údaje z balíčku a uvidíte, co by se stalo) a pak **Obnovit do firmy**.

> **Jen do firmy, která ještě neúčtuje.** Má-li firma jakoukoli transakci, nasazení se odmítne. Do firmy, která už účtuje, to totiž není obnova, ale slučování – přepsalo by se nastavení, podle kterého vznikly existující doklady.

**Zkontrolovat** je nanečisto: projde celý balíček, vypíše, co by se založilo a upravilo, a nic nezapíše. Pouštějte ho vždycky před nasazením.

## Co balíček obsahuje a co ne

Co je nastavení, systém ví sám z **druhů dat** (*Správa systému → Druhy dat*). Balíček bere agendy druhu *nastavení*, volitelně i *kmenová data*. Transakce v něm nejsou nikdy.

Nepřenáší se:

| Co | Proč |
|---|---|
| Klíče, hesla a certifikáty | Tajné údaje nikdy neopouštějí prostředí. |
| Tisková zařízení a tiskárny | Patří konkrétnímu počítači, ne firmě. |
| Další číslo v číselných řadách | Nová firma čísluje od začátku. |
| Zapamatované hodnoty a vrácená čísla | Provozní údaje, ne nastavení. |

Odkazy mezi záznamy se v balíčku nesou **kódem** (účet 911100, dimenze STR), ne vnitřním číslem – v cílové firmě proto ukazují na její vlastní záznamy.

Nasazení je **opakovatelné**: záznam s jedinečným klíčem se upraví, tabulka bez klíče (řádky účtovacích profilů, kroky workflow, podpisující) se nahradí obsahem balíčku. Nic se tedy nezdvojí.
