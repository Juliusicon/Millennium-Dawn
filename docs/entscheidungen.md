# Entscheidungen des Forks

Produktentscheidungen von `Juliusicon/Millennium-Dawn`, je ein Abschnitt mit Nummer. Upstream-Regeln stehen in `AGENTS.md`.

## 0001 Zweck des Forks: gleiches Spiel, billiger gerechnet

- Der Fork dient der Performance-Arbeit an Millennium Dawn.
- Kein Spielverlust: keine Länder entfernen, KI nicht schwächen, keine Systeme abschalten; gleiche Ergebnisse billiger
  rechnen.
- Spürbare Spielwirkung nur, wenn die Nutzerin sie gewählt hat; der PR nennt sie und wer sie gewählt hat.

## 0002 Startgeschwader zusammengelegt

- Regel: Startgeschwader in `history/units/*_bba.txt` mit gleicher Provinz, gleichem Flugzeugtyp, gleicher Variante,
  gleichem Besitzer und gleicher Start-Erfahrung (fehlende Erfahrung ist ein eigener Wert) werden zu Geschwadern mit höchstens
  100 Flugzeugen. Trägergeschwader (`cv_*`) bleiben unangetastet. Die Flugzeugsumme je Besitzer, Typ, Variante und Erfahrung
  bleibt gleich. Werkzeug: `tools/validation/validate_air_wings.py` (`--fix --fix-tags <TAG,…>`).
- Spielwirkung: Staffelnamen jenseits des ersten Geschwaders einer Gruppe entfallen. Der Ass-Bonus skaliert mit
  `ACE_WING_SIZE` und der Geschwadergröße, die Summe bleibt gleich (`MD_defines.lua:469`).
- Gewählt von der Nutzerin.
