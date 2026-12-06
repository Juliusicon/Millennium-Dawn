# CLAUDE.md

@AGENTS.md

Skill catalog for humans: [.claude/skills/README.md](.claude/skills/README.md).

# Millennium Dawn – Fork

Eigener Fork von Millennium Dawn (MD) für Performance-Arbeit; Regeln aus `AGENTS.md` gelten, hier nur Fork-Eigenes. Klon `D:/Millennium-Dawn` ist zugleich der Spielordner der Nutzerin.
Unverhandelbar: kein Spielverlust. Keine Länder entfernen, KI nicht schwächen, keine Systeme abschalten; gleiche Ergebnisse billiger rechnen. Spürbare Spielwirkung nur, wenn die Nutzerin sie gewählt hat.

## Glossar
- **Fork**: Juliusicon/Millennium-Dawn; alle Arbeit und PRs nur hier.
- **Upstream**: MillenniumDawn/Millennium-Dawn (CC-BY-SA-4.0), Remote `upstream`, Push gesperrt (`pushurl DISABLED`).
- **Playset Novum-Fork**: aktives Launcher-Playset; lädt diesen Klon über `mod/md_fork.mod`.
- **Prüfplatz**: Platz in `D:/Tools/actions-runner/pruefe-allein.ps1`; volle Prüfungen 3 je Repo, 3 gesamt auf PC1.
- **Ergebnis-Speicher**: überspringt Aufgaben mit unverändertem Eingabe-Inhalt. Hier: MD-Validator-Cache `.validation_cache/` (je Datei nach mtime/Größe oder Inhalt), bleibt in `D:/MD-CI` zwischen Läufen.
- **Sammel-CI**: issue-bau `sammeln: true`; Entwurfs-PRs ohne eigene CI, ein Sammel-PR prüft alle; Status `sammel-ci` = grün. Hier prüft `pc1-ci.yml` auch Entwürfe.
- **Bau-Agent**: Agent aus Workflow `issue-bau`, eigener Worktree unter `D:/loop-wt/`.
- **Volle Prüfung**: alle Prüfaufgaben, nur in der CI am PR.

## Drei Arten, dir zu schaden
1. **Upstream berühren.** Keine PRs, Pushes oder Kommentare bei MillenniumDawn/Millennium-Dawn ohne Wort der Nutzerin. `pc1-ci.yml` nie in einen Upstream-Zweig.
2. **Spielordner beschädigen.** `D:/Millennium-Dawn` (main) ist das geladene Spiel; dort nicht arbeiten, nur über Worktree und PR.
3. **GitHub-Runner auslösen.** MD-eigene Workflows sind im Fork abgeschaltet (Actions nur `local_only`); nicht einschalten. Bringt ein Upstream-Abgleich neue Workflows, sofort abschalten.

## Prüfen
- Beim Arbeiten: betroffener Validator einzeln, `py -3.14 tools/validation/validate_<name>.py --path . --strict` (Python 3.14 nötig; `python` ist 3.12).
- Vor dem Push: wie `AGENTS.md` (Validation): `pre-commit run --files <geänderte Pfade>`, bei `tools/`-Änderung `python -m pytest`.
- CI: `.github/workflows/pc1-ci.yml` an jedem PR und Push auf main; Runner `pc1-millennium-dawn` (Label `pc1-md`, `D:/Tools/actions-runner/millennium-dawn`). Arbeitskopie `D:/MD-CI` (venv Python 3.14), `run_all_validators.py --strict`, Prüfgrenze 60 min, 4 von 6 Kernen.
- `AGENTS.md` nennt GitHub-CI: im Fork ist das die PC1-CI.
- Rote Aufgabe nachstellen: den roten Validator aus dem CI-Log einzeln mit `--strict` lokal.
- Falle: Validatoren ohne `--strict` enden mit Exit 0 trotz Fehlern.
- Statische Tick-Kosten: `tools/analysis/tick_audit.py` (überzählt Global-Flag-Wächter).
- Spiel-Messläufe und Profiler: Projekt HOI4-MD-Performance (`D:/HOI4-MD-Performance/CLAUDE.md`), nur auf Wort der Nutzerin.

## Pull Requests
- Spielwirkung ausdrücklich nennen (was sich für Spielende ändert, wer es gewählt hat).
- Sagen, ob im Spiel gemessen; ohne Messung „nicht im Spiel gemessen“.

## Wo Code liegt
- `.github/workflows/pc1-ci.yml`: einzige aktive CI, nur im Fork.
- `D:/MD-CI`: Arbeitskopie der CI. `D:/MD-upstream`: Worktree alter Upstream-Zweige `perf/*` (ruhen).
- Übrige Ordner: `AGENTS.md`.
