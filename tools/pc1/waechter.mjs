// Test-Wächter (CI-Schritt „Wächter“): ein PR, der in einer bestehenden pytest-Datei eine Prüfung löscht oder ändert,
// einen Fall ausnimmt (skip/xfail, continue/return in einer Fallschleife, Eintrag aus parametrize) oder eine Toleranz oder
// Zeitgrenze anhebt, und ein PR, der in validation_config.json eine neue Ausnahme einträgt, braucht im PR-Text je Fund
//   Test geändert: <Datei:Zeile> – <Grund>
// Zeile = Zeile im alten Stand im Bereich des geänderten Abschnitts (die rote Ausgabe nennt sie); bei validation_config.json
// die Zeile im neuen Stand. Rein Hinzugefügtes und Umformatierung bleiben grün.
//   node tools/pc1/waechter.mjs --basis HEAD^1 --pr <nr>      (PR-Text über gh; --text <datei> statt --pr für Probeläufe)
//   node tools/pc1/waechter.mjs --selbsttest
// Nur Bordmittel von Node, kein Import aus dem Repo.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// --- Umfang -----------------------------------------------------------------------------------------------------------

const TESTS = [/^tools\/tests\/.+_test\.py$/, /^tools\/tests\/(.+\/)?conftest\.py$/];
const PYPROJECT = /^pyproject\.toml$/;
const KONFIG = /^validation_config\.json$/;
const ALLE = [...TESTS, PYPROJECT, KONFIG];
const trifft = (muster, pfad) => muster.some(m => m.test(pfad));

/** Bestehende (geänderte oder gelöschte) Dateien im Umfang aus `git diff --name-status`; neue Dateien prüft niemand. */
export function umfang(nameStatus) {
  return nameStatus
    .split(/\r?\n/)
    .map(l => l.split('\t'))
    .filter(([art, pfad]) => (art === 'M' || art === 'D') && pfad && trifft(ALLE, pfad))
    .map(([art, pfad]) => ({ art, pfad }));
}

// --- Diff lesen -------------------------------------------------------------------------------------------------------

/**
 * `git diff -U0` → Map Pfad → { geloescht, hunks: [{ lo, hi, removed: [{ n, text }], added: [text], addedN: [Zeile neu] }] };
 * lo..hi = alter Bereich.
 */
export function parseDiff(text) {
  const st = { dateien: new Map(), datei: null, hunk: null, alt: 0, neu: 0, kopf: false };
  for (const roh of text.split('\n')) diffZeile(st, roh.replace(/\r$/, ''));
  return st.dateien;
}

function diffZeile(st, zeile) {
  if (zeile.startsWith('diff --git ')) Object.assign(st, { kopf: true, datei: null, hunk: null });
  else if (st.kopf && /^(---|\+\+\+) /.test(zeile)) dateiName(st, zeile);
  else if (zeile.startsWith('@@') && st.datei) neuerHunk(st, zeile);
  else if (st.hunk && zeile.startsWith('-')) st.hunk.removed.push({ n: st.alt++, text: zeile.slice(1) });
  else if (st.hunk && zeile.startsWith('+')) {
    st.hunk.added.push(zeile.slice(1));
    st.hunk.addedN.push(st.neu++);
  }
}

function dateiName(st, zeile) {
  const name = zeile.slice(4);
  if (name !== '/dev/null') {
    const pfad = name.slice(2); // a/ oder b/
    if (!st.dateien.has(pfad)) st.dateien.set(pfad, { geloescht: false, hunks: [] });
    st.datei = st.dateien.get(pfad);
  } else if (zeile.startsWith('+++') && st.datei) st.datei.geloescht = true;
}

function neuerHunk(st, zeile) {
  const [, a, b = '1', c] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)/.exec(zeile);
  st.kopf = false;
  st.alt = Number(a);
  st.neu = Number(c);
  const lo = Math.max(st.alt, 1);
  st.hunk = { lo, hi: Number(b) === 0 ? lo : st.alt + Number(b) - 1, removed: [], added: [], addedN: [] };
  st.datei.hunks.push(st.hunk);
}

