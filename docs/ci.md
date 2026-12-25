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
  mypy über `pre-commit run <hook> --files` auf die geänderten `tools/**/*.py`; pytest gibt es nicht mehr.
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
  nachgerechnet; eine Abweichung ist rot. Der innere Validator-Cache `.validation_cache/` je Arbeitskopie ist in der CI aus (`MD_NO_CACHE=1` in `tools/pc1/validatoren.mjs`), damit die Laufzeit nicht an der Arbeitskopie hängt.
- Ein PR nur aus Doku (Markdown, `docs/`, Issue-Vorlagen, LICENSE) überspringt die Prüfung, außer den Dateien, die
  Validatoren lesen (`.claude/docs/typo-watchlist.md`, `resources/documentation/{modifiers,loc_objects}_documentation.md`).
- Belege-Stufe (`belege.yml`) am Entwurfs-PR: `belege.mjs` aus dem Baustein mit `belege.json`. Sie führt den Befehl der
  Zeile `Leistung:` A-B-B-A aus (main, Kopf, Kopf, main) und legt das als PR-Kommentar „Belege …“ ab; erlaubt sind
  `py -3.14 tools/analysis/{tick_audit,event_load}.py …`, `py -3.14 tools/validation/validate_<name>.py …` und
  `node tools/pc1/inhalt-probe.mjs` (Kennzahl `inhalt_pr_s`: Wandzeit von `validatoren.mjs --stichprobe 0` gegen `HEAD^`
  für die zehn neuen Inhaltsdateien von PR #90 auf dem Stand, in einer Wegwerf-Arbeitskopie `<arbeitskopie>-gegenprobe`;
  ein Lauf-Kennzeichen am Dateiende hält den Ergebnis-Speicher kalt). `node_modules` bleibt zwischen den Läufen und
  kommt neu, wenn sich `package.json` oder `bun.lock` ändert. Ein weiterer Messbefehl ist eine Alternative in
  `belege.json` `leistung.muster`. Bilder gibt es nicht. Das Spiel startet die Belege-Stufe nur im Beobachter-Lauf (unten). Ein roter jüngster Lauf `belege` sperrt den Merge (`merge-gruen.sh`).
- Wächter `{baustein}/waechter.mjs alle` am PR: Geheimnisse (gitleaks) und Stack/Lizenzen; abgeschwächte Tests findet das Review.
  - Rauchtest: die Ablauf-Prüfung (`ablauf` in `pruefung.json`, Baustein `pruefen`), ein Paradox-Abgleich ohne Spielstart
    unter 45 s: Länderdatei jedes Tags, aufgerufene Ereignis-ID und Lokalisierungsschlüssel von Ereignistitel, -text und -option,
    Flags (gesetzt und gelesen), Event-Targets, Token, Pflicht-Eingaben von Scripted Effects, Länder-Tags von Einfluss-Aufrufen,
    Defines, Sprites (Oberfläche, Lokalisierung, Scripted GUIs), Schriften, Entity-Ziele, Scripted-GUI-Elemente und Agentur-Upgrades müssen auflösen, außer was in `tools/pruefer/ablauf/aufzeichnungen/abgleich.json` schon steht. Das Spiel startet sie nie
    (das tut der Beobachter-Lauf der Belege-Stufe). Gewollt anders: neu aufnehmen (Befehl in `CLAUDE.md`
    „Prüfen“), den Beleg unter `out/belege/` in den PR.
  - Beobachter-Lauf (`node tools/pruefer/ablauf/spiel/spiel.ts`), seit 25.12.2026 nur von Hand mit Wort des Nutzers (darum fehlt `ausgabe` in `belege.json`; rund 20 min je PR statt der vorgesehenen 5): HOI4 startet als Beobachter
    (`-mr_hands_off`, Start-Tag GRA) über den Spiel-Läufer des Bausteins `pruefen` (`spiel/lauf.mjs hoi4`) mit dem Kopf als Mod und
    `tools/pruefer/ablauf/spiel/probe_mod` (eine Zeile `MDBENCH` je Spieltag), läuft 31 Anlauftage plus 30 Messtage und endet. Rot sind
    neue `error.log`-Zeilen (ohne Uhrzeit und Spieldatum; Engine-Asserts und Steam-Cloud nur als Hinweis) und neue FAIL-Zeilen der Script-Tests `tests/*.txt` gegen die Aufzeichnung
    `tools/pruefer/ablauf/spiel/main.json` (zwei Läufe am main). Ein PR ohne Änderung unter `common/`, `events/`, `history/`, `tests/`
    oder `descriptor.mod` startet das Spiel nicht (`Beobachter: nicht betroffen`). Läuft schon `hoi4.exe` oder fehlt RAM (9 GB plus 1 GB frei,
    10 min Wartezeit), endet der Lauf mit Exit 75: verschoben, nie rot. Der Läufer sichert das Profil des Nutzers und stellt es bytegleich zurück.
  - Leistung `days_per_min`: `Leistung: node tools/pruefer/ablauf/spiel/tage.ts [--tage <n>]` misst A-B-B-A (main, Kopf, Kopf, main) wie jede
    Zeile `Leistung:`; das Rauschen ist |A1 − A2|, das Urteil kommt aus `leistung.mjs`. Ein Start liefert alles zugleich: `tage.ts` legt sein
    Ergebnis für den Kopf ab (`<arbeitskopie>.spiel/ergebnis-<schlüssel>.json`, Schlüssel aus Baum, Tagen und Spielversion), der
    Beobachter-Lauf liest es und startet das Spiel nicht noch einmal. Beide zusammen am PR: 4 Starts (A B B A), der Beobachter-Lauf braucht
    keinen fünften. Ohne `Leistung:`-Zeile startet er selbst einmal.
  - Aufnehmen: `node tools/pruefer/ablauf/spiel/spiel.ts --aufnehmen` (zwei Starts am main); Rot-Beweis: `… --stand <sha>` (ein Tag reicht für den
    Ladefehler), trägt `rot_gesehen` in `main.json` ein.
  - Budget gegen main: keins (Issue #49).
- Unterdrückungen: neue `@ts-ignore`, `@ts-expect-error` oder `eslint-disable` in `.ts`/`.mjs` sind rot.
- Nachlauf auf main: alles, was die Test-Karte im PR nicht auswählt.

## Rote Aufgabe nachstellen

Den roten Validator aus dem Log einzeln: `py -3.14 tools/validation/validate_<name>.py --path . --strict --no-color`, über
den Speicher `node tools/pc1/validatoren.mjs --aufgabe val-<name>`. Rote Python-Werkzeuge: den Format-Befehl aus
`CLAUDE.md` auf die genannten Dateien.
