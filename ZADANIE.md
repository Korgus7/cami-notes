# ZADANIE: Poznámková aplikácia (PC + Android) s E2EE a voliteľnou AI

## 1. Cieľ projektu
Vytvoriť jednoduchú, rýchlu a bezpečnú aplikáciu na poznámky pre uzavretú skupinu (autor + priatelia).
* **Jadro bez AI:** Aplikácia musí fungovať 100 % plnohodnotne aj bez AI a bez internetu (offline-first).
* **AI ako voliteľný doplnok:** AI funkcie (zhrnutie, prepis, chat nad poznámkami) sú oddelený modul. Ak používateľ nezadá vlastný API kľúč (alebo AI vypne), AI prvky sú v rozhraní skryté.

---

## 2. Platformy a správanie
* **Windows:** Natívna aplikácia fungujúca ako úzky bočný panel pri okraji obrazovky, s ikonou v systémovej lište (System Tray) a globálnou klávesovou skratkou na zobrazenie/skrytie (napr. `Alt + N`).
* **Android:** Mobilná aplikácia na celú obrazovku z rovnakého zdrojového kódu, distribuovaná priamo ako `.apk` cez GitHub Releases (bez Google Play).
* **iOS:** Zatiaľ mimo rozsahu.

---

## 3. Technologický stack
* **Klient (Windows + Android):** Tauri 2 + Svelte 5 (TypeScript)
* **Lokálne ukladanie:** SQLite / IndexedDB (šifrované lokálne úložisko pre offline prácu)
* **Backend & Synchronizácia:** Čisté PHP 8.x + MySQL/MariaDB na vlastnom hostingu (`https://notes.cami.sk`)
* **Šifrovanie (E2EE):** Web Crypto API (AES-GCM 256-bit), kľúč odvodený z hesla (PBKDF2/Argon2) + `kdf_salt`
* **AI vrstva (voliteľná):** Univerzálny klient pre vlastný API kľúč (Gemini Flash / Claude / OpenAI), uložený bezpečne v systémovom trezore (Windows Credential Manager / Android Keystore).

---

## 4. Bezpečnosť a šifrovanie (E2EE)
* Poznámky sa šifrujú a dešifrujú výhradne v zariadení používateľa.
* Server ukladá iba `ciphertext` a `iv` – správca servera ani prípadný útočník nedokáže poznámky prečítať.
* Pri prvom nastavení sa vygeneruje záložný kľúč (recovery key) pre prípad zabudnutého hesla.
* Lokálne vyhľadávanie prebieha v zariadení po odomknutí.

---

## 5. Backend API (už pripravené na serveri)
Databázové tabuľky:
* `users` (`id`, `username`, `password_hash`, `kdf_salt`, `created_at`)
* `notes` (`id` UUID, `user_id`, `ciphertext`, `iv`, `updated_at`, `deleted`)

Endpointy (JSON + Bearer JWT):
* `POST /register.php` – registrácia s pozývacím kódom (`invite_code`), vráti JWT token a `kdf_salt`.
* `POST /login.php` – prihlásenie, vráti JWT token a `kdf_salt`.
* `GET /sync.php?since=<timestamp_ms>` – stiahnutie zmien novších ako daný čas.
* `POST /sync.php` – odoslanie/aktualizácia balíka zašifrovaných poznámok (soft-delete cez `deleted = 1`).

---

## 6. Postup realizácie po fázach

### Fáza 1 – Funkčný základ na Windows (MVP)
1. Založenie projektu Tauri 2 + Svelte 5 (TypeScript) v priečinku `app/`.
2. Základné UI: zoznam poznámok, Markdown editor, štítky, lokálne vyhľadávanie.
3. Windows bočný panel: umiestnenie k okraju obrazovky, System Tray ikona, globálna klávesová skratka.
4. Lokálne ukladanie poznámok (bez nutnosti pripojenia k serveru).

### Fáza 2 – E2EE šifrovanie a synchronizácia
1. Implementácia šifrovania AES-GCM 256 a záložného kľúča.
2. Obrazovka prihlásenia/registrácie (s pozývacím kódom) napojená na PHP API.
3. Obojsmerná synchronizácia s `sync.php` (offline-first, riešenie konfliktov cez `updated_at`).

### Fáza 3 – Voliteľný AI doplnok
1. Nastavenia pre vloženie vlastného API kľúča (Gemini / Claude / OpenAI) a prepínač zapnutia/vypnutia AI.
2. AI akcie nad aktuálnou poznámkou (zhrnúť, prepísať, doplniť) a chat nad vybranými/nájdenými poznámkami.

### Fáza 4 – Android a distribúcia
1. Prispôsobenie rozhrania pre dotykovú obrazovku a build `.apk` cez Tauri 2.
2. Odomykanie odtlačkom prsta na mobile.
3. Vydávanie `.exe` a `.apk` cez GitHub Releases.
