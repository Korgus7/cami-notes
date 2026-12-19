# Poznámky (CamiNotes)

Jednoduchá, rýchla a bezpečná offline-first aplikácia na poznámky pre **Windows** (bočný panel + System Tray + `Alt + N`) a **Android** (`.apk` cez GitHub Releases) s koncovým šifrovaním **E2EE (AES-GCM 256)** a voliteľným AI doplnkom.

## Funkcie
- **100 % offline jadro bez AI:** zoznam poznámok, Markdown editor s náhľadom a klikateľnými úlohami, štítky (`#tag`), pripínanie, kôš, rýchle lokálne vyhľadávanie (`Ctrl + K`), svetlá/tmavá téma.
- **Windows bočný panel:** prichytenie k pravému alebo ľavému okraju obrazovky, režim *Vždy navrchu*, ikona v System Tray a globálna skratka `Alt + N`.
- **E2EE šifrovanie a synchronizácia:** Web Crypto `PBKDF2-SHA256` + `AES-GCM 256-bit`, záložný kľúč (*Recovery Key*), šifrovaná lokálna IndexedDB a obojsmerná synchronizácia s vlastným PHP API (`https://notes.cami.sk`).
- **Voliteľný AI doplnok:** podpora vlastného API kľúča (**Gemini / Claude / OpenAI**) uloženého vo Windows Credential Manageri; ak je vypnutý alebo bez kľúča, všetky AI prvky sú v rozhraní skryté.
- **Android:** responzívne dotykové UI, odomykanie odtlačkom prsta (`tauri-plugin-biometric` + Android Keystore).

## Vlastný synchronizačný server
V priečinku `server/` je PHP API na synchronizáciu (PHP 8.1+, MySQL / MariaDB). Poznámky sa šifrujú už v aplikácii, server ukladá len zašifrované dáta.

1. Vo Webadmine / cPanel vytvor prázdnu databázu a jej používateľa.
2. Nahraj obsah priečinka `server/` na hosting (napr. poddoména `notes.tvojadomena.sk`).
3. Otvor `https://notes.tvojadomena.sk/install.php`, vyplň údaje k databáze a pozývací kód.
4. Inštalácia vytvorí tabuľky aj `config.php` a druhýkrát sa už spustiť nedá. Súbor `install.php` potom zmaž.
5. V aplikácii v okne **Účet** klikni na **Server:**, zadaj adresu servera a zaregistruj sa s pozývacím kódom.

## Lokálny vývoj (Windows)
```powershell
cd app
npm install
npm run tauri dev
```

## Vydanie novej verzie (`.exe` + `.apk` cez GitHub Releases)
Pri pushnutí tagu začínajúceho na `v` (napr. `v0.1.0`) workflow `.github/workflows/release.yml` automaticky vybuilduje Windows inštalátor (`.exe`) aj podpísané Android `.apk` a zverejní ich v **GitHub Releases**:

```powershell
git tag v0.1.0
git push origin v0.1.0
```

### Trvalý podpisovací kľúč pre Android (odporúčané pre aktualizácie `.apk`)
Bez nastavených GitHub Secrets sa `.apk` podpíše jednorazovým kľúčom (inštalácia funguje hneď, ale pri ďalšej verzii treba starú aplikáciu najprv odinštalovať). Pre plynulé aktualizácie bez odinštalovania si vygeneruj vlastný keystore a pridaj do *Settings → Secrets and variables → Actions*:
- `ANDROID_KEYSTORE_BASE64` (Base64 zakódovaný `.keystore` súbor)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
