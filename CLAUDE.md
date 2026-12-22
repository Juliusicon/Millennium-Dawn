# Millennium Dawn (Fork)

@AGENTS.md

Eigener Fork der Hearts-of-Iron-IV-Mod Millennium Dawn (MD) auf dem Windows-PC des Nutzers: dasselbe Spiel billiger
rechnen und Inhalte ausbauen, die er gewählt hat (Fokusbäume, Lagerdepots, Designer, Luftwaffe; `docs/entscheidungen.md`).
`AGENTS.md` ist Upstream-Text; die Fork-Abweichungen davon stehen unten.

## Unverhandelbar

- Kein Spielverlust: keine Länder entfernen, KI nicht schwächen, keine Systeme abschalten; gleiche Ergebnisse billiger
  rechnen (`docs/entscheidungen.md` 0001).
- Spürbare Spielwirkung nur, wenn der Nutzer sie gewählt hat (0001).
- Alle Arbeit und PRs nur im Fork, weil Upstream ein fremdes Projekt ist.

## Arbeitsweise

- Stack: je Platz gilt die Wahl in `D:/Game-Slop/docs/stack.md`; die Plätze dieses Projekts stehen in
  `D:/Game-Slop/tools/baustein/projekte.json`. Eine Bibliothek, ein Testrahmen oder eine Sprache außerhalb davon ist eine
  Frage an den Nutzer, kein Bauschritt.
- Neues entsteht über `pkit neu <typ>` und die Bausteine (`pkit katalog`); Einstellungen für Typen, Lint, Format und Tests
  kommen aus dem Baustein und werden hier nicht gelockert.
- Rot im Stack-Abgleich der CI heißt: Code an den Stack angleichen; die Ausnahmeliste des Projekts schrumpft nur.
- Ein Testrahmen je Sprache laut Stack; ein Test in einem anderen Rahmen zieht beim Anfassen dorthin um.

## Glossar

- **Fork**: `Juliusicon/Millennium-Dawn`; Klon `D:/Millennium-Dawn` ist zugleich der Spielordner.
- **Upstream**: `MillenniumDawn/Millennium-Dawn` (CC-BY-SA-4.0), Remote `upstream`, Push gesperrt (`pushurl DISABLED`).
- **Playset Novum-Fork**: aktives Launcher-Playset; lädt diesen Klon über `mod/md_fork.mod` im HOI4-Benutzerordner.
- **Validator**: Prüfskript `tools/validation/validate_<name>.py`; alle zusammen `run_all_validators.py`.
- **Tick-Kosten**: statische Arbeit je Spieltag/-woche/-monat aus den wiederkehrenden on_actions (`tools/werkzeuge/messung/tick-audit.ts`).
- **Fokusbaum-Standard**: Maßstab für jeden Fokusbaum, `.claude/docs/focus-tree-standard.md` (0003).

## Drei Arten, dir zu schaden

1. **Upstream berühren.** PRs, Pushes oder Kommentare bei `MillenniumDawn/Millennium-Dawn` brauchen das Wort des Nutzers,
   auch der offene alte Upstream-PR #7197. Fork-Dateien (`ci.yml`, `geteilt-pruefen.yml`,
   `belege.yml`, `pruefung.json`, `belege.json`, `vendor/`, `vite.config.ts`, `tools/pc1/`, `docs/ci.md`, die Zeilen
   `@juliusicon/pruefen`, `vite-plus` und `overrides` in `package.json`) kommen nie in einen Upstream-Zweig.
2. **Spielordner beschädigen.** `D:/Millennium-Dawn` (main) ist das geladene Spiel. Stattdessen: Worktree unter
   `D:/loop-wt/` und PR.
3. **GitHub-Runner auslösen.** MD-eigene Workflows liefen auf GitHub-Runnern; im Fork sind Actions `local_only`. Bringt
   ein Upstream-Abgleich neue Workflows, sofort abschalten; geprüft wird über `ci.yml` mit der lokalen Kopie
   `geteilt-pruefen.yml` aus game-slop (`docs/ci.md`).

## Jede Stelle treffen

Eine Änderung an Spielskript braucht auch: `Changelog.txt`-Zeile (laut `AGENTS.md`), englische Lokalisation, Messbefehl
in der PR-Zeile `Leistung:`, bei Spielwirkung einen Abschnitt in `docs/entscheidungen.md`. Ein geänderter
Upstream-Validator (Python) braucht seine Testdatei unter `tools/tests/validation/`; die CI liest die Liste aus
`run_all_validators.py` über `node tools/pc1/validator_einzeln.mjs --liste`. Neue Prüfer des Forks und Ports entstehen in
TypeScript unter `tools/pruefer/` (Register `liste.ts`, Test `tests/<name>.test.ts`). Im PR nennen, welche zutrafen.

## Prüfen

- Abhängigkeiten: venv des Hauptordners `D:/Millennium-Dawn/.venv` (Python 3.14, pre-commit, pytest, dazu `python3.exe`
  als Kopie von `python.exe`, weil `.pre-commit-config.yaml` `python3` ruft); `python` ist 3.12, Validatoren brauchen
  `py -3.14`. Im Worktree einmal `npm install --no-package-lock --no-audit --no-fund` (Prettier lädt
  `prettier-plugin-astro` aus der Wurzel; Lock-Datei ist `bun.lock`).
- Typcheck: Spielskript hat keinen; für `tools/` laufen ruff, pylint und mypy im Format-Befehl; für `tools/pruefer/`
  `node_modules/.bin/tsc -p .` und `node_modules/.bin/eslint . --max-warnings 0`.
