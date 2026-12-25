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

## Glossar

- **Fork**: `Juliusicon/Millennium-Dawn`; Klon `D:/Millennium-Dawn` ist zugleich der Spielordner.
- **Upstream**: `MillenniumDawn/Millennium-Dawn` (CC-BY-SA-4.0), Remote `upstream`, Push gesperrt (`pushurl DISABLED`).
- **Playset Novum-Fork**: aktives Launcher-Playset; lädt diesen Klon über `mod/md_fork.mod` im HOI4-Benutzerordner.
- **Validator**: Prüfskript `tools/validation/validate_<name>.py`; alle zusammen `run_all_validators.py`.
- **Tick-Kosten**: statische Arbeit je Spieltag/-woche/-monat aus den wiederkehrenden on_actions (`tick_audit.py`).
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
Upstream-Validator (Python) braucht keine Testdatei; die CI liest die Liste aus
`run_all_validators.py` über `node tools/pc1/validator_einzeln.mjs --liste`. Neue Prüfer des Forks und Ports entstehen in
TypeScript unter `tools/pruefer/` (Register `liste.ts`, Test `tests/<name>.test.ts`).

## Vorarbeit (Pflicht, game-slop 0040)

Vor jedem Bau lesen, was es dazu schon gibt; Guten Code und gute Tests übernehmen und in unseren Stil bringen, schlechten mit Datei:Zeile verwerfen, keine Funktion verlieren. Der
PR hat dafür den Abschnitt „## Vorarbeit“.

- Prüfer in Python unter `tools/` sind die Vorlage; die TypeScript-Fassung zeigt gleiche Funde, bevor sie fallen.
- Leser für Paradox-Skript: Baustein `paradox` aus game-slop, kein zweiter.

## Weg nach main (Pflicht, game-slop 0041)

- Entwurf hochschieben: Die CI prüft, was er berührt; Rot behebst du selbst. Bereit und grün: Die CI prüft ihn mit den anderen zusammen auf dem neuesten main und mergt nur diese
  Zusammenstellung. „Stapel rot“ am PR heißt: passt nicht mit den anderen zusammen, main einmischen und beheben.
- Tests, die der PR überflüssig macht, fallen im selben PR; ein neuer nennt den Schaden, den er fängt.
- Fertig heißt: Abnahme belegt, von App, Spiel oder Werkzeug benutzt, Issue zu (`Closes #n`).

## Prüfen

- Abhängigkeiten: venv des Hauptordners `D:/Millennium-Dawn/.venv` (Python 3.14, pre-commit, dazu `python3.exe`
  als Kopie von `python.exe`, weil `.pre-commit-config.yaml` `python3` ruft); `python` ist 3.12, Validatoren brauchen
  `py -3.14`. Im Worktree einmal `npm install --no-package-lock --no-audit --no-fund` (Prettier lädt
  `prettier-plugin-astro` aus der Wurzel; Lock-Datei ist `bun.lock`).
- Typcheck: Spielskript hat keinen; für `tools/` laufen ruff, pylint und mypy im Format-Befehl; für `tools/pruefer/`
  `node_modules/.bin/tsc -p .` und `node_modules/.bin/eslint . --max-warnings 0`.
- Eigener Validator: `node tools/pruefer/pruefe.ts <name> --path . --strict` für die Namen aus
  `node tools/pruefer/pruefe.ts --liste`, sonst `py -3.14 tools/validation/validate_<name>.py --path . --strict` (ohne
  `--strict` Exit 0 trotz Fehlern).
- Ablauf-Prüfung (Paradox-Abgleich, committeter Stand): `node node_modules/@juliusicon/pruefen/ablauf/ablauf.mjs spielen`;
  Rot-Beweis `… rot abgleich --stand <sha>`; neu aufnehmen `… aufnehmen abgleich --quelle <Quelle>` mit der Quelle
  `tools/pruefer/ablauf/aufzeichnungen/abgleich.quelle.jsonl`.
- Eine Testdatei (TypeScript): `node node_modules/vite-plus/bin/vp test run tools/pruefer/tests/<name>.test.ts`.
- Format: geänderte Pfade vormerken (`git add`), dann in Git Bash
  `PATH="/d/Millennium-Dawn/.venv/Scripts:$PATH" pre-commit run --files <geänderte Pfade>`; nie `--all-files`, weil
  die Fixer sonst Hunderte Altdateien umschreiben.
