# CI

- Workflow `.github/workflows/ci.yml` ruft nur `./.github/workflows/geteilt-pruefen.yml` (Vorlage `ci-baustein.yml`);
  Pflicht-Check `pruefen / pruefen`, eine volle Prüfung vor dem Merge, nie am Entwurf. `geteilt-pruefen.yml` ist
  bytegleich zu game-slop `5900cea2304032b30f61344caaf97754e29887fd`, weil ein öffentlicher Fork keinen Workflow des
  privaten game-slop aufrufen kann (`workflow was not found`); bei einem neuen Stand in game-slop die Datei ersetzen.
  Actions des Forks bleiben `local_only`, die Upstream-Workflows abgeschaltet. Runner `pc1-millennium-dawn`, `-2`, `-3`
  (Label `pc1`), Arbeitskopie `D:/loop-wt/millennium-dawn-ci[-N]` (Worktree von `D:/Millennium-Dawn`, dessen Spieldateien
  bleiben unberührt). Alle Werte stehen in `pruefung.json`, der Baustein `pruefen` in `vendor/pruefen-<version>.tgz`.
- Job-Grenze: `job-minuten` 43 ist die Zahl aus `einstellung.mjs pruefung.json grenze` (15 Warten + `minuten` 23 × 1,5^k je
  Versuch + 5 Holen), `minuten` die längste gemessene volle Prüfung (1328 s, Lauf 49790750444, 0 % aus dem Speicher),
  `versuche` 1; rot am Zeitlimit heißt `minuten` hoch und `job-minuten` neu rechnen, nie eine Zahl von Hand.
- Abhängigkeiten (`pruefung.json`): `.venv` mit Python 3.14 und den Gruppen `runtime` und `test` aus `pyproject.toml`,
  `node_modules` per `npm install --no-package-lock` (Merker über `package.json` und `bun.lock`).
- Befehl: `node tools/pc1/validatoren.mjs --stichprobe 1`, eine Hülle um `pruefe()` aus dem Baustein: Python aus der
  `.venv`, höchstens 3 Validatoren zugleich, `MD_MAX_WORKERS` = gebuchte Kerne / 3. Am PR zuerst ruff, black, pylint und
  mypy über `pre-commit run <hook> --files` auf die geänderten `tools/**/*.py`, danach pytest über die Testdateien,
  deren Name zu einer geänderten Datei passt (`<modul>_test.py`).
- Ergebnis-Speicher: je Validator eine Aufgabe `val-<name>` in `vite.config.ts` (Liste über
  `node tools/pc1/validator_einzeln.mjs --liste`; Liste, Zusatz-Schalter, Kerne und Interpreter fragt sie per `python -c`
  aus `run_all_validators.py` ab, gleiche Aufrufzeile und Exitcode wie `run_all_validators.py --strict`; ein Name aus dem
  TS-Register `tools/pruefer/liste.ts` startet `node tools/pruefer/pruefe.ts` statt des Python-Skripts gleichen Namens.
  Dazu `pruefer-typen` (tsc), `pruefer-lint` (ESLint über `eslint.config.js`, `tools/pc1`, `tools/pruefer`, Prettier
  über `tools/pruefer`) und `pruefer-<name>` je vitest-Datei unter `tools/pruefer/`), über `vp run` mit dem
  vite-plus-Fork, Speicher `D:/Millennium-Dawn/.git/vp-cache`. Der Schlüssel besteht aus den gelesenen Dateien und
  `pyproject.toml`, ohne `.venv`, `.git` und Werkzeug-Caches; `val-file-paths` liest seine Dateiliste aus dem Git-Index,
  darum steht deren Hash als `MD_DATEILISTE` vor seinem Befehl. Am PR wählt die Test-Karte gegen `HEAD^1`, auf main
  läuft alles; das Log nennt die Trefferquote, Ziel ≥ 80 %. Je Lauf wird ein zufälliger Treffer ohne Speicher
  nachgerechnet; eine Abweichung ist rot. Daneben der innere Validator-Cache `.validation_cache/` je Arbeitskopie.
