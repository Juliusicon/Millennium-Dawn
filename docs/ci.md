# CI

- Workflow `.github/workflows/pc1-ci.yml`, Pflicht-Check `pruefen`, eine volle Prüfung vor dem Merge. Läuft am PR ab
  `ready_for_review` und auf main, nie am Entwurf. Runner `pc1-millennium-dawn`, `-2`, `-3` in
  `D:/Tools/actions-runner/millennium-dawn*`; der Job verlangt das Label `pc1`. Plätze über
  `D:/Tools/actions-runner/pruefe-allein.ps1`, Prüfgrenze 60 min, 4 von 6 Kernen.
- Arbeitskopie `D:/MD-CI` (venv Python 3.14, bleibt zwischen Läufen).
- Befehl: `node tools/pc1/pruefen.mjs --stichprobe 1` (je Validator eine vp-Aufgabe `val-<name>`, höchstens 3 zugleich,
  Aufgaben × Worker ≤ gebuchte Kerne `PRUEF_WORKER`, ohne Sperre 3 × 2). Gleiche Befunde und Exitcode wie `run_all_validators.py --strict`. Das Log endet mit
  `pruefen: <N> Aufgaben, <T> aus dem Speicher, <N-T> geprüft, Trefferquote <T/N> %`. Reine Doku-PRs (Markdown, `docs/`,
  Issue-Vorlagen, LICENSE) überspringen ihn.
- Ergebnis-Speicher: `D:/MD-CI/.git/vp-cache` (gilt für alle Arbeitskopien desselben `.git`), dazu der Validator-Cache
  `D:/MD-CI/.validation_cache/`. Ziel am PR: Trefferquote ≥ 80 %; die meisten Validatoren lesen alle Skriptordner und
  verfehlen es darum.
- Python-Werkzeuge (Schritt am PR, nur bei geänderten `tools/**/*.py`): ruff, black, pylint und mypy über
  `pre-commit run <hook> --files <geänderte Dateien>` (Versionen aus `.pre-commit-config.yaml`), danach pytest über die
  Testdateien, deren Name zu einer geänderten Datei passt (`<modul>_test.py`).
- Belege-Stufe (`belege.yml`, `tools/belege.mjs`) am Entwurfs-PR: führt den Befehl der Zeile `Leistung:` vorher (main,
  einmal je Stand unter `D:/loop-wt/vorher/Millennium-Dawn/<sha>/`) und nachher aus und legt beides als PR-Kommentar
  „Belege …“ ab. Kein Mutationstest.
- Job `waechter` am PR vor `pruefen`, auch bei `edited` (geänderter PR-Text): eigener flacher Klon je Runner im
  Runner-Arbeitsordner (Tiefe 2, Blobs bei Bedarf, nur `tools/pc1` ausgecheckt). Ist er rot, läuft `pruefen` nicht; ein
  berichtigter PR-Text startet beide neu, die Validatoren kommen dann aus dem Ergebnis-Speicher.
- Test-Wächter (Schritt „Wächter“ im Job `waechter`): `node tools/pc1/waechter.mjs --basis HEAD^1 --pr <nr>`, Selbsttest
  `--selbsttest`. Schützt `tools/tests/**/*_test.py`, `conftest.py`, `[tool.pytest.ini_options]` und die Ausnahmelisten
  in `validation_config.json`; je Fund die PR-Zeile `Test geändert: <Datei:Zeile> – <Grund>`.
- Regel-Wächter (Schritt „Regel-Wächter“ im Job `waechter`, auch bei Doku-PRs): gemeinsamer `python -X utf8
  D:/Bauablauf/werkzeuge/waechter.py --basis HEAD^1 --pr-text <PR-Text>`, Werte in `.waechter.json`; prüft nur neue
  Zeilen. Upstream-Bestand (Spieldaten, `resources/`, `docs/src/`, `.claude/`) steht unter „fremd“; Paradox-Skript
  (`.txt`, `.yml`) zählt der Wächter als Text ohne Kommentarprüfung. Projekteigenes Verbot: `tools/validation` importiert
  nie `tools/analysis` oder `tools/tests`. Geschützt (nur mit PR-Zeile „Prüfung geändert: <Grund>“): CI-Dateien,
  `tools/pc1/`, `validation_config.json`, `pyproject.toml`, `.pre-commit-config.yaml`.
- MD-eigene Workflows (`test-suite.yml` u. a.) bleiben unverändert und laufen im Fork nicht.

## Rote Aufgabe nachstellen

Den roten Validator aus dem CI-Log einzeln: `py -3.14 tools/validation/validate_<name>.py --path . --strict --no-color`.
Roter Regel-Wächter: `python -X utf8 D:/Bauablauf/werkzeuge/waechter.py --basis origin/main --pr-text <datei>`
in der Arbeitskopie. Roter Schritt „Python-Werkzeuge“: den Format-Befehl aus `CLAUDE.md` auf die genannten Dateien, dann die Testdatei.

## Fallen der Prüf-Werkzeuge

- `tools/tests/assets/md_art_convert_test.py` scheitert unter Windows schon beim Sammeln (`convert` ist dort kein
  ImageMagick); `pytest` darum nur gezielt je Datei.