- Starten zum Ansehen: kein Bildschirm-Werkzeug; Läufe im Spiel: Beobachter-Lauf `node tools/pruefer/ablauf/spiel/spiel.ts --erzwingen` (nur mit Wort des Nutzers, PC1 ist sein Spielrechner), Profiler über `D:/HOI4-MD-Performance`.
- Validatoren über den Ergebnis-Speicher wie die CI: `node tools/pc1/validatoren.mjs --aufgabe val-<name>` (ohne
  `--aufgabe` alle).
- Alles Weitere prüft die CI (`ci.yml`, Check `pruefen / pruefen`). Ist sie rot: `docs/ci.md`.

## Abweichend von AGENTS.md

- „GitHub CI“ heißt hier `ci.yml` auf PC1; Inhalte prüft sie am PR.
- Hooks sind nicht installiert: „staged-file hooks“ und „CI and hooks differ“ gelten nicht; `pre-commit install`
  nicht ausführen, formatiert wird mit dem Format-Befehl oben.
- Der Fork hat Upstream-Doku um Verweise auf `focus-tree-standard.md` ergänzt: `AGENTS.md`,
  `.claude/docs/content-guidelines.md`, `documentation-references.md`, `focus-tree-reference.md`, die Skills
  `content-review`, `new-focus`, `rework-brief`, `docs/src/content/resources/content-review-guide.md`,
  `tools/validation/README.md`. Beim Upstream-Abgleich diese Stellen erhalten.

## Pull Requests

- Spielwirkung ausdrücklich nennen (was sich für Spielende ändert, wer es gewählt hat) und sagen, ob im Spiel gemessen;
  ohne Messung „nicht im Spiel gemessen“.
- Ohne Bildschirm: keine Bilder; Beleg ist die Ausgabe eines Messbefehls. PR-Zeile `Leistung: <befehl>` mit
  `py -3.14 tools/analysis/tick_audit.py [--cadence daily|weekly|monthly] [--top N]`,
  `py -3.14 tools/analysis/event_load.py --tag <TAG>`,
  `py -3.14 tools/validation/validate_<name>.py --path . --strict --no-color` oder
  `node tools/pc1/inhalt-probe.mjs` (CI-Laufzeit eines typischen Inhalts-PRs) oder
  `node tools/pruefer/ablauf/spiel/tage.ts` (`days_per_min` im Spiel, vier Spielstarts); `belege.yml` legt vorher/nachher als
  PR-Kommentar ab. Eine Zeile `Bild-Zustände:` beantwortet sie mit „keine Bilder“.

## Wo Code liegt

- `common/`, `events/`, `history/`, `interface/`, `gfx/`, `localisation/`, `map/`: Spieldaten (HOI4-Skript), Upstream
- `tools/` (Python): `validation/` Validatoren, `analysis/` Mess- und Berichtswerkzeuge
- `tools/pc1/`, `pruefung.json`, `belege.json`, `vite.config.ts`: CI des Forks (`docs/ci.md`), Baustein `pruefen` in `vendor/`
- `.claude/docs/`: Upstream-Referenzen für HOI4-Skript (Liste in `AGENTS.md`); eigen ist nur `focus-tree-standard.md`
- `docs/`: Doku-Website von MD; `docs/entscheidungen.md` Entscheidungen des Forks
- `D:/MD-upstream`: Worktree alter Upstream-Zweige `perf/*`

## Projekt-Fallen

- `tools/analysis/tick_audit.py` überzählt Global-Flag-Wächter.
- `.gitattributes`: `eol=lf`, Karten-CSV `crlf`; `.txt` UTF-8 ohne BOM, englische Lokalisation mit BOM.

## Geschmack

- Kein Stilleitfaden mit Referenzbildern. Maßstab für Fokusbäume: `.claude/docs/focus-tree-standard.md`. Code-Stil:
  `docs/src/content/resources/code-stylization-guide.md`, Python: `tools/README.md`.
- Upstream-Stil übernehmen: Tabs, Klammer auf derselben Zeile, kleine Namen nach `TAG_`; neue Inhalte als Skript in den
  vorhandenen Dateien, keine Parameter für scripted effects.
