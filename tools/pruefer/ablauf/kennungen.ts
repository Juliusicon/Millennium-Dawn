import { existsSync } from 'node:fs';
import { dateien, lies, liesLokalisierung, parse, type Knoten } from '@gameslop/paradox';
import { ohneKommentare } from './text.ts';
import { OBERFLAECHEN_ARTEN } from './arten/oberflaeche.ts';
import { lokalisierungSkript, SKRIPT_ARTEN } from './arten/skript.ts';

export type Fehler = 'fehlt' | 'doppelt' | 'unbenutzt';

export interface Fund {
  art: string;
  /** Missing (used, never defined), duplicate (defined twice) or unused (defined, never used). */
  fehler: Fehler;
  kennung: string;
  datei: string;
  zeile: number;
  /** What the log shows: the identifier and, for a tag, the file it points to. */
  was: string;
}

export interface Lesung {
  /** Parsed script files (`common/`, `events/`, `history/`) by path. */
  skripte: ReadonlyMap<string, readonly Knoten[]>;
  /** Raw text of the files in `skripte`. */
  texte: ReadonlyMap<string, string>;
  /** Raw text of the English localisation (.yml), the interface (.gui, .gfx) and the entity files (.asset) by path. */
  oberflaeche: ReadonlyMap<string, string>;
  /** Raw text of the Lua files in `common/defines` by path. */
  defines: ReadonlyMap<string, string>;
  /** Text of a file in `texte` or `oberflaeche` without `#` comments, read once. */
  bereinigt(datei: string): string;
  /** Paths of all `common/**.txt`, lower-case: the game reads them on a case-insensitive file system. */
  commonDateien: ReadonlySet<string>;
  /** Keys of `localisation/english`. */
  lokalisierung: ReadonlySet<string>;
}

export interface Kennungsart {
  art: string;
  pruefe(lesung: Lesung): Fund[];
}

const SKRIPTORDNER = ['common', 'events', 'history'];
const ANGRENZUNGEN = 'map/adjacency_rules.txt';
const EREIGNIS_ARTEN = new Set([
  'country_event',
  'news_event',
  'state_event',
  'unit_leader_event',
  'operative_leader_event',
]);

/** Reads the mod once for all kinds of identifiers. */
export function lese(wurzel: string): Lesung {
  const skripte = new Map<string, readonly Knoten[]>();
  const texte = new Map<string, string>();
  const einlesen = (datei: string): void => {
    const text = lies(wurzel, datei);
    texte.set(datei, text);
    skripte.set(datei, parse(text).knoten);
  };
  for (const datei of dateien(wurzel, SKRIPTORDNER, ['.txt', '.gui', '.gfx'])) einlesen(datei);
  if (existsSync(`${wurzel}/${ANGRENZUNGEN}`)) einlesen(ANGRENZUNGEN);

  const oberflaeche = new Map<string, string>();
  for (const datei of dateien(wurzel, ['interface'], ['.gui', '.gfx'])) oberflaeche.set(datei, lies(wurzel, datei));
  for (const datei of dateien(wurzel, ['gfx/entities', 'gfx/models'], ['.asset', '.gfx'])) oberflaeche.set(datei, lies(wurzel, datei));
  const lokalisierung = new Set<string>();
  for (const datei of dateien(wurzel, ['localisation/english'], ['.yml'])) {
    const text = lies(wurzel, datei);
    oberflaeche.set(datei, text);
    for (const eintrag of liesLokalisierung(text).eintraege) lokalisierung.add(eintrag.schluessel);
  }
  const defines = new Map<string, string>();
  for (const datei of dateien(wurzel, ['common/defines'], ['.lua'])) defines.set(datei, lies(wurzel, datei));
  const bereinigt = new Map<string, string>();
  return {
    skripte,
    texte,
    oberflaeche,
    defines,
    bereinigt(datei) {
      let text = bereinigt.get(datei);
      if (text === undefined) {
        text = ohneKommentare(texte.get(datei) ?? oberflaeche.get(datei) ?? '');
        bereinigt.set(datei, text);
      }
      return text;
    },
    commonDateien: new Set(dateien(wurzel, ['common'], ['.txt']).map(d => d.toLowerCase())),
    lokalisierung,
  };
}

const kinder = (knoten: Knoten): readonly Knoten[] => (typeof knoten.wert === 'string' ? [] : knoten.wert);
const text = (knoten: Knoten | undefined): string | undefined =>
  typeof knoten?.wert === 'string' ? knoten.wert : undefined;
