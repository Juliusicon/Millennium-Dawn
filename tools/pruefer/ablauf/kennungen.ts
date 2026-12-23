import { dateien, lies, liesLokalisierung, parseAlle, type Knoten } from '@gameslop/paradox';

export interface Fund {
  art: string;
  kennung: string;
  datei: string;
  zeile: number;
  /** What the log shows: the identifier and, for a tag, the file it points to. */
  was: string;
}

export interface Lesung {
  /** Parsed script files (`common/`, `events/`, `history/`) by path. */
  skripte: ReadonlyMap<string, readonly Knoten[]>;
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
  for (const { datei, baum } of parseAlle(wurzel, SKRIPTORDNER)) skripte.set(datei, baum.knoten);
  const lokalisierung = new Set<string>();
  for (const datei of dateien(wurzel, ['localisation/english'], ['.yml']))
    for (const eintrag of liesLokalisierung(lies(wurzel, datei)).eintraege) lokalisierung.add(eintrag.schluessel);
  return {
    skripte,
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
            funde.push({ art: this.art, kennung: id, datei, zeile: k.zeile, was: id });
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
        funde.push({ art: this.art, kennung: schluessel, datei, zeile, was: schluessel });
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
    return funde;
  },
};

export const ARTEN: readonly Kennungsart[] = [tagDatei, ereignisAufruf, ereignisText];

/** Unresolved identifiers of all kinds, sorted by kind, identifier and file. */
export function unaufgeloest(lesung: Lesung): Fund[] {
  const vergleich = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return ARTEN.flatMap(art => art.pruefe(lesung)).sort(
    (a, b) => vergleich(a.art, b.art) || vergleich(a.kennung, b.kennung) || vergleich(a.datei, b.datei),
  );
}
