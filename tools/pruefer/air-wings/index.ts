import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Befund, Lauf, Pruefer } from '../befund.ts';
import { pyFloat, pyInt, re, vergleiche } from '../py.ts';
import { listeDateien, relativ } from '../quellen.ts';

const UNITS_DIR = 'history/units';
const DEFS_DIR = 'common/units';
export const MAX_WING_SIZE = 100;
const CARRIER_PREFIX = 'cv_';
const REPORT_FILES = 10;

const AIR_WINGS_RE = re(String.raw`^air_wings\s*=\s*\{`);
const LOCATION_RE = re(String.raw`^\s*(\d+)\s*=\s*\{`);
const WING_RE = re(String.raw`^\s*(\w+)\s*=\s*\{([^{}]*)\}`);
const ATTR_RE = re(String.raw`(\w+)\s*=\s*("[^"]*"|[^\s"]+)`);
const NAME_RE = re(String.raw`^\s*name\s*=`);
const EXPERIENCE_RE = re(String.raw`^\s*start_experience_factor\s*=\s*([^\s#]+)`);
const AMOUNT_RE = re(String.raw`(\bamount\s*=\s*)\d+`);
const WING_SIZE_RE = re(String.raw`^[^#]*\bland_air_wing_size\s*=\s*(\d+)`, { multiline: true });
const STRING_RE = re(String.raw`"[^"]*"`);

/** One starting wing of an `air_wings` block; `followers` are its name and experience lines. */
export interface Wing {
  line: number;
  province: string;
  kind: string;
  amount: number;
  attrs: readonly (readonly [string, string])[];
  experience: number | null;
  followers: number[];
}

const istTraeger = (w: Wing): boolean => w.kind.startsWith(CARRIER_PREFIX);
const schluessel = (w: Wing): string => JSON.stringify([w.province, w.kind, w.attrs, w.experience]);
function summenSchluessel(w: Wing): string {
  const attrs = new Map(w.attrs);
  return JSON.stringify([attrs.get('owner') ?? '', w.kind, attrs.get('version_name') ?? '', w.experience]);
}

function code(zeile: string): string {
  const ohneText = STRING_RE.sub('""', zeile);
  const raute = ohneText.indexOf('#');
  return raute < 0 ? ohneText : ohneText.slice(0, raute);
}

const zaehle = (text: string, zeichen: string): number => text.split(zeichen).length - 1;

/** Wings of every top-level `air_wings` block, in file order. */
export function parseWings(zeilen: readonly string[]): Wing[] {
  const wings: Wing[] = [];
  let tiefe = 0;
  let provinz = '';
  let aktuell: Wing | null = null;
  zeilen.forEach((roh, i) => {
    const zeile = roh.replace(/\r+$/, '');
    if (tiefe === 0) {
      if (!AIR_WINGS_RE.match(zeile)) return;
    } else if (tiefe === 1) {
      const ort = LOCATION_RE.match(zeile);
      if (ort) {
        provinz = ort.g(1);
        aktuell = null;
      }
    } else if (tiefe === 2) {
      const wing = WING_RE.match(zeile);
      const attrs = new Map<string, string>();
      if (wing) for (const t of ATTR_RE.finditer(wing.g(2))) attrs.set(t.g(1), t.g(2));
      const menge = attrs.get('amount');
      if (wing && menge !== undefined) {
        attrs.delete('amount');
        aktuell = {
          line: i,
          province: provinz,
          kind: wing.g(1),
          amount: pyInt(menge),
          attrs: [...attrs].sort(([a, x], [b, y]) => vergleiche(a, b) || vergleiche(x, y)),
          experience: null,
          followers: [],
        };
        wings.push(aktuell);
      } else if (aktuell && NAME_RE.match(zeile)) aktuell.followers.push(i);
      else if (aktuell) {
        const erfahrung = EXPERIENCE_RE.match(zeile);
        if (erfahrung) {
          const wert = pyFloat(erfahrung.g(1));
          if (wert === null) throw new Error(`could not convert string to float: '${erfahrung.g(1)}'`);
          aktuell.experience = wert;
          aktuell.followers.push(i);
        }
      }
    }
    const c = code(zeile);
    tiefe += zaehle(c, '{') - zaehle(c, '}');
  });
  return wings;
}

