import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zaehle } from '../../pruefer/py.ts';

/** The checkout that holds this `tools/` directory, with symlinks resolved. */
export const WURZEL = dirname(dirname(dirname(dirname(realpathSync.native(fileURLToPath(import.meta.url))))));

const BOM = String.fromCharCode(0xfeff);
const ohneBom = (text: string): string => (text.startsWith(BOM) ? text.slice(1) : text);

/** `Path.read_text(encoding="utf-8-sig", errors="replace")`: BOM dropped, every `\r\n` and `\r` read as `\n`. */
export const liesText = (pfad: string): string => ohneBom(readFileSync(pfad, 'utf8')).replace(/\r\n?/g, '\n');

/** `open(path, encoding="utf-8-sig", newline="")`: BOM dropped, line ends kept; malformed UTF-8 throws. */
export const liesRoh = (pfad: string): string =>
  ohneBom(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(pfad)));

/** The 1-based line of `offset` in `text`. */
export const zeileVon = (text: string, offset: number): number => zaehle(text, '\n', 0, offset) + 1;

/**
 * The body between the first `{` at or after `start` and its matching
 * `}` (braces inside double quotes do not count), and the offset just past that `}`; `['', -1]` when there is none.
 */
export function block(text: string, start: number): [string, number] {
  const auf = text.indexOf('{', start);
  if (auf === -1) return ['', -1];
  let tiefe = 0;
  let imText = false;
  for (let i = auf; i < text.length; i++) {
    const c = text[i];
    if (c === '"' && text.at(i - 1) !== '\\') imText = !imText;
    else if (!imText && c === '{') tiefe++;
    else if (!imText && c === '}' && --tiefe === 0) return [text.slice(auf + 1, i), i + 1];
  }
  return ['', -1];
}

/** Replaces the file at once; an existing BOM and CRLF line ends stay. */
export function schreibeAtomar(pfad: string, text: string): void {
  const alt = existsSync(pfad) ? readFileSync(pfad) : Buffer.alloc(0);
  let neu = ohneBom(text);
  if (alt.includes('\r\n') && neu.includes('\n')) neu = neu.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
  if (alt.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) neu = BOM + neu;
  mkdirSync(dirname(pfad), { recursive: true });
  const zwischen = join(dirname(pfad), `.${basename(pfad)}.${process.pid.toString()}`);
  writeFileSync(zwischen, neu);
  renameSync(zwischen, pfad);
}

const ASCII_FREMD = /[\u007f-￿]/g;

const jsonText = (s: string): string =>
  JSON.stringify(s).replace(ASCII_FREMD, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * `json.dumps(wert, indent=einzug)`: Python's separators, ASCII-only strings and key order. Maps and plain objects are
 * dicts, arrays are lists, `null` is None; numbers must be ints.
 */
export function dumps(wert: unknown, einzug?: number): string {
  const umbruch = (tiefe: number): string => (einzug === undefined ? '' : `\n${' '.repeat(einzug * tiefe)}`);
  const trenner = einzug === undefined ? ', ' : ',';
  const lauf = (w: unknown, tiefe: number): string => {
    if (w === null) return 'null';
    if (typeof w === 'boolean') return w ? 'true' : 'false';
    if (typeof w === 'number') return String(w);
    if (typeof w === 'string') return jsonText(w);
    if (Array.isArray(w)) {
      if (w.length === 0) return '[]';
      const teile: unknown[] = w;
      return `[${teile.map(x => umbruch(tiefe + 1) + lauf(x, tiefe + 1)).join(trenner)}${umbruch(tiefe)}]`;
    }
    if (typeof w !== 'object') throw new TypeError(`dumps: ${typeof w} is not JSON`);
    const paare: [unknown, unknown][] = w instanceof Map ? [...w] : Object.entries(w);
    if (paare.length === 0) return '{}';
    return `{${paare
      .map(([k, v]) => `${umbruch(tiefe + 1)}${jsonText(String(k))}: ${lauf(v, tiefe + 1)}`)
      .join(trenner)}${umbruch(tiefe)}}`;
  };
  return lauf(wert, 0);
}
