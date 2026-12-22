# Entscheidungen des Forks

Produktregeln des Nutzers für `Juliusicon/Millennium-Dawn`, je ein Abschnitt mit Nummer. Upstream-Regeln stehen in `AGENTS.md`.

## 0001 Zweck des Forks: gleiches Spiel billiger, gewählte Inhalte dazu

- Der Fork rechnet Millennium Dawn billiger und baut Inhalte aus, die der Nutzer gewählt hat (0003–0005).
- Kein Spielverlust: keine Länder entfernen, KI nicht schwächen, keine Systeme abschalten; gleiche Ergebnisse billiger
  rechnen.
- Spürbare Spielwirkung nur, wenn der Nutzer sie gewählt hat; der PR nennt sie und wer sie gewählt hat.

## 0002 Startgeschwader zusammengelegt

- Startgeschwader in `history/units/*_bba.txt` mit gleicher Provinz, gleichem Flugzeugtyp, gleicher Variante, gleichem
  Besitzer und gleicher Start-Erfahrung (fehlende Erfahrung ist ein eigener Wert) werden zu Geschwadern mit höchstens
  100 Flugzeugen. Trägergeschwader (`cv_*`) bleiben unangetastet. Die Flugzeugsumme je Besitzer, Typ, Variante und
  Erfahrung bleibt gleich. Werkzeug: `node tools/pruefer/pruefe.ts air-wings --path . --fix --fix-tags <TAG,…>`.
- Spielwirkung: Staffelnamen jenseits des ersten Geschwaders einer Gruppe entfallen. Gewählt vom Nutzer.

## 0003 Fokusbäume auf hohem Standard

> Alle Fokustrees in allen Ländern und vor allem alle Fokustrees auf einen hohen Standart bringen wo Fokusse zwischen
> Ländern wirklich unterscheidung und wie z.B. in Ukraines Fokustree rewards bringen und generell viele Spielstile erlauben

> bitte dabei auf Historie aufpassen und schlechte Entscheidungen immer noch erlauben

- Maßstab ist der Ukraine-Baum, festgehalten in `.claude/docs/focus-tree-standard.md` (#30).
- Reihenfolge: zuerst Länder ohne eigenen Baum, je Land ein eigener Baum; danach Westbäume aufwerten; danach Asien und
  Osten (#92).

## 0004 Lagerdepots für alle Länder mit realen Großlagern

> Ich möchte das schon in z.B. Ukraine implementierte System nur ausweiten und an alle Länder geben die es erhalten sollten

- Gleiche Bedienung wie bei der Ukraine für jedes Land, das um 2000 reale Großlager hatte; Bestände nach realen Zahlen
  mit Quelle (#50).

## 0005 Designer: „Großer Umbau“ in Richtung Realismus

> dass man einfach Unmengen von einer Waffe oder von einer Komponente reinwirft, um einen Stat so hoch wie möglich zu
> bekommen, sodass das Flugzeug automatisch gewinnt, obwohl es halt im echten Leben … überhaupt nicht gewinnen könnte

- Stückgrenzen nach realem Vorbild für Schiffe, Panzer und Flugzeuge; im Luftkampf gewinnt kein einzelner Wert allein
  (#75).
