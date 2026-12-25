# Entscheidungen des Forks

Produktregeln für diesen Fork, vom Nutzer entschieden. Regeln des Originals stehen in `AGENTS.md`. Neue Entscheidungen bekommen die nächste Nummer, geänderte werden umgeschrieben.

## 0001 Gleiches Spiel, billiger gerechnet

- Der Fork macht Millennium Dawn schneller und baut gewählte Inhalte aus (0003–0005).
- Kein Spielverlust: keine Länder entfernen, KI nicht schwächen, keine Systeme abschalten.
- Was Spielende merken, gibt es nur, wenn der Nutzer es gewählt hat. Der PR nennt es.

## 0002 Startgeschwader zusammengelegt

Gleiche Startgeschwader in `history/units/*_bba.txt` (Provinz, Typ, Variante, Besitzer, Erfahrung) werden zu Geschwadern mit höchstens 100 Flugzeugen. Trägergeschwader bleiben, die Zahl der Flugzeuge bleibt gleich. Einzelne Staffelnamen entfallen. Werkzeug: `node tools/pruefer/pruefe.ts air-wings --path . --fix --fix-tags <TAG,…>`.

## 0003 Fokusbäume auf dem Niveau der Ukraine

- Länder unterscheiden sich wirklich, Belohnungen sind vielfältig, viele Spielstile gehen. Historisch genau, aber schlechte Entscheidungen bleiben erlaubt.
- Maßstab: `.claude/docs/focus-tree-standard.md`.
- Reihenfolge: zuerst Länder ohne eigenen Baum (Mexiko, Argentinien), dann westliche Bäume, dann Asien und Osten.

## 0004 Lagerdepots wie in der Ukraine

Jedes Land, das um 2000 echte Großlager hatte, bekommt dasselbe System mit derselben Bedienung. Bestände nach realen Zahlen mit Quelle.

## 0005 Designer mit realistischen Grenzen

Schiffe, Panzer und Flugzeuge bekommen Stückgrenzen nach realem Vorbild und abnehmenden Nutzen. Niemand gewinnt mehr, weil er eine Waffe unendlich oft einbaut.
