---
title: Kontakty z CRM (Attio)
module: int
objects: int.connection
order: 60
summary: Stažení osob z Attia do adresáře – jen s App ID a jen změněné.
---

## Co umí

Napojení druhu **CRM** (ovladač Attio) stahuje osoby z Attia do adresáře firmy. Do Attia se nic nezapisuje.

## Nastavení

1. Integrace → Napojení → Nový: druh **CRM**, ovladač **Attio**, vložit **API klíč** z Attia (stačí právo čtení záznamů).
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

## Jak se karta najde

Podle záznamu v Attiu, pak podle Klíče v CRM (App ID), pak podle e-mailu – jen když ho má jediná karta bez klíče.
Víc karet se stejným e-mailem se přeskočí (doplnit Klíč v CRM ručně). Každé stažení je v protokolu napojení.
