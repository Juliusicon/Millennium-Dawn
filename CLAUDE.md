# Millennium Dawn (Fork)

@AGENTS.md

Millennium Dawn ist eine große Mod für das Strategiespiel Hearts of Iron IV. Sie verlegt es in die Zeit von 2000 bis heute, mit Staatshaushalt, Parteien, Einfluss, Drohnen und Satelliten. Dieses Repo ist ein eigener Fork davon.
Er macht zwei Dinge: Er rechnet dasselbe Spiel schneller, und er baut ausgewählte Inhalte aus. Das sind Fokusbäume, Lagerdepots und realistischere Entwürfe für Schiffe, Panzer und Flugzeuge.
Gedacht ist er für Leute, die Millennium Dawn mögen und es flüssiger und tiefer spielen wollen. `AGENTS.md` stammt vom Original und gilt auch hier; was der Fork anders macht, steht in dieser Datei.

## Was es besonders macht

1. **Schneller, ohne etwas wegzunehmen.** Länder zu streichen oder die KI zu kürzen wäre leicht. Wir rechnen gleiche Ergebnisse billiger, denn die Größe ist der Grund, warum man diese Mod spielt.
2. **Länder, die sich wirklich verschieden spielen.** Jeder Fokusbaum soll das Niveau der Ukraine erreichen: eigene Mechanik, echte Weggabelungen, verschiedene Belohnungen. Viele Bäume verteilen heute nur Zahlen.
3. **Historisch genau, aber frei.** Fakten und Daten stimmen und haben eine Quelle. Trotzdem darf man die schlechte oder falsche Entscheidung treffen und muss dann mit ihr leben.
4. **Kein Trick gewinnt allein.** Wer zwanzig Raketen in ein Flugzeug steckt, soll nicht automatisch siegen. Grenzen kommen von echten Vorbildern.

## Stand

