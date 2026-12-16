# Millennium Dawn (Fork)

@AGENTS.md

Eigener Fork der Hearts-of-Iron-IV-Mod Millennium Dawn (MD), Windows-PC, für Performance-Arbeit. Ziel: dasselbe Spiel
billiger rechnen. Regeln aus `AGENTS.md` gelten; hier nur Fork-Eigenes. Skill-Katalog: `.claude/skills/README.md`.

**Unverhandelbar**

- Kein Spielverlust: keine Länder entfernen, KI nicht schwächen, keine Systeme abschalten; gleiche Ergebnisse billiger
  rechnen (`docs/entscheidungen.md` 0001).
- Spürbare Spielwirkung nur, wenn die Nutzerin sie gewählt hat (0001).
- Alle Arbeit und PRs nur im Fork, nie bei Upstream.

## Glossar

- **Fork**: `Juliusicon/Millennium-Dawn`; Klon `D:/Millennium-Dawn` ist zugleich der Spielordner.
- **Upstream**: `MillenniumDawn/Millennium-Dawn` (CC-BY-SA-4.0), Remote `upstream`, Push gesperrt (`pushurl DISABLED`).
- **Playset Novum-Fork**: aktives Launcher-Playset; lädt diesen Klon über `mod/md_fork.mod` im HOI4-Benutzerordner.
- **Validator**: Prüfskript `tools/validation/validate_<name>.py`; alle zusammen `run_all_validators.py`.
- **Validator-Cache**: `.validation_cache/`, überspringt Dateien nach mtime/Größe oder Inhalt; innerer Cache eines Validators.
- **Ergebnis-Speicher**: vite-plus (`vp run`) mit einer Aufgabe je Validator in `vite.config.ts`; spielt ein grünes Ergebnis ab, wenn keine gelesene Datei sich änderte. Liegt in `<.git>/vp-cache`.
- **Tick-Kosten**: statische Arbeit je Spieltag/-woche/-monat aus den wiederkehrenden on_actions (`tick_audit.py`).

## Drei Arten, dir zu schaden

1. **Upstream berühren.** Keine PRs, Pushes oder Kommentare bei `MillenniumDawn/Millennium-Dawn` ohne Wort der Nutzerin.
   `pc1-ci.yml`, `belege.yml`, `tools/belege.mjs`, `vite.config.ts`, `tools/pc1/` und die Zeilen `vite-plus` und
   `overrides` in `package.json` nie in einen Upstream-Zweig.
2. **Spielordner beschädigen.** `D:/Millennium-Dawn` (main) ist das geladene Spiel; dort nicht arbeiten, nur über
   Worktree unter `D:/loop-wt/` und PR.
3. **GitHub-Runner auslösen.** MD-eigene Workflows laufen im Fork nicht (Actions nur `local_only`); nicht einschalten.
   Bringt ein Upstream-Abgleich neue Workflows, sofort abschalten.

## Prüfen

**Beim Bauen** prüfst du nur schnell; die volle Prüfung macht die CI.

- Abhängigkeiten: venv des Hauptordners `D:/Millennium-Dawn/.venv` (Python 3.14, pre-commit, pytest, dazu `python3.exe`
  als Kopie von `python.exe`, weil die Hooks `python3` rufen); `python` ist 3.12, Validatoren brauchen `py -3.14`.
  Im Worktree einmal `npm install --no-package-lock --no-audit --no-fund` (Prettier-Hook lädt `prettier-plugin-astro`
  aus der Wurzel; Lock-Datei ist `bun.lock`).
- Typcheck: entfällt für Spielskript; bei `tools/`-Änderung macht ihn der Commit-Hook (mypy, ruff, pylint).
- Eigener Validator: `py -3.14 tools/validation/validate_<name>.py --path . --strict` (ohne `--strict` Exit 0 trotz
  Fehlern).
- Eigene Testdatei: `D:/Millennium-Dawn/.venv/Scripts/python.exe -m pytest tools/tests/<pfad>_test.py`.
- Formatieren und Commit-Hook (`.pre-commit-config.yaml`), Git Bash, Dateien vorgemerkt:
  `PATH="/d/Millennium-Dawn/.venv/Scripts:$PATH" pre-commit run --files <geänderte Pfade>`; nie `--all-files`.
- Starten zum Ansehen: entfällt; das Spiel (HOI4) startet nur die Nutzerin.

**Nutzer-Abnahme** (Erleben wird so belegt)

- Keine Bilder; Beleg ist die Ausgabe eines Mess- oder Prüfbefehls. Workflow `belege.yml` (`tools/belege.mjs`) liest am
  Entwurfs-PR die Zeile `Leistung: <befehl>` und legt die Ausgabe vorher (main, einmal je Stand unter
  `D:/loop-wt/vorher/Millennium-Dawn/<sha>/`) und nachher als PR-Kommentar „Belege …“ ab.
- Erlaubte Befehle: `py -3.14 tools/analysis/tick_audit.py [--cadence daily|weekly|monthly] [--top N]`,
  `py -3.14 tools/analysis/event_load.py --tag <TAG>`, `py -3.14 tools/validation/validate_<name>.py --path . --strict --no-color`.
- Eine Zeile `Bild-Zustände:` beantwortet die Belege-Stufe mit „keine Bilder“.
- Spielwirkung im Spiel messen (Messläufe, Profiler): Projekt HOI4-MD-Performance (`D:/HOI4-MD-Performance/CLAUDE.md`),
  nur auf Wort der Nutzerin.

**CI** (`.github/workflows/pc1-ci.yml`, Check `pruefen`, eine volle Prüfung vor dem Merge)