- Eigener Validator: `node tools/pruefer/pruefe.ts <name> --path . --strict` für die Namen aus
  `node tools/pruefer/pruefe.ts --liste`, sonst `py -3.14 tools/validation/validate_<name>.py --path . --strict` (ohne
  `--strict` Exit 0 trotz Fehlern).
- Eine Testdatei: `D:/Millennium-Dawn/.venv/Scripts/python.exe -m pytest tools/tests/<pfad>_test.py`; TypeScript
  `node node_modules/vite-plus/bin/vp test run tools/pruefer/tests/<name>.test.ts`.
- Format: geänderte Pfade vormerken (`git add`), dann in Git Bash
  `PATH="/d/Millennium-Dawn/.venv/Scripts:$PATH" pre-commit run --files <geänderte Pfade>`; nie `--all-files`, weil
  die Fixer sonst Hunderte Altdateien umschreiben. Keine Git- oder Claude-Hooks im Projekt.
- Starten zum Ansehen: kein Bildschirm-Werkzeug; Läufe im Spiel (Messung, Profiler) über `D:/HOI4-MD-Performance`.
- Validatoren über den Ergebnis-Speicher wie die CI: `node tools/pc1/validatoren.mjs --aufgabe val-<name>` (ohne
  `--aufgabe` alle).
- Alles Weitere prüft die CI (`ci.yml`, Check `pruefen / pruefen`). Ist sie rot: `docs/ci.md`.

## Abweichend von AGENTS.md

- „GitHub CI“ heißt hier `ci.yml` auf PC1; Inhalte prüft sie am PR.
- Hooks sind nicht installiert: „staged-file hooks“ und „CI and hooks differ“ gelten nicht; `pre-commit install`
  nicht ausführen, formatiert wird mit dem Format-Befehl oben.
- Statt `python -m pytest` über alles die eigene Testdatei; `tools/tests/assets/md_art_convert_test.py` scheitert unter
  Windows schon beim Sammeln.
- Der Fork hat Upstream-Doku um Verweise auf `focus-tree-standard.md` ergänzt: `AGENTS.md`,
  `.claude/docs/content-guidelines.md`, `documentation-references.md`, `focus-tree-reference.md`, die Skills
  `content-review`, `new-focus`, `rework-brief`, `docs/src/content/resources/content-review-guide.md`,
  `tools/validation/README.md`. Beim Upstream-Abgleich diese Stellen erhalten.

## Pull Requests

- Spielwirkung ausdrücklich nennen (was sich für Spielende ändert, wer es gewählt hat) und sagen, ob im Spiel gemessen;
  ohne Messung „nicht im Spiel gemessen“.
- Ohne Bildschirm: keine Bilder; Beleg ist die Ausgabe eines Messbefehls. PR-Zeile `Leistung: <befehl>` mit
  `node tools/werkzeuge/messung/tick-audit.ts [--cadence daily|weekly|monthly] [--top N]`,
  `node tools/werkzeuge/messung/event-load.ts --tag <TAG>`,
  `py -3.14 tools/validation/validate_<name>.py --path . --strict --no-color` oder
  `node tools/pc1/inhalt-probe.mjs` (CI-Laufzeit eines typischen Inhalts-PRs); `belege.yml` legt vorher/nachher als
  PR-Kommentar ab. Eine Zeile `Bild-Zustände:` beantwortet sie mit „keine Bilder“.
- Produktentscheidung: neuer Abschnitt in `docs/entscheidungen.md`.
- Bauen: Workflow `issue-bau` (haupt `D:/Millennium-Dawn`, repo `Juliusicon/Millennium-Dawn`, projekt
  `millennium-dawn`, `schlank: true`). Planen: `issue-plan`.
- Issue, PR und CI nur für Spielinhalt und Assets; CLAUDE.md, docs, Workflows, CI-Einstellungen sowie Prüf- und
  Messwerkzeuge gehen direkt auf main.

## Wo Code liegt

- `common/`, `events/`, `history/`, `interface/`, `gfx/`, `localisation/`, `map/`: Spieldaten (HOI4-Skript), Upstream
- `tools/` (Python): `validation/` Validatoren, `analysis/` Mess- und Berichtswerkzeuge, `tests/` pytest
- `tools/pc1/`, `pruefung.json`, `belege.json`, `vite.config.ts`: CI des Forks (`docs/ci.md`), Baustein `pruefen` in `vendor/`
- `.claude/docs/`: Upstream-Referenzen für HOI4-Skript (Liste in `AGENTS.md`); eigen ist nur `focus-tree-standard.md`
- `docs/`: Doku-Website von MD; `docs/entscheidungen.md` Entscheidungen des Forks
- `D:/MD-upstream`: Worktree alter Upstream-Zweige `perf/*`

## Projekt-Fallen

- `tools/werkzeuge/messung/tick-audit.ts` überzählt Global-Flag-Wächter.
- `.gitattributes`: `eol=lf`, Karten-CSV `crlf`; `.txt` UTF-8 ohne BOM, englische Lokalisation mit BOM.

## Geschmack

- Kein Stilleitfaden mit Referenzbildern. Maßstab für Fokusbäume: `.claude/docs/focus-tree-standard.md`. Code-Stil:
  `docs/src/content/resources/code-stylization-guide.md`, Python: `tools/README.md`.
- Upstream-Stil übernehmen: Tabs, Klammer auf derselben Zeile, kleine Namen nach `TAG_`; neue Inhalte als Skript in den
  vorhandenen Dateien, keine Parameter für scripted effects.