- Ein PR nur aus Doku (Markdown, `docs/`, Issue-Vorlagen, LICENSE) überspringt die Prüfung, außer den Dateien, die
  Validatoren lesen (`.claude/docs/typo-watchlist.md`, `resources/documentation/{modifiers,loc_objects}_documentation.md`).
- Belege-Stufe (`belege.yml`) am Entwurfs-PR: `belege.mjs` aus dem Baustein mit `belege.json`. Sie führt den Befehl der
  Zeile `Leistung:` A-B-B-A aus (main, Kopf, Kopf, main) und legt das als PR-Kommentar „Belege …“ ab; erlaubt sind
  `py -3.14 tools/analysis/{tick_audit,event_load}.py …`, `py -3.14 tools/validation/validate_<name>.py …` und
  `node tools/pc1/inhalt-probe.mjs` (Kennzahl `inhalt_pr_s`: Wandzeit von `validatoren.mjs --stichprobe 0` gegen `HEAD^`
  für die zehn neuen Inhaltsdateien von PR #90 auf dem Stand, in einer Wegwerf-Arbeitskopie `<arbeitskopie>-gegenprobe`;
  ein Lauf-Kennzeichen am Dateiende hält den Ergebnis-Speicher kalt). `node_modules` bleibt zwischen den Läufen und
  kommt neu, wenn sich `package.json` oder `bun.lock` ändert. Ein weiterer Messbefehl ist eine Alternative in
  `belege.json` `leistung.muster`. Bilder gibt es nicht, das Spiel startet für Belege nie. Ein roter jüngster Lauf `belege` sperrt den Merge (`merge-gruen.sh`).
- Vier Prüfungen (Wächter `{baustein}/waechter.mjs alle`, Einstellung `waechter` in `pruefung.json`):
  - Abgeschwächte Tests: in `tools/tests/**/*_test.py` und `conftest.py` eine geänderte oder gelöschte Assertion,
    `skip`/`xfail`, `collect_ignore`, `--deselect`/`--ignore` oder höhere Zeitgrenze nur mit PR-Zeile
    `Test geändert: <Datei:Zeile> – <Grund>`; ebenso jede Änderung an `pyproject.toml` und `validation_config.json`
    (`waechter.tests.geschuetzt`).
  - Große Dateien: neue Datei über 512 KB oder binär ist rot, außer in den Spielordnern bis zu ihrer größten Datei
    (`waechter.repo.erlaubt`).
  - Rauchtest: die Ablauf-Prüfung (`ablauf` in `pruefung.json`, Baustein `pruefen`), ein Paradox-Abgleich ohne Spielstart
    unter 45 s: Länderdatei jedes Tags, aufgerufene Ereignis-ID und Lokalisierungsschlüssel von Ereignistitel, -text und -option
    müssen auflösen, außer was in `tools/pruefer/ablauf/aufzeichnungen/abgleich.json` schon steht. Das Spiel startet sie nie;
    Läufe im Spiel gehen über `D:/HOI4-MD-Performance`. Gewollt anders: neu aufnehmen (Befehl in `CLAUDE.md`
    „Prüfen“), den Beleg unter `out/belege/` in den PR.
  - Budget gegen main: keins (Issue #49).
- Unterdrückungen: neue `@ts-ignore`, `@ts-expect-error` oder `eslint-disable` in `.ts`/`.mjs` sind rot.
- Nachlauf auf main: alles, was die Test-Karte im PR nicht auswählt.

## Rote Aufgabe nachstellen

Den roten Validator aus dem Log einzeln: `py -3.14 tools/validation/validate_<name>.py --path . --strict --no-color`, über
den Speicher `node tools/pc1/validatoren.mjs --aufgabe val-<name>`. Rote Python-Werkzeuge: den Format-Befehl aus
`CLAUDE.md` auf die genannten Dateien, dann die Testdatei.

## Fallen der Prüf-Werkzeuge

- `tools/tests/assets/md_art_convert_test.py` scheitert unter Windows schon beim Sammeln (`convert` ist dort kein
  ImageMagick); `pytest` darum nur gezielt je Datei.