- Runner `pc1-millennium-dawn` (Label `pc1`), Ordner `D:/Tools/actions-runner/millennium-dawn`; Plätze über
  `D:/Tools/actions-runner/pruefe-allein.ps1`, Prüfgrenze 60 min, 4 von 6 Kernen.
- Läuft am PR ab `ready_for_review` und auf main, nie am Entwurf. Arbeitskopie `D:/MD-CI` (venv Python 3.14).
- Befehl: `node tools/pc1/pruefen.mjs --stichprobe 1` (je Validator eine vp-Aufgabe `val-<name>`, höchstens 3 zugleich,
  je 2 Worker). Das Log endet mit `pruefen: <N> Aufgaben, <T> aus dem Speicher, <N-T> geprüft, Trefferquote <T/N> %`.
  Reine Doku-PRs überspringen ihn. Gleiche Befunde und Exitcode wie `run_all_validators.py --strict` (ruft `_run_suite`).
- Ergebnis-Speicher: `D:/MD-CI/.git/vp-cache` (gilt für alle Arbeitskopien desselben `.git`), dazu der Validator-Cache
  `D:/MD-CI/.validation_cache/`; beide bleiben zwischen Läufen. Ziel am PR: Trefferquote >= 80 %; gemessen am Ein-Datei-PR
  (`common/decisions/France.txt`): 38 %, weil die meisten Validatoren alle Skriptordner lesen.
- Test-Wächter (Schritt „Wächter“ am PR): `node tools/pc1/waechter.mjs --basis HEAD^1 --pr <nr>`, Selbsttest `--selbsttest`.
  Schützt `tools/tests/**/*_test.py`, `conftest.py`, `[tool.pytest.ini_options]` und die Ausnahmelisten in `validation_config.json`;
  PR-Zeile `Test geändert: <Datei:Zeile> – <Grund>` je Fund, danach `gh run rerun`.
- Belege-Stufe (`belege.yml`) am Entwurfs-PR; kein Mutationstest vorhanden.
- Regel-Wächter (`tools/regel_waechter.py`, Schritt „Regel-Waechter“ in `pc1-ci.yml`, lokal
  `py -3.14 tools/regel_waechter.py --base origin/main`): prüft nur neue Zeilen gegen main. Rot bei Sleep, Polling oder
  Retry in Tests, Lint-/Typ-Unterdrückung ohne Grund in derselben Zeile, Kommentarblock über 4 Zeilen, `git stash` in
  Skripten, Import über die Grenze unten, `CLAUDE.md`/`AGENTS.md` wächst ohne PR-Zeile `Regeltext wächst: <Grund>`.
  Tabellentest: `tools/tests/regel_waechter_test.py`.
- Architekturgrenzen (vom Wächter geprüft): `tools/validation` importiert nie `tools/analysis`; `tools/validation`
  importiert nie `tools/tests`.
- MD-eigene Workflows (`test-suite.yml` u. a.) bleiben unverändert und laufen im Fork nicht; `AGENTS.md` „GitHub CI“
  heißt hier `pc1-ci.yml`.
- Rote Aufgabe nachstellen: den roten Validator aus dem CI-Log einzeln mit `--strict`.
- Bauen: Workflow `issue-bau` mit haupt `D:/Millennium-Dawn`, repo `Juliusicon/Millennium-Dawn`, projekt
  `millennium-dawn`, `schlank: true`. Planen: Workflow `issue-plan`.

**Projekt-Fallen**

- `tools/tests/assets/md_art_convert_test.py` scheitert unter Windows schon beim Sammeln (`convert` ist dort kein
  ImageMagick); `pytest` über alle Tests darum nur gezielt je Datei.
- `tools/analysis/tick_audit.py` überzählt Global-Flag-Wächter.
- `.gitattributes`: `eol=lf`, Karten-CSV `crlf`; `.txt` UTF-8 ohne BOM, englische Lokalisation mit BOM.

## Pull Requests

- Spielwirkung ausdrücklich nennen (was sich für Spielende ändert, wer es gewählt hat).
- Sagen, ob im Spiel gemessen; ohne Messung „nicht im Spiel gemessen“.
- Leistungsziel: PR-Zeile `Leistung: <erlaubter Befehl>`.
- Spieldateien: `Changelog.txt`-Zeilen laut `AGENTS.md`.
- Schwächt der PR einen Test oder trägt er eine neue Ausnahme in `validation_config.json` ein: je Fund die Zeile
  `Test geändert: <Datei:Zeile> – <Grund>`.
- Produktentscheidung: neuer Abschnitt in `docs/entscheidungen.md`.

## Wo Code liegt

- `common/`, `events/`, `history/`, `interface/`, `gfx/`, `localisation/`, `map/` – Spieldaten (HOI4-Skript)
- `tools/` – Python: `validation/` Validatoren, `analysis/` Mess- und Berichtswerkzeuge, `tests/` pytest
- `.claude/docs/` – Referenzen für HOI4-Skript (Liste in `AGENTS.md`)
- `docs/` – Doku-Website von MD; `docs/entscheidungen.md` Entscheidungen des Forks
- `.github/workflows/pc1-ci.yml`, `belege.yml`, `tools/belege.mjs` – nur im Fork
- `D:/MD-CI` – Arbeitskopie der CI; `D:/MD-upstream` – Worktree alter Upstream-Zweige `perf/*`

## Geschmack

- Kein Stilleitfaden mit Referenzbildern (§0); Code-Stil: `docs/src/content/resources/code-stylization-guide.md`,
  Python: `tools/README.md`.
- Upstream-Stil übernehmen: Tabs, Klammer auf derselben Zeile, kleine Namen nach `TAG_`; neue Inhalte als Skript in den
  vorhandenen Dateien, keine Parameter für scripted effects.