/** Interchangeable wings of one file, carriers left out, in first-seen order. */
export function mergeGroups(wings: readonly Wing[]): Wing[][] {
  const gruppen = new Map<string, Wing[]>();
  for (const w of wings) {
    if (istTraeger(w)) continue;
    const k = schluessel(w);
    const gruppe = gruppen.get(k);
    if (gruppe === undefined) gruppen.set(k, [w]);
    else gruppe.push(w);
  }
  return [...gruppen.values()];
}

const summe = (gruppe: readonly Wing[]): number => gruppe.reduce((s, w) => s + w.amount, 0);
const wingsAfterMerge = (gruppe: readonly Wing[]): number => Math.ceil(summe(gruppe) / MAX_WING_SIZE);
const foldable = (gruppe: readonly Wing[]): boolean => gruppe.every(w => w.amount <= MAX_WING_SIZE);
const mergeable = (gruppe: readonly Wing[]): boolean => foldable(gruppe) && wingsAfterMerge(gruppe) < gruppe.length;

/** `zeilen` with every group refilled to full wings, the surplus wings gone. */
export function mergeLines(zeilen: readonly string[], wings: readonly Wing[]): string[] {
  const weg = new Set<number>();
  const mengen = new Map<number, number>();
  for (const gruppe of mergeGroups(wings)) {
    if (!foldable(gruppe)) continue;
    let rest = summe(gruppe);
    const bleiben = wingsAfterMerge(gruppe);
    gruppe.forEach((wing, n) => {
      if (n < bleiben) {
        const menge = Math.min(rest, MAX_WING_SIZE);
        mengen.set(wing.line, menge);
        rest -= menge;
      } else {
        weg.add(wing.line);
        for (const f of wing.followers) weg.add(f);
      }
    });
  }
  return zeilen.flatMap((zeile, i) => {
    if (weg.has(i)) return [];
    const menge = mengen.get(i);
    if (menge === undefined) return [zeile];
    const m = AMOUNT_RE.search(zeile);
    return [m === null ? zeile : `${zeile.slice(0, m.start())}${m.g(1)}${String(menge)}${zeile.slice(m.end())}`];
  });
}

export const splitLines = (text: string): string[] => text.split('\n');

/** Aircraft per (owner, type, variant, experience). */
export function totals(wings: readonly Wing[]): Map<string, number> {
  const ergebnis = new Map<string, number>();
  for (const w of wings) {
    const k = summenSchluessel(w);
    ergebnis.set(k, (ergebnis.get(k) ?? 0) + w.amount);
  }
  return ergebnis;
}

const gleicheSummen = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean =>
  a.size === b.size && [...a].every(([k, n]) => b.get(k) === n);

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function liesStreng(pfad: string): string | null {
  try {
    return UTF8.decode(readFileSync(pfad));
  } catch {
    return null;
  }
}

type Datei = { zeilen: string[]; wings: Wing[] };

const fehler = (category: string, message: string, file = '', line = 0): Befund => ({
  severity: 'error',
  category,
  message,
  file,
  line,
});