- **Geht heute:** die ganze Mod wie im Original, dazu billigere Ziel-Entscheidungen, Wirtschaftsrechnung, KI-Auswertung und Oberfläche sowie zusammengelegte Startgeschwader Russlands (Kürzel `SOV`). Bei Schiffen sind Träger und Hubschrauberträger begrenzt.
- **Geht noch nicht:** eigene Bäume für Mexiko und Argentinien, Depots außerhalb der Ukraine, die übrigen Grenzen für Schiffe, Panzer und Flugzeuge. Das alles ist geplant, aber nicht fertig.
- **Als Nächstes:** Die übrigen Prüfer in Python weichen einem Abgleich in TypeScript, der die Mod als Ganzes liest (#134). Baureif sind daneben die Geschwader der USA (#36), Grenzen für Zerstörer (#77), ein Messwerkzeug für Fokusbäume (#32) und das Grundgerüst für Mexiko (#93).
- **Plan:** Was entschieden ist, steht in `docs/entscheidungen.md`. Der Weg dahin liegt in den Issues des Forks, je Vorhaben ein Ober-Issue. Wie gebaut, geprüft und gemergt wird, steht in `D:/Claude/docs/stack.md`.

## Stack

| Teil                 | Womit                                                             | Warum                                                                            |
| -------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Spielinhalt          | Paradox-Skript (`.txt`), Texte in `.yml`, Oberfläche in `.gui`    | die einzige Sprache, die das Spiel versteht                                      |
| Prüfer des Originals | Python 3.14 unter `tools/`                                        | kommen mit dem Original; Neues entsteht nicht mehr darin                         |
| Prüfer des Forks     | TypeScript unter `tools/pruefer/`, läuft direkt in Node           | ein Leser für alle Skripte, der Baustein `paradox` aus game-slop                 |
| Ablauf-Prüfung       | Baustein `pruefen` aus game-slop, Tests mit Vitest über Vite Plus | vergleicht mit aufgezeichneten Ergebnissen statt mit vielen Einzeltests          |
| Format und Stil      | pre-commit mit ruff, pylint, mypy, Prettier; ESLint               | dieselben Regeln wie beim Original, damit ein Abgleich keine Formatkonflikte hat |
| Doku-Website         | Astro in `docs/`                                                  | gehört dem Original                                                              |

## Aufbau

So wird aus einem Fokus ein Spielzug:

1. In `common/national_focus/` steht der Fokus mit Voraussetzung, Dauer und Belohnung. Sein Name und seine Beschreibung stehen in `localisation/english/`.
2. Ist er fertig, läuft die Belohnung. Oft ruft sie einen eigenen Effekt aus `common/scripted_effects/` oder löst ein Ereignis aus `events/` aus.
3. Der Effekt merkt sich etwas am Land, etwa eine Variable oder Flagge. Entscheidungen in `common/decisions/` und Fenster aus `common/scripted_guis/` lesen das wieder.
4. Für die KI setzt eine Spielregel (`common/game_rules/`) den Weg, und `ai_will_do` am Fokus folgt ihr.
5. Was regelmäßig passiert, hängt an `common/on_actions/`: täglich, wöchentlich, monatlich. Bei so vielen Ländern wird hier aus einer kleinen Abfrage eine große Last.

- `common/`, `events/`, `history/`, `interface/`, `gfx/`, `localisation/`, `map/`: Spieldaten.
- `tools/validation/` Prüfer des Originals. `tools/analysis/` Messen und Berichte. `tools/pruefer/` Prüfer des Forks, Register in `liste.ts`.
- `vendor/`, `pruefung.json`: gemeinsame Bausteine und die Einstellung der Ablauf-Prüfung. Die Schritte der CI stehen in `D:/Tools/bauweg/projekte/Millennium-Dawn.json`.
- `.claude/docs/` Nachschlagewerk zum Paradox-Skript, vom Original. Eigen ist nur `focus-tree-standard.md`.
- `D:/HOI4-MD-Performance`: Profiler, der im laufenden Spiel misst, wo die Zeit bleibt.

## Wörter

- **Fork / Original**: `Juliusicon/Millennium-Dawn` und `MillenniumDawn/Millennium-Dawn`. Das Original heißt in git `upstream`.
- **Fokusbaum**: der Plan eines Landes, den man Fokus für Fokus abarbeitet. **Gabel**: zwei Fokusse, die sich ausschließen, jeder mit eigenem Weg dahinter.
- **Entscheidung**: Knopf im Spiel mit Kosten und Wirkung, oft an ein Zielland gebunden. **Ereignis**: Fenster mit Auswahl.
- **TAG**: Kürzel eines Landes aus drei Buchstaben, etwa `UKR`. Eigene Namen beginnen damit.
- **Depot**: Großlager alter Waffen, aus dem man Material holt und instand setzt. Vorbild ist die Ukraine.
- **Designer**: das Fenster, in dem man Schiffe, Panzer und Flugzeuge zusammenbaut. **VLS**: Senkrechtstarter für Raketen im Schiffsrumpf.
- **Geschwader**: Flugzeuge, die als eine Einheit rechnen. Weniger Geschwader heißt weniger Last.
- **Tick-Kosten**: Arbeit je Spieltag, -woche oder -monat aus den wiederkehrenden Aktionen.
- **Validator**: Prüfer, der die Skripte liest, ohne das Spiel zu starten. **Paradox-Abgleich**: der neue Prüfer, der alle Verweise der Mod auf einmal auflöst.
- **Beobachter-Lauf**: Das Spiel läuft ohne Spieler, wir lesen Fehlerprotokoll und Tage je Minute.

## So schadest du dir hier

1. **Das Original berühren.** Ein PR, Push oder Kommentar dort geht an fremde Leute und lässt sich nicht zurückholen. Alles bleibt im Fork, `gh` immer mit `-R Juliusicon/Millennium-Dawn`. Nur auf Wort des Nutzers geht etwas ans Original,
   und dann ohne die Dateien des Forks (`tools/pruefer/`, `vendor/`, `pruefung.json`, unser `ci.yml` und unsere Zeilen in `package.json`).
2. **Im Spielordner arbeiten.** `D:/Millennium-Dawn` ist zugleich die Mod, die das Spiel lädt. Ein halber Stand dort macht das Spiel kaputt. Nimm eine Arbeitskopie.
3. **Fremde Workflows mitnehmen.** Die Workflows des Originals laufen auf GitHub-Rechnern. Bei uns läuft nur `ci.yml`, die übrigen sind auf GitHub abgeschaltet. Bringt ein Abgleich neue mit, schalte sie sofort ab.
4. **Einem grünen Validator ohne `--strict` glauben.** Die Python-Prüfer enden dann auch bei Fehlern mit 0.
5. **Alle Dateien formatieren lassen.** `pre-commit run --all-files` schreibt Hunderte alte Dateien um, und der nächste Abgleich mit dem Original wird zur Qual. Aus demselben Grund `pre-commit install` nicht ausführen.
6. **Der Messung blind glauben.** `tick_audit.py` zählt Aufrufe hinter globalen Flaggen zu hoch. Lies die Stelle, bevor du sie umbaust.
7. **Unsere Verweise beim Abgleich verlieren.** Der Fork hat in `AGENTS.md`, `.claude/` und `docs/src/content/resources/content-review-guide.md` Verweise auf den Fokusbaum-Standard ergänzt. `git grep focus-tree-standard` muss sie danach noch finden.

## Jede Stelle treffen

- **Spielskript:** eine Zeile in `Changelog.txt`, englischer Text (andere Sprachen nie), im PR die Spielwirkung.
- **Neue Regel für Spielende:** nur, wenn der Nutzer sie gewählt hat, dann auch in `docs/entscheidungen.md`.
- **Fokusbaum:** die Zahlen aus dem Fokusbaum-Standard vorher und nachher, dazu der KI-Weg (`/country-ai-path`).
- **Neuer Prüfer des Forks:** Eintrag in `tools/pruefer/liste.ts` und Test in `tools/pruefer/tests/`. Löst er einen Python-Prüfer ab, zeigt er erst gleiche Funde.

## So arbeitest du hier

1. **Einrichten:** in der Arbeitskopie `npm install --no-package-lock --no-audit --no-fund`, weil die Lock-Datei `bun.lock` ist. Für die Python-Prüfer `py -3.14`; das schlichte `python` ist hier zu alt.
2. **Ansehen:** Fenster und Karte zeigt nur das Spiel, und das startet nur auf Wort des Nutzers (`node tools/pruefer/ablauf/spiel/spiel.ts --erzwingen`). Ohne Spiel sagen dir die Prüfer, was nicht passt.
3. **Skript prüfen:** `node tools/pruefer/pruefe.ts common-mistakes --path . --strict` endet mit „NO ISSUES FOUND“. `--liste` nennt die übrigen; alles andere läuft über `py -3.14 tools/validation/validate_<name>.py --path . --strict`.
4. **Ganzer Abgleich:** erst committen, dann `node node_modules/@juliusicon/pruefen/ablauf/ablauf.mjs spielen`.
5. **Werkzeuge prüfen:** `node node_modules/@typescript/native/bin/tsc -p .`, `node node_modules/eslint/bin/eslint.js eslint.config.js tools/pruefer --max-warnings 0`, ein Test mit `node node_modules/vite-plus/bin/vp test run tools/pruefer/tests/<name>.test.ts`.
6. **Format:** in Git Bash `PATH="/d/Millennium-Dawn/.venv/Scripts:$PATH" pre-commit run --files <geänderte Pfade>`, nachdem sie mit `git add` vorgemerkt sind.
7. **PR:** Sag, was sich für den Nutzer ändert. Tempo misst du gegen main, etwa mit `py -3.14 tools/analysis/tick_audit.py --cadence daily --top 20`. Alles prüfen wie die CI: `node D:/Tools/bauweg/check.ts Juliusicon/Millennium-Dawn .`

## Zuerst lesen

| Bereich                         | Dokument                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------ |
| Was der Nutzer entschieden hat  | `docs/entscheidungen.md`                                                       |
| Fokusbaum bauen oder verbessern | `.claude/docs/focus-tree-standard.md`, dann `focus-tree-reference.md`          |
| Irgendein Skript schreiben      | `.claude/docs/hoi4-data-structures.md`, `.claude/docs/scripting-edge-cases.md` |
| Schneller machen                | `.claude/docs/performance-patterns.md`                                         |
| Prüfer ändern                   | `.claude/docs/validation-pipeline.md`, `tools/README.md`                       |
| Alles andere nach Thema         | Liste am Ende von `AGENTS.md`                                                  |

## Geschmack

- **Ziel ist das Beste, was möglich ist, nie „geht gerade so“.** Maßstab ist der Beste der Welt in diesem Fach. Keine Mindestfassung, kein „fürs Erste“; alte Regeln in diesem Repo sind kein Grund, darunter zu bleiben.
- **Inhalt:** Ein Fokus erzählt etwas über das Land und ändert, was man als Nächstes tut. Eine Belohnung, die nur eine Zahl hebt, ist zu dünn. Vorbild ist der Baum der Ukraine.
- **Texte:** Englisch, sachlich, mit echten Namen und Daten. Ein Weg abseits der Geschichte nennt das Ereignis, von dem er abweicht.
- **Skript:** wie das Original (`docs/src/content/resources/code-stylization-guide.md`), in den vorhandenen Dateien, damit ein Abgleich leicht bleibt.
- **Schneller machen:** billige Abfragen vor teure Schleifen setzen und nur die Länder fragen, die es betrifft.