const wert = (knoten: Knoten, schluessel: string): string | undefined =>
  text(kinder(knoten).find(k => k.schluessel === schluessel));
const istKennung = (s: string): boolean => s !== '' && !/[@[$\s]/.test(s);

/** Event definitions: the top-level event nodes of `events/*.txt`. */
function ereignisse(lesung: Lesung): { datei: string; knoten: Knoten }[] {
  const liste: { datei: string; knoten: Knoten }[] = [];
  for (const [datei, knoten] of lesung.skripte)
    if (datei.startsWith('events/'))
      for (const k of knoten)
        if (EREIGNIS_ARTEN.has(k.schluessel) && typeof k.wert !== 'string') liste.push({ datei, knoten: k });
  return liste;
}

const tagDatei: Kennungsart = {
  art: 'tag-datei',
  pruefe(lesung) {
    const funde: Fund[] = [];
    for (const [datei, knoten] of lesung.skripte)
      if (datei.startsWith('common/country_tags/'))
        for (const k of knoten)
          if (
            typeof k.wert === 'string' &&
            k.op === '=' &&
            /^[A-Z0-9]{3}$/.test(k.schluessel) &&
            !lesung.commonDateien.has(`common/${k.wert}`.toLowerCase())
          )
            funde.push({
              art: this.art,
              fehler: 'fehlt',
              kennung: k.schluessel,
              datei,
              zeile: k.zeile,
              was: `${k.schluessel} -> ${k.wert}`,
            });
    return funde;
  },
};

const ereignisAufruf: Kennungsart = {
  art: 'ereignis',
  pruefe(lesung) {
    const definiert = new Set<string>();
    for (const { knoten } of ereignisse(lesung)) {
      const id = wert(knoten, 'id');
      if (id !== undefined) definiert.add(id);
    }
    const funde: Fund[] = [];
    const besuche = (datei: string, knoten: readonly Knoten[]): void => {
      for (const k of knoten) {
        if (EREIGNIS_ARTEN.has(k.schluessel)) {
          const id = typeof k.wert === 'string' ? k.wert : wert(k, 'id');
          if (id !== undefined && istKennung(id) && !definiert.has(id))
            funde.push({ art: this.art,
              fehler: 'fehlt', kennung: id, datei, zeile: k.zeile, was: id });
        }
        besuche(datei, kinder(k));
      }
    };
    for (const [datei, knoten] of lesung.skripte) {
      if (!datei.startsWith('events/')) besuche(datei, knoten);
      else for (const k of knoten) besuche(datei, EREIGNIS_ARTEN.has(k.schluessel) ? kinder(k) : [k]);
    }
    return funde;
  },
};

const ereignisText: Kennungsart = {
  art: 'lokalisierung',
  pruefe(lesung) {
    const funde: Fund[] = [];
    const pruefe = (datei: string, schluessel: string | undefined, zeile: number): void => {
      if (schluessel !== undefined && istKennung(schluessel) && !lesung.lokalisierung.has(schluessel))
        funde.push({ art: this.art,
              fehler: 'fehlt', kennung: schluessel, datei, zeile, was: schluessel });
    };
    for (const { datei, knoten } of ereignisse(lesung)) {
      if (wert(knoten, 'hidden') === 'yes') continue;
      for (const k of kinder(knoten)) {
        if (k.schluessel === 'title' || k.schluessel === 'desc')
          if (typeof k.wert === 'string') pruefe(datei, k.wert, k.zeile);
          else for (const t of kinder(k)) if (t.schluessel === 'text') pruefe(datei, text(t), t.zeile);
        if (k.schluessel === 'option') pruefe(datei, wert(k, 'name'), k.zeile);
      }
    }
    return [...funde, ...lokalisierungSkript(lesung)];
  },
};

export const ARTEN: readonly Kennungsart[] = [tagDatei, ereignisAufruf, ereignisText, ...SKRIPT_ARTEN, ...OBERFLAECHEN_ARTEN];

/** The entry of a finding in the state of its kind: a missing identifier stands for itself. */
export const eintrag = (fund: Fund): string => (fund.fehler === 'fehlt' ? fund.kennung : `${fund.kennung} [${fund.fehler}]`);

/** Unresolved identifiers of all kinds, sorted by kind, identifier and file. */
export function unaufgeloest(lesung: Lesung): Fund[] {
  const vergleich = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return ARTEN.flatMap(art => art.pruefe(lesung)).sort(
    (a, b) => vergleich(a.art, b.art) || vergleich(a.kennung, b.kennung) || vergleich(a.datei, b.datei),
  );
}