function berichteSummen(dateien: ReadonlyMap<string, Datei>, lauf: Lauf): Befund[] {
  const befunde: Befund[] = [];
  const alle = [...dateien.values()].flatMap(d => d.wings);
  const traeger = alle.filter(istTraeger).length;
  const gruppen = [...dateien.values()].flatMap(d => mergeGroups(d.wings));
  const offen = gruppen.filter(mergeable);
  const danach = traeger + gruppen.reduce((s, g) => s + (mergeable(g) ? wingsAfterMerge(g) : g.length), 0);
  for (const [rel, { wings }] of dateien)
    for (const w of wings)
      if (w.amount > MAX_WING_SIZE && !istTraeger(w))
        befunde.push(
          fehler(
            'wing-too-large',
            `${w.kind} wing has ${w.amount} aircraft, the limit is ${MAX_WING_SIZE}`,
            rel,
            w.line + 1,
          ),
        );
  lauf.log.push(
    `  ${dateien.size} files | ${alle.length} wings | ${summe(alle)} aircraft | ${traeger} carrier wings`,
    `  ${offen.length} mergeable groups | ${alle.length} -> ${danach} wings after merging all`,
  );
  const reihen = [...dateien].sort(([, a], [, b]) => b.wings.length - a.wings.length);
  for (const [rel, { zeilen, wings }] of reihen.slice(0, REPORT_FILES))
    lauf.log.push(`  ${basename(rel)}: ${wings.length} -> ${parseWings(mergeLines(zeilen, wings)).length} wings`);
  return befunde;
}

function berichteGroessen(mod: string, lauf: Lauf): void {
  const groessen = new Map<number, number>();
  for (const pfad of listeDateien(join(mod, DEFS_DIR), ['.txt'], false)) {
    const text = liesStreng(pfad)?.replace(/\r\n?/g, '\n');
    if (text === undefined) continue;
    for (const n of WING_SIZE_RE.alle(text)) {
      const groesse = pyInt(n);
      groessen.set(groesse, (groessen.get(groesse) ?? 0) + 1);
    }
  }
  const liste = [...groessen]
    .sort(([a, x], [b, y]) => b - a || y - x)
    .map(([s, n]) => `${s} x${n}`)
    .join(', ');
  lauf.log.push(`  land_air_wing_size: ${liste}`);
}

function wendeFixAn(mod: string, dateien: ReadonlyMap<string, Datei>, lauf: Lauf): Befund[] {
  if (lauf.fixTags.length === 0) return [fehler('fix', '--fix needs --fix-tags, e.g. --fix-tags SOV,USA')];
  const befunde: Befund[] = [];
  const praefixe = lauf.fixTags.map(t => `${t}_`);
  const neu = new Map<string, string[]>();
  for (const [rel, { zeilen, wings }] of dateien) {
    if (!praefixe.some(p => basename(rel).startsWith(p))) continue;
    const gemerged = mergeLines(zeilen, wings);
    const nachher = parseWings(gemerged);
    const vor = totals(wings);
    const nach = totals(nachher);
    const zahl = (m: ReadonlyMap<string, number>): number => [...m.values()].reduce((s, n) => s + n, 0);
    lauf.log.push(
      `  ${basename(rel)}: ${wings.length} -> ${nachher.length} wings, ${zahl(vor)} = ${zahl(nach)} aircraft`,
    );
    if (!gleicheSummen(vor, nach))
      befunde.push(fehler('fix-totals', 'aircraft totals differ after merging, nothing written', rel));
    neu.set(rel, gemerged);
  }
  if (befunde.length > 0) return befunde;
  for (const [rel, gemerged] of neu) writeFileSync(join(mod, rel), gemerged.join('\n'), 'utf8');
  return befunde;
}

/** Report and merge the starting air wings in history/units/*.txt (validate_air_wings.py). */
export const airWings: Pruefer = {
  titel: 'AIR WINGS',
  pruefe(mod: string, lauf: Lauf): Befund[] {
    const dateien = new Map<string, Datei>();
    for (const pfad of listeDateien(join(mod, UNITS_DIR), ['.txt'], false)) {
      const text = liesStreng(pfad);
      if (text === null) continue;
      const zeilen = splitLines(text);
      const wings = parseWings(zeilen);
      if (wings.length > 0) dateien.set(relativ(mod, pfad), { zeilen, wings });
    }
    const befunde = berichteSummen(dateien, lauf);
    berichteGroessen(mod, lauf);
    if (lauf.fix) befunde.push(...wendeFixAn(mod, dateien, lauf));
    return befunde;
  },
};