// --- Regeln -----------------------------------------------------------------------------------------------------------

// Black ändert Leerraum, setzt ein Komma vor Klammer zu und Klammern um lange Prüfungen; das ist keine Änderung der Prüfung.
const norm = s => s.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
const ohneKlammern = s => norm(s).replace(/[()]/g, '');
const KOMMENTAR = /^\s*#/;
const PRUEFUNG = /^(assert\b|.*;\s*assert\b)|\bself\.assert\w*\s*\(|\bpytest\.(raises|warns|approx)\s*\(/;
const AUSNAHME =
  /@pytest\.mark\.(skip|skipif|xfail)\b|\bpytest\.(skip|xfail|importorskip)\s*\(|@unittest\.skip|\bself\.skipTest\s*\(|\bcollect_ignore/;
const OPTION_AUSNAHME = /--(deselect|ignore|ignore-glob)\b|["'\s]-[km]\s/;
const VERLASSEN = /(^|:\s*)(continue|return)(\s+None)?\s*(#.*)?$/;
const ZAHL = /\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?/g;
const hatGrenze = l => /timeout|deadline|\brel\s*=|\babs\s*=|\bmax_\w*/i.test(l);
const zahlen = l => (l.match(ZAHL) ?? []).map(z => Number(z.replace(/_/g, '')));
const klammern = s => (s.match(/[([{]/g)?.length ?? 0) - (s.match(/[)\]}]/g)?.length ?? 0);
const zeilenVon = text => (text ?? '').split(/\r?\n/);

/** Die Anweisung ab Zeile i der entfernten Zeilen, bis die Klammern schließen (eine umbrochene Prüfung ist eine). */
function einheit(entfernt, i) {
  let text = entfernt[i].text;
  let tiefe = klammern(text);
  for (let j = i + 1; tiefe > 0 && j < entfernt.length; j++) {
    text += entfernt[j].text;
    tiefe += klammern(entfernt[j].text);
  }
  return ohneKlammern(text);
}

function pruefungen(h, alleHinzu) {
  const geaendert = h.added.some(a => PRUEFUNG.test(a.trim()));
  return h.removed.flatMap((r, i) =>
    !KOMMENTAR.test(r.text) && PRUEFUNG.test(r.text.trim()) && !alleHinzu.includes(einheit(h.removed, i))
      ? [{ zeile: r.n, art: geaendert ? 'Prüfung geändert' : 'Prüfung gelöscht' }]
      : [],
  );
}

/** Steht Zeile n (1-basiert) des neuen Stands im Rumpf einer `for`-Schleife derselben Funktion? */
function inSchleife(neu, n) {
  const z = zeilenVon(neu);
  const einzug = s => s.length - s.trimStart().length;
  let grenze = einzug(z[n - 1] ?? '');
  for (let i = n - 2; i >= 0 && grenze > 0; i--) {
    if (!z[i].trim() || KOMMENTAR.test(z[i]) || einzug(z[i]) >= grenze) continue;
    if (/^\s*(async\s+)?for\b.*:\s*(#.*)?$/.test(z[i])) return true;
    if (/^\s*(async\s+)?(def|class)\b/.test(z[i])) return false;
    grenze = einzug(z[i]);
  }
  return false;
}

function ausnahmen(h, neu, optionen) {
  const alt = ohneKlammern(h.removed.map(r => r.text).join(''));
  return h.added.flatMap((a, i) => {
    if (KOMMENTAR.test(a) || alt.includes(ohneKlammern(a))) return [];
    const art = AUSNAHME.test(a)
      ? 'Fall ausgenommen (skip/xfail)'
      : optionen && OPTION_AUSNAHME.test(a)
        ? 'Fall ausgenommen (pytest-Option)'
        : VERLASSEN.test(a.trim()) && inSchleife(neu, h.addedN[i])
          ? 'Fall ausgenommen (continue/return)'
          : null;
    return art ? [{ zeile: h.lo, art }] : [];
  });
}

/** Zeilen (1-basiert, alt) der `@pytest.mark.parametrize(...)`-Dekoratoren samt ihrer Fortsetzungszeilen. */
function parametrizeBereiche(alt) {
  const z = zeilenVon(alt);
  const bereiche = [];
  for (let i = 0; i < z.length; i++) {
    if (!/^\s*@pytest\.mark\.parametrize\s*\(/.test(z[i])) continue;
    let tiefe = klammern(z[i]);
    let j = i;
    while (tiefe > 0 && j + 1 < z.length) tiefe += klammern(z[++j]);
    bereiche.push([i + 1, j + 1]);
  }
  return bereiche;
}

function faelle(h, alt, alleHinzu) {
  const bereiche = parametrizeBereiche(alt);
  return h.removed.flatMap(r =>
    bereiche.some(([von, bis]) => von <= r.n && r.n <= bis) &&
    r.text.trim() &&
    !KOMMENTAR.test(r.text) &&
    !alleHinzu.includes(ohneKlammern(r.text))
      ? [{ zeile: r.n, art: 'Fall ausgenommen (parametrize)' }]
      : [],
  );
}

function zeitgrenzen(h) {
  const alt = h.removed.filter(r => hatGrenze(r.text) && !KOMMENTAR.test(r.text));
  const schluessel = s => s.replace(ZAHL, '#').replace(/\s+/g, '');
  return h.added.flatMap(a => {
    if (!hatGrenze(a) || KOMMENTAR.test(a)) return [];
    const gleich = alt.find(r => schluessel(r.text) === schluessel(a));
    const bisher = gleich ? zahlen(gleich.text) : alt.flatMap(r => zahlen(r.text));
    const hoeher = gleich
      ? zahlen(a).some((z, i) => z > bisher[i])
      : bisher.length > 0 && Math.max(...zahlen(a)) > Math.max(...bisher);
    return hoeher ? [{ zeile: (gleich ?? alt[0]).n, art: 'Toleranz/Zeitgrenze angehoben' }] : [];
  });
}

const AUSNAHME_NAME = /exempt|pending_review|allow|ignore|skip/i;

/** validation_config.json im Stand des PR ist kein gültiges JSON; keine PR-Zeile deckt das. */
export class UngueltigesJson extends Error {}

/**
 * Neue Einträge in Ausnahmelisten von validation_config.json (alt und neu als JSON gelesen), mit Zeile im neuen Stand.
 * Ist der neue Stand kein JSON, wirft sie UngueltigesJson. Ist nur die Basis kaputt, ist ein Vergleich unmöglich: ein
 * Fund in Zeile 1, den eine PR-Zeile „Test geändert:“ bewusst freigibt.
 */
export function konfig(alt, neu) {
  let n;
  try {
    n = JSON.parse(neu);
  } catch (fehler) {
    throw new UngueltigesJson(`validation_config.json ist kein gültiges JSON (${fehler.message}). Datei reparieren.`);
  }
  let a;
  try {
    a = JSON.parse(alt);
  } catch (fehler) {
    const art = `Basis kein gültiges JSON (${fehler.message}); neue Ausnahmen nicht feststellbar`;
    return [{ datei: 'validation_config.json', zeile: 1, lo: 1, hi: 1, art }];
  }
  const zeilen = zeilenVon(neu);
  const zeileVon = marken => {
    let i = 0;
    for (const m of marken) i = Math.max(i, zeilen.findIndex((z, x) => x >= i && z.includes(m)));
    return i + 1;
  };
  const gleich = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const neueEintraege = (vorher, jetzt) =>
    Array.isArray(jetzt)
      ? jetzt.filter(x => !(Array.isArray(vorher) && vorher.some(y => gleich(x, y)))).map(x => JSON.stringify(x))
      : Object.keys(jetzt)
          .filter(k => !(vorher && typeof vorher === 'object' && k in vorher))
          .map(k => `${JSON.stringify(k)}:`);
  const funde = [];
  const geh = (jetzt, vorher, pfad) => {
    if (!jetzt || typeof jetzt !== 'object') return;
    for (const [name, wert] of Object.entries(jetzt)) {
      const bisher = vorher && typeof vorher === 'object' ? vorher[name] : undefined;
      if (AUSNAHME_NAME.test(name) && wert && typeof wert === 'object') {
        const marken = [...pfad, name].map(p => `${JSON.stringify(p)}:`);
        for (const eintrag of neueEintraege(bisher, wert)) {
          const zeile = zeileVon([...marken, eintrag]);
          const art = `Fall ausgenommen (validation_config.json, ${[...pfad, name].join('/')}: ${eintrag.replace(/:$/, '')})`;
          funde.push({ datei: 'validation_config.json', zeile, lo: zeile, hi: zeile, art });
        }
      } else geh(wert, bisher, [...pfad, name]);
    }
  };
  geh(n, a, []);
  return funde;
}

/** Bereich (alt, 1-basiert) des Abschnitts `[tool.pytest.ini_options]`. */
function pytestAbschnitt(alt) {
  const z = zeilenVon(alt);
  const von = z.findIndex(l => l.trim() === '[tool.pytest.ini_options]');
  if (von < 0) return [0, -1];
  const rest = z.slice(von + 1).findIndex(l => /^\s*\[/.test(l));
  return [von + 1, rest < 0 ? z.length : von + 1 + rest];
}

/** Funde einer Datei im Umfang. `texte` = { alt, neu } (Dateistand vor und nach dem PR; bei gelöschter Datei leer). */
export function funde(pfad, datei, texte) {
  const bereich = f => ({ datei: pfad, zeile: f.zeile, lo: f.h.lo, hi: f.h.hi, art: f.art });
  if (trifft([KONFIG], pfad)) return datei.geloescht ? [] : konfig(texte.alt, texte.neu);
  if (datei.geloescht) return [{ datei: pfad, zeile: 1, lo: 1, hi: Infinity, art: 'Datei gelöscht' }];
  const alleHinzu = ohneKlammern(datei.hunks.flatMap(h => h.added).join(''));
  if (trifft([PYPROJECT], pfad)) {
    const [von, bis] = pytestAbschnitt(texte.alt);
    return datei.hunks
      .filter(h => von <= h.lo && h.hi <= bis)
      .flatMap(h => [...ausnahmen(h, texte.neu, true), ...zeitgrenzen(h)].map(f => bereich({ ...f, h })));
  }
  return datei.hunks.flatMap(h =>
    [
      ...pruefungen(h, alleHinzu),
      ...ausnahmen(h, texte.neu, false),
      ...faelle(h, texte.alt, alleHinzu),
      ...zeitgrenzen(h),
    ].map(f => bereich({ ...f, h })),
  );
}

// --- PR-Text ----------------------------------------------------------------------------------------------------------

const PR_ZEILE = /^Test geändert:\s*(\S+):(\d+)\s*[–—-]\s*(\S.*)$/;

export function prZeilen(text) {
  return text
    .split(/\r?\n/)
    .map(z => PR_ZEILE.exec(z.trim()))
    .filter(Boolean)
    .map(([, datei, zeile, grund]) => ({ datei, zeile: Number(zeile), grund: grund.trim() }));
}

export const ungedeckt = (liste, zeilen) =>
  liste.filter(f => !zeilen.some(z => z.datei === f.datei && f.lo <= z.zeile && z.zeile <= f.hi));

// --- Selbsttest -------------------------------------------------------------------------------------------------------

/** Einzelner -U0-Hunk zwischen zwei Texten (gemeinsamer Anfang und Schluss weggelassen); leer, wenn gleich. */
function aender(pfad, alt, neu) {
  const a = alt.split('\n');
  const b = neu.split('\n');
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const weg = a.slice(p, a.length - s);
  const hin = b.slice(p, b.length - s);
  const kopf = (start, anzahl) => (anzahl === 0 ? `${start},0` : anzahl === 1 ? `${start}` : `${start},${anzahl}`);
  const altStart = weg.length ? p + 1 : p;
  const neuStart = hin.length ? p + 1 : p;
  return (
    `diff --git a/${pfad} b/${pfad}\n--- a/${pfad}\n+++ b/${pfad}\n@@ -${kopf(altStart, weg.length)} +${kopf(neuStart, hin.length)} @@\n` +
    [...weg.map(z => `-${z}`), ...hin.map(z => `+${z}`)].join('\n') +
    '\n'
  );
}

const T = 'tools/tests/x_test.py';
const arten = (alt, neu, pfad = T) => {
  const datei = parseDiff(aender(pfad, alt, neu)).get(pfad);
  return funde(pfad, datei, { alt, neu }).map(f => (pfad === 'validation_config.json' ? f.art : `${f.zeile} ${f.art}`));
};
const py = (...z) => z.join('\n') + '\n';
const FALL = py(
  'def test_a():',
  '    for c in CASES:',
  '        assert c.ok',
  '        assert c.x == 1',
  '',
  'def test_b():',
  '    return',
);

const TABELLE = [
  // Prüfungen
  ['gelöschtes assert', FALL, FALL.replace('        assert c.x == 1\n', ''), ['4 Prüfung gelöscht']],
  ['geändertes assert', FALL, FALL.replace('c.x == 1', 'True'), ['4 Prüfung geändert']],
  ['gelöschtes pytest.raises', py('with pytest.raises(ValueError):', '    f()'), py('f()'), ['1 Prüfung gelöscht']],
  ['gelöschtes self.assertEqual', py('self.assertEqual(a, b)', 'x = 1'), py('x = 1'), ['1 Prüfung gelöscht']],
  [
    'Black klammert umbrochenes assert',
    py('assert aaaa == bbbb, "msg"'),
    py('assert (', '    aaaa == bbbb', '), "msg"'),
    [],
  ],
  ['hinzugefügtes assert', FALL, FALL.replace('\n\ndef test_b', '\n        assert c.y\n\ndef test_b'), []],
  ['Kommentar statt assert', py('# assert x'), py('# assert y'), []],
  // Ausnahmen
  ['neues skip', py('def test_a():', '    pass'), py('@pytest.mark.skip', 'def test_a():', '    pass'), ['1 Fall ausgenommen (skip/xfail)']],
  ['neues skipif', py('x = 1'), py('x = 1', '@pytest.mark.skipif(WIN, reason="r")'), ['1 Fall ausgenommen (skip/xfail)']],
  ['neues xfail', py('x = 1'), py('x = 1', '@pytest.mark.xfail'), ['1 Fall ausgenommen (skip/xfail)']],
  ['neues pytest.skip(', py('def t():', '    f()'), py('def t():', '    pytest.skip("x")', '    f()'), ['1 Fall ausgenommen (skip/xfail)']],
  ['neues importorskip', py('x = 1'), py('x = 1', 'yaml = pytest.importorskip("yaml")'), ['1 Fall ausgenommen (skip/xfail)']],
  ['Erwähnung von skip im Kommentar', py('x = 1'), py('x = 1', '# pytest.skip( später'), []],
  ['continue in Fallschleife', FALL, FALL.replace('        assert c.ok\n', '        if not c.live: continue\n        assert c.ok\n'), ['2 Fall ausgenommen (continue/return)']],
  ['continue auf eigener Zeile', FALL, FALL.replace('        assert c.ok\n', '        if not c.live:\n            continue\n        assert c.ok\n'), ['2 Fall ausgenommen (continue/return)']],
  ['return außerhalb einer Schleife', FALL, FALL.replace('        assert c.x == 1\n', '        assert c.x == 1\n    if CI:\n        return\n'), []],
  ['return in anderer Funktion nach der Schleife', FALL, FALL.replace('def test_b():\n    return', 'def test_b():\n    if CI:\n        return'), []],
  // parametrize
  [
    'Eintrag aus parametrize entfernt',
    py('@pytest.mark.parametrize("a", [', '    1,', '    2,', '    3,', '])', 'def test(a): ...'),
    py('@pytest.mark.parametrize("a", [', '    1,', '    3,', '])', 'def test(a): ...'),
    ['3 Fall ausgenommen (parametrize)'],
  ],
  [
    'Eintrag zu parametrize hinzugefügt',
    py('@pytest.mark.parametrize("a", [', '    1,', '    2', '])', 'def test(a): ...'),
    py('@pytest.mark.parametrize("a", [', '    1,', '    2,', '    3,', '])', 'def test(a): ...'),
    [],
  ],
  ['Liste außerhalb von parametrize', py('CASES = [', '    1,', '    2,', ']'), py('CASES = [', '    1,', ']'), []],
  // Toleranzen und Zeitgrenzen
  [
    'approx-Toleranz höher',
    py('assert x == pytest.approx(1, rel=1e-6)'),
    py('assert x == pytest.approx(1, rel=1e-3)'),
    ['1 Prüfung geändert', '1 Toleranz/Zeitgrenze angehoben'],
  ],
  ['approx-Toleranz niedriger', py('x = approx(1, rel=1e-3)'), py('x = approx(1, rel=1e-6)'), []],
  ['abs-Toleranz höher', py('x = approx(1, abs=0.5)'), py('x = approx(1, abs=2)'), ['1 Toleranz/Zeitgrenze angehoben']],
  ['timeout höher', py('subprocess.run(c, timeout=30)'), py('subprocess.run(c, timeout=300)'), ['1 Toleranz/Zeitgrenze angehoben']],
  ['timeout als Marker höher', py('@pytest.mark.timeout(10)'), py('@pytest.mark.timeout(60)'), ['1 Toleranz/Zeitgrenze angehoben']],
  ['max_-Grenze höher', py('MAX_S = 1', 'max_seconds = 2'), py('MAX_S = 1', 'max_seconds = 20'), ['2 Toleranz/Zeitgrenze angehoben']],
  ['timeout niedriger', py('f(timeout=300)'), py('f(timeout=30)'), []],
  ['neue Zeitgrenze', py('x = 1'), py('x = 1', 'f(timeout=300)'), []],
  // Datei
  ['Windows-Zeilenenden', FALL.replace(/\n/g, '\r\n'), FALL.replace('        assert c.x == 1\n', '').replace(/\n/g, '\r\n'), ['4 Prüfung gelöscht']],
  ['conftest.py', py('x = 1'), py('x = 1', 'collect_ignore = ["a.py"]'), ['1 Fall ausgenommen (skip/xfail)'], 'tools/tests/content/conftest.py'],
];

const TOML = py('[project]', 'x = 1', '', '[tool.pytest.ini_options]', 'addopts = "-q"', 'timeout = 60', '', '[tool.black]', 'timeout = 1');
const TOML_FAELLE = [
  ['pytest-Option --deselect', TOML, TOML.replace('"-q"', '"-q --deselect a::b"'), ['5 Fall ausgenommen (pytest-Option)']],
  ['pytest-Zeitgrenze höher', TOML, TOML.replace('timeout = 60', 'timeout = 600'), ['6 Toleranz/Zeitgrenze angehoben']],
  ['Zeitgrenze in anderem Abschnitt', TOML, TOML.replace('timeout = 1', 'timeout = 100'), []],
  ['pytest-Option -q → -qq', TOML, TOML.replace('"-q"', '"-qq"'), []],
];

const KONF = (extra = '', uebrig = '') =>
  `{\n  "a": {\n    "exempt_paths": {\n      "x.md": "Grund"${extra}\n    },\n    "grenze": { "n": 1${uebrig} }\n  }\n}\n`;
const KONF_FAELLE = [
  [
    'neuer Schlüssel in exempt_paths',
    KONF(),
    KONF(',\n      "y.md": "Grund"'),
    ['Fall ausgenommen (validation_config.json, a/exempt_paths: "y.md")'],
  ],
  ['Schlüssel außerhalb einer Ausnahmeliste', KONF(), KONF('', ', "m": 2'), []],
  ['Ausnahme gelöscht', KONF(',\n      "y.md": "Grund"'), KONF(), []],
  ['Grund geändert', KONF(), KONF().replace('"Grund"', '"anderer Grund"'), []],
];

function konfigFaelle() {
  const k = pfad => (a, n) => funde(pfad, parseDiff(aender(pfad, a, n)).get(pfad), { alt: a, neu: n });
  for (const [name, alt, neu, soll] of KONF_FAELLE) assert.deepEqual(k('validation_config.json')(alt, neu).map(f => f.art), soll, name);
  const f = k('validation_config.json')(KONF(), KONF(',\n      "y.md": "Grund"'))[0];
  assert.equal(f.zeile, 5, 'Zeile im neuen Stand');
  const liste = konfig('{"p": {"pending_review": ["a"]}}', '{"p": {"pending_review": ["a", "b"]}, "q": {"skip_x": {"z": 1}}}');
  assert.deepEqual(
    liste.map(x => x.art),
    ['Fall ausgenommen (validation_config.json, p/pending_review: "b")', 'Fall ausgenommen (validation_config.json, q/skip_x: "z")'],
    'Liste und neuer Abschnitt',
  );
  assert.deepEqual(
    konfig('{"a": ', '{}').map(x => `${x.zeile} ${x.art.split(' (')[0]}`),
    ['1 Basis kein gültiges JSON'],
    'Basis kein JSON',
  );
  assert.throws(() => konfig('{}', '{"a": '), UngueltigesJson, 'neuer Stand kein JSON');
}

function dateiFaelle() {
  const geloescht = `diff --git a/${T} b/${T}\n--- a/${T}\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n`;
  assert.deepEqual(
    funde(T, parseDiff(geloescht).get(T), { alt: '', neu: '' }).map(f => `${f.zeile} ${f.art}`),
    ['1 Datei gelöscht'],
    'gelöschte Testdatei',
  );
  const status = umfang(
    [
      'A\ttools/tests/neu_test.py',
      'M\ttools/tests/a_test.py',
      'D\ttools/tests/sub/b_test.py',
      'M\ttools/tests/sub/conftest.py',
      'M\ttools/tests/_staged_integration_gate.py',
      'M\ttools/validation/validate_x.py',
      'M\tpyproject.toml',
      'M\tvalidation_config.json',
    ].join('\n'),
  );
  assert.deepEqual(
    status.map(s => s.pfad),
    ['tools/tests/a_test.py', 'tools/tests/sub/b_test.py', 'tools/tests/sub/conftest.py', 'pyproject.toml', 'validation_config.json'],
    'Datei neu im PR zählt nicht, Nicht-Tests nicht',
  );
}

function prFaelle() {
  const text =
    'Text\r\nTest geändert: tools/tests/a_test.py:231 – Doppelt\r\nTest geändert: a/b.py:4 - Grund\nTest geändert: a/b.py:5 –\nTest geändert: a/b.py:6 – \n';
  const soll = [
    { datei: 'tools/tests/a_test.py', zeile: 231, grund: 'Doppelt' },
    { datei: 'a/b.py', zeile: 4, grund: 'Grund' },
  ];
  assert.deepEqual(prZeilen(text), soll, 'Gedankenstrich, Bindestrich, CRLF, Zeile ohne Grund');
  const zwei = [
    { datei: 'a.py', lo: 3, hi: 5 },
    { datei: 'a.py', lo: 9, hi: 9 },
  ];
  assert.equal(ungedeckt(zwei, [{ datei: 'a.py', zeile: 4, grund: 'x' }]).length, 1, 'zwei Funde brauchen zwei Zeilen');
  assert.equal(ungedeckt(zwei, [{ datei: 'b.py', zeile: 4, grund: 'x' }]).length, 2, 'andere Datei deckt nicht');
}

function selbsttest() {
  for (const [name, alt, neu, soll, pfad] of TABELLE) assert.deepEqual(arten(alt, neu, pfad), soll, name);
  for (const [name, alt, neu, soll] of TOML_FAELLE) assert.deepEqual(arten(alt, neu, 'pyproject.toml'), soll, name);
  const verschoben = py('assert a', 'x = 1', 'y = 2');
  const dif = `diff --git a/${T} b/${T}\n--- a/${T}\n+++ b/${T}\n@@ -1 +0,0 @@\n-assert a\n@@ -3,0 +3 @@\n+assert a\n`;
  assert.deepEqual(funde(T, parseDiff(dif).get(T), { alt: verschoben, neu: verschoben }), [], 'verschobenes assert');
  konfigFaelle();
  dateiFaelle();
  prFaelle();
  const n = TABELLE.length + TOML_FAELLE.length + KONF_FAELLE.length;
  console.log(`Wächter Selbsttest: ${n} Diff-Fälle und die Verschiebungs-, Konfig-, Datei- und PR-Zeilen-Fälle grün`);
}

// --- Lauf -------------------------------------------------------------------------------------------------------------

const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 512 << 20 });

function lauf(basis, prNummer, textDatei) {
  const dateien = umfang(git(['diff', '--name-status', '--no-renames', basis, 'HEAD']));
  if (!dateien.length) return console.log('Wächter: keine bestehende Testdatei geändert.');
  const diff = parseDiff(
    git(['diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', basis, 'HEAD', '--', ...dateien.map(d => d.pfad)]),
  );
  const liste = dateien.flatMap(({ art, pfad }) =>
    funde(pfad, diff.get(pfad) ?? { hunks: [] }, {
      alt: git(['show', `${basis}:${pfad}`]),
      neu: art === 'D' ? '' : git(['show', `HEAD:${pfad}`]),
    }),
  );
  if (!liste.length) return console.log(`Wächter: ${dateien.length} Datei(en) im Umfang geändert, nichts geschwächt.`);
  const text = textDatei
    ? readFileSync(textDatei, 'utf8')
    : execFileSync(
        'gh',
        [
          'pr',
          'view',
          prNummer,
          ...(process.env.GITHUB_REPOSITORY ? ['--repo', process.env.GITHUB_REPOSITORY] : []),
          '--json',
          'body',
          '--jq',
          '.body',
        ],
        { encoding: 'utf8' },
      );
  const offen = ungedeckt(liste, prZeilen(text));
  if (!offen.length)
    return console.log(`Wächter: ${liste.length} Fund(e), alle mit Zeile „Test geändert:“ im PR-Text.`);
  for (const f of offen) console.log(`ROT ${f.datei}:${f.zeile} – ${f.art}`);
  console.log(`Wächter: ${offen.length} Fund(e) ohne Zeile. Im PR-Text je Fund: Test geändert: <Datei:Zeile> – <Grund>`);
  process.exitCode = 1;
}

const a = process.argv.slice(2);
const wert = name => a[a.indexOf(name) + 1];
if (a.includes('--selbsttest')) selbsttest();
else if (a.includes('--basis') && (a.includes('--pr') || a.includes('--text'))) {
  try {
    lauf(wert('--basis'), wert('--pr'), a.includes('--text') ? wert('--text') : null);
  } catch (fehler) {
    if (!(fehler instanceof UngueltigesJson)) throw fehler;
    console.log(`ROT ${fehler.message}`);
    process.exitCode = 1;
  }
}
else throw new Error('node tools/pc1/waechter.mjs --selbsttest | --basis <ref> (--pr <nr> | --text <datei>)');
