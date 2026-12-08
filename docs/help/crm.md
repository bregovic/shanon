---
title: Kontakty z CRM (Attio)
module: int
objects: int.connection
order: 60
summary: Stažení osob z Attia do adresáře – jen s App ID a jen změněné.
---

## Co umí

Napojení druhu **API** s ovladačem **Attio** a směrem **IN** stahuje osoby z Attia do adresáře firmy. Do Attia se zatím nic nezapisuje (směr OUT je připravený pro zápis).

## Nastavení

1. Integrace → Napojení → Nový: název např. **ATTIO**, druh **API**, ovladač **Attio**, směr **IN**, vložit **API klíč** z Attia (stačí právo čtení záznamů).
2. Parametry (výchozí hodnoty sedí na Attio kliniky):
   - **Objekt v CRM** `people` – lidé,
   - **Klíčový atribut** `hx_app_id` – uloží se na kartu adresáře jako *Klíč v CRM*,
   - **Jen záznamy s klíčem** – osoby bez App ID se nestahují,
   - **Atribut změny** `last_change` – stahují se jen záznamy změněné od posledního stažení,
   - **Zakládat nové** – osoba, která v adresáři není, se založí jako odběratel,
   - **Změny od** – nastaví každé stažení; vymazat = příště stáhnout vše.
3. **Otestovat** – ukáže název pracovního prostoru Attia.
4. Správa systému → Dávkové úlohy: úloha **Stažení kontaktů z CRM** (ve firmě založená vypnutá, denně 5:30) – zapnout
   jen ve firmách, které Attio používají. Spustit lze i hned.

## Podmínky

Řádky **Podmínky** na napojení: atribut z Attia (slug, např. `payer`, `hx_app_id`; vlastnost hodnoty s tečkou,
např. `name.last_name`), podmínka (je rovno, není rovno, větší / menší, obsahuje, začíná na, je / není vyplněno)
a hodnota. Platí všechny zároveň a filtruje už Attio. Například jen firemní plátci: `payer` je rovno `Company`.
Otestovat ukáže, kolik záznamů podmínkám odpovídá (zkouší prvních 50).

## Mapování atributů

Bez mapování se přebírá jméno, e-mail, telefon a klíč. Jinak Integrace → Mapování importu, cílový objekt
`gab.subject`, a vybrat ho v napojení (**Mapování atributů**). Pravidla jako u importu souborů:
- **Sloupec** – atribut Attia → pole adresáře (`name.full_name` → Název, `email_addresses` → E-mail, `language` → Jazyk dokladů),
- **Hodnota** – převod hodnoty (`English` → `en`), `*` = jakákoli jiná,
- **Pevná hodnota** – doplnit pole (Stát `CZ`).

Prázdná hodnota z Attia údaj v adresáři nemaže.

## Jak se karta najde

Podle záznamu v Attiu, pak podle Klíče v CRM (App ID), pak podle e-mailu – jen když ho má jediná karta bez klíče.
Víc karet se stejným e-mailem se přeskočí (doplnit Klíč v CRM ručně). Každé stažení je v protokolu napojení.
