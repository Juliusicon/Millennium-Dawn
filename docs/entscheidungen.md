# Entscheidungen des Forks

Produktregeln für diesen Fork, vom Nutzer entschieden. Regeln des Originals stehen in `AGENTS.md`. Neue Entscheidungen bekommen die nächste Nummer, geänderte werden umgeschrieben. Eingerückt stehen seine eigenen Worte.

## 0001 Gleiches Spiel, billiger gerechnet

> Wir wollen starke Veränderungen und starke Verbesserungen … ich glaube nicht, dass es einfach halt so ist, dass Millennium Dawn scheiße Performance hat

- Der Fork macht Millennium Dawn schneller und baut gewählte Inhalte aus (0003–0005).
- Kein Spielverlust: keine Länder entfernen, KI nicht schwächen, keine Systeme abschalten.
- Was Spielende merken, gibt es nur, wenn der Nutzer es gewählt hat. Der PR nennt es.

## 0002 Startgeschwader zusammengelegt

Gleiche Startgeschwader in `history/units/*_bba.txt` (Provinz, Typ, Variante, Besitzer, Erfahrung) werden zu Geschwadern mit höchstens 100 Flugzeugen. Trägergeschwader bleiben, die Zahl der Flugzeuge bleibt gleich. Einzelne Staffelnamen entfallen. Werkzeug: `node tools/pruefer/pruefe.ts air-wings --path . --fix --fix-tags <TAG,…>`.

## 0003 Fokusbäume auf dem Niveau der Ukraine

> Alle Fokustrees in allen Ländern und vor allem alle Fokustrees auf einen hohen Standart bringen wo Fokusse zwischen Ländern wirklich unterscheidung und wie z.B. in Ukraines Fokustree rewards bringen und generell viele Spielstile erlauben

> bitte dabei auf Historie aufpassen und schlechte Entscheidungen immer noch erlauben

- Länder unterscheiden sich wirklich, Belohnungen sind vielfältig, viele Spielstile gehen. Historisch genau, aber schlechte Entscheidungen bleiben erlaubt.
- Maßstab: `.claude/docs/focus-tree-standard.md`.
- Reihenfolge: zuerst Länder ohne eigenen Baum (Mexiko, Argentinien), dann westliche Bäume, dann Asien und Osten.

## 0004 Lagerdepots wie in der Ukraine

> Ich möchte das schon in z.B. Ukraine implementierte System nur ausweiten und an alle Länder geben die es erhalten sollten

Jedes Land, das um 2000 echte Großlager hatte, bekommt dasselbe System mit derselben Bedienung. Bestände nach realen Zahlen mit Quelle.

## 0005 Designer mit realistischen Grenzen

> dass man einfach Unmengen von einer Waffe oder von einer Komponente reinwirft, um einen Stat so hoch wie möglich zu bekommen, sodass das Flugzeug automatisch gewinnt, obwohl es halt im echten Leben … überhaupt nicht gewinnen könnte

Schiffe, Panzer und Flugzeuge bekommen Stückgrenzen nach realem Vorbild und abnehmenden Nutzen. Niemand gewinnt mehr, weil er eine Waffe unendlich oft einbaut.
