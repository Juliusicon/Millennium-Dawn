import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, win32 } from 'node:path';
import { re, sortiert, strip, vergleiche } from '../../pruefer/py.ts';
import { ohneKommentar, ohneKommentare } from '../../pruefer/quellen.ts';

/** Text as Python's `open(path, encoding="utf-8-sig", errors="replace").read()` returns it: BOM dropped, newlines translated. */
export function liesRoh(pfad: string): string {
  return readFileSync(pfad, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
}

const ANFUEHRUNG = /(?<!\\)"/g;
const NAECHSTE_ANFUEHRUNG = /(?<!\\)"/g;

/** Blanks the interior of every double-quoted string; quotes, length and newlines stay so offsets keep their meaning. */
export function ohneTexte(text: string): string {
  if (!text.includes('"')) return text;
  const quotes = [...text.matchAll(ANFUEHRUNG)].map(m => m.index);
  quotes.push(text.length);
  let aus = '';
  let fertig = 0;
  for (let i = 0; i + 1 < quotes.length; i += 2) {
    const auf = quotes[i] ?? 0;
    const zu = quotes[i + 1] ?? text.length;
    aus += text.slice(fertig, auf + 1) + text.slice(auf + 1, zu).replace(/[^\n]/g, ' ');
    fertig = zu;
  }
  return aus + text.slice(fertig);
}

/** A mod file with comments neutralised and, unless `mitTexten`, quoted strings blanked; offsets and lines are kept. */
export function liesSkript(pfad: string, mitTexten = false): string {
  const text = ohneKommentare(liesRoh(pfad));
  return mitTexten ? text : ohneTexte(text);
}

/** A line as the parser sees it: no comment, no quoted text. */
export const codeDerZeile = (zeile: string): string => ohneTexte(ohneKommentar(zeile));

const KLAMMER_ODER_TEXT = /["{}]/g;

/** Index of the `}` matching the `{` at `auf`, or -1 when the braces never balance; braces inside strings do not count. */
export function passendeKlammer(text: string, auf: number): number {
  let tiefe = 0;
  let imText = false;
  KLAMMER_ODER_TEXT.lastIndex = Math.max(auf, 0);
  for (let m = KLAMMER_ODER_TEXT.exec(text); m !== null; m = KLAMMER_ODER_TEXT.exec(text)) {
    const i = m.index;
    const c = m[0];
    const davor = i > 0 ? text[i - 1] : text[text.length - 1];
    if (c === '"' && davor !== '\\') imText = !imText;
    else if (!imText) {
      if (c === '{') tiefe++;
      else if (c === '}' && --tiefe === 0) return i;
    }
  }
  return -1;
}

/** One `key = …` at depth zero: either a scalar or the body of a block. */
export type Aussage = readonly [schluessel: string, wert: string | null, block: string | null];

const AUSSAGE = re(String.raw`([A-Za-z_][A-Za-z0-9_.:@]*)\s*(>=|<=|==|=|>|<)`);
const LEER = ' \t\r\n';

/** Every `key = …` at depth zero of `body`, as iter_statements of shared_utils.py yields them. */
export function* aussagen(body: string): Generator<Aussage> {
  let i = 0;
  const n = body.length;
  while (i < n) {
    const c = body[i] ?? '';
    if (c === '{' || c === '}') {
      i++;
      continue;
    }
    const m = AUSSAGE.match(body, i);
    if (m === null) {
      i++;
      continue;
    }
    const schluessel = m.g(1);
    let cursor = m.end();
    while (cursor < n && LEER.includes(body[cursor] ?? 'x')) cursor++;
    if (body[cursor] === '{') {
      const zu = passendeKlammer(body, cursor);
      if (zu === -1) return;
      yield [schluessel, null, body.slice(cursor + 1, zu)];
      i = zu + 1;
      continue;
    }
    if (body[cursor] === '"') {
      NAECHSTE_ANFUEHRUNG.lastIndex = cursor + 1;
      const schluss = NAECHSTE_ANFUEHRUNG.exec(body);
      if (schluss === null) return;
      yield [schluessel, body.slice(cursor + 1, schluss.index), null];
      i = schluss.index + 1;
      continue;
    }
    let stopp = cursor;
    while (stopp < n && !' \t\r\n{}'.includes(body[stopp] ?? ' ')) stopp++;
    yield [schluessel, body.slice(cursor, stopp), null];
    i = stopp;
  }
}

/** 1-based line of `offset` in `text`. */
export function zeileVon(text: string, offset: number): number {
  let n = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < offset; i = text.indexOf('\n', i + 1)) n++;
  return n;
}

const FOKUS_START = re(String.raw`^[ \t]*(focus|shared_focus|joint_focus)\s*=\s*\{`, { multiline: true });
const FOKUS_ID = re(String.raw`^[ \t]*id\s*=\s*(\S+)`, { multiline: true });

/** One focus block of a focus tree file. */
export interface FokusBlock {
  id: string;
  art: string;
  zeile: number;
  body: string;
}

/** Every focus with an `id` in a focus tree file, in file order. */
export function* fokusBloecke(text: string): Generator<FokusBlock> {
  let pos = 0;
  for (;;) {
    const m = FOKUS_START.search(text, pos);
    if (m === null) return;
    const auf = text.indexOf('{', m.start());
    const zu = passendeKlammer(text, auf);
    if (zu === -1) return;
    const body = text.slice(auf + 1, zu);
    pos = zu + 1;
    const id = FOKUS_ID.search(body);
    if (id !== null) yield { id: id.g(1), art: m.g(1), zeile: zeileVon(text, m.start()), body };
  }
}

/** `os.path.join` of Python on Windows for the relative pieces these tools join. */
export function pfad(basis: string, ...teile: string[]): string {
  return teile.reduce((a, t) => (a === '' || /[\\/:]$/.test(a) ? a + t : `${a}${win32.sep}${t}`), basis);
}

/** Python's `os.path.isfile`. */
export const istDatei = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Files directly in `ordner` whose name ends in `endung` (without case on Windows), hidden names skipped, sorted. */
export function dateienIn(ordner: string, endung = '.txt'): string[] {
  let namen: string[];
  try {
    namen = readdirSync(ordner);
  } catch {
    return [];
  }
  const ende = endung.toLowerCase();
  return sortiert(
    namen
      .filter(n => !n.startsWith('.') && n.toLowerCase().endsWith(ende))
      .map(n => pfad(ordner, n))
      .filter(istDatei),
  );
}

/** Python's `str.find(sub, start)`, where a negative start counts from the end. */
export function finde(text: string, teil: string, start = 0): number {
  return text.indexOf(teil, start < 0 ? Math.max(text.length + start, 0) : start);
}

/** Python's `str.rfind(sub, 0, end)`: the last occurrence that ends at or before `ende`. */
export function findeRueckwaerts(text: string, teil: string, ende: number): number {
  const grenze = (ende < 0 ? text.length + ende : ende) - teil.length;
  return grenze < 0 ? -1 : text.lastIndexOf(teil, grenze);
}

/**
 * The focus tree file of `tag`: the one file whose head names the country, else the file with the most `TAG_` focus
 * ids. Throws {@link KeinFokus} when no file has any.
 */
export function fokusDatei(mod: string, tag: string): string {
  const ordner = pfad(mod, 'common', 'national_focus');
  const land = re(String.raw`(original_tag|tag)\s*=\s*${tag}\b`);
  const treffer = dateienIn(ordner).filter(datei => {
    const text = liesSkript(datei);
    const ende = text.includes('focus') ? finde(text, 'focus', 200) : 4000;
    const kopf = text.slice(0, ende < 0 ? Math.max(text.length + ende, 0) : ende);
    return land.search(kopf.slice(0, 4000)) !== null;
  });
  if (treffer.length === 1) return treffer[0] ?? '';
  const idZeile = re(String.raw`^[ \t]*id\s*=\s*${tag}_`, { multiline: true });
  const gezaehlt: [number, string][] = [];
  for (const datei of dateienIn(ordner)) {
    const n = idZeile.alle(liesRoh(datei)).length;
    if (n > 0) gezaehlt.push([n, datei]);
  }
  if (gezaehlt.length === 0) throw new KeinFokus(`no focus file found for tag ${tag}`);
  gezaehlt.sort((a, b) => b[0] - a[0] || vergleiche(b[1], a[1]));
  return gezaehlt[0]?.[1] ?? '';
}

/** No focus tree file belongs to the tag; the message is what the tool prints before it exits with 1. */
export class KeinFokus extends Error {}

/** The file name of a path, Windows or POSIX separators. */
export const dateiname = (p: string): string => basename(p.replaceAll('\\', '/'));

const LEERLAUF = re(String.raw`\s+`);

/** Collapses every whitespace run to one space and trims, as `" ".join(s.split())`. */
export const einzeilig = (s: string): string => LEERLAUF.sub(' ', strip(s));
