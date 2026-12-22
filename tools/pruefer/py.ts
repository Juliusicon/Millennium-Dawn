import { at, da } from './da.ts';
/**
 * Python semantics the ported validators depend on: `re` patterns with Unicode `\w`, `\s`, `\b` and `$`, `str.strip`,
 * `str.splitlines`, `float()`, `repr(float)`, `round()` and code point ordering. A port that keeps the regex text and
 * these rules reports the same findings as the Python validator it replaces.
 */

const WORT = '\\p{L}\\p{N}_';
const LEER = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const GRENZE = `(?:(?<=[${WORT}])(?![${WORT}])|(?<![${WORT}])(?=[${WORT}]))`;
const KEINE_GRENZE = `(?:(?<=[${WORT}])(?=[${WORT}])|(?<![${WORT}])(?![${WORT}]))`;
const SYNTAX = new Set('^$\\.*+?()[]{}|/');
const QUANTOR = /^\{(?:\d+(?:,\d*)?|,\d+)\}/;

export interface Flags {
  ignorecase?: boolean;
  multiline?: boolean;
  dotall?: boolean;
}

function klassenEscape(c: string): string {
  switch (c) {
    case 'w':
      return WORT;
    case 's':
      return LEER;
    case 'd':
      return '\\p{Nd}';
    case 'b':
      return '\\x08';
    case 'n':
    case 't':
    case 'r':
    case 'f':
    case 'v':
      return `\\${c}`;
    case 'W':
    case 'S':
    case 'D':
      throw new Error(`py: \\${c} inside a character class is not supported`);
    default:
      return SYNTAX.has(c) || c === '-' ? `\\${c}` : c;
  }
}

function escape(c: string): string {
  switch (c) {
    case 'w':
      return `[${WORT}]`;
    case 'W':
      return `[^${WORT}]`;
    case 's':
      return `[${LEER}]`;
    case 'S':
      return `[^${LEER}]`;
    case 'd':
      return '\\p{Nd}';
    case 'D':
      return '\\P{Nd}';
    case 'b':
      return GRENZE;
    case 'B':
      return KEINE_GRENZE;
    case 'A':
      return '(?<![\\s\\S])';
    case 'Z':
      return '(?![\\s\\S])';
    case 'n':
    case 't':
    case 'r':
    case 'f':
    case 'v':
      return `\\${c}`;
    default:
      if (/\d/.test(c)) return `\\${c}`;
      return SYNTAX.has(c) ? `\\${c}` : c;
  }
}

/** Translates a Python `re` pattern into an equivalent JavaScript pattern for the `u` flag. */
export function uebersetze(muster: string, flags: Flags = {}): string {
  let aus = '';
  let klasse = false;
  for (let i = 0; i < muster.length; i++) {
    const c = at(muster, i);
    if (c === '\\') {
      const n = muster[i + 1] ?? '';
      i++;
      if (n === 'x') {
        aus += `\\x${muster.slice(i + 1, i + 3)}`;
        i += 2;
      } else if (n === 'u') {
        aus += `\\u${muster.slice(i + 1, i + 5)}`;
        i += 4;
      } else aus += klasse ? klassenEscape(n) : escape(n);
      continue;
    }
    if (klasse) {
      if (c === ']') klasse = false;
      aus += c === '[' ? '\\[' : c;
      continue;
    }
    switch (c) {
      case '[': {
        klasse = true;
        aus += '[';
        if (muster[i + 1] === '^') {
          aus += '^';
          i++;
        }
        if (muster[i + 1] === ']') {
          aus += '\\]';
          i++;
        }
        break;
      }
      case '.':
        aus += flags.dotall ? '[\\s\\S]' : '[^\\n]';
        break;
      case '^':
        aus += flags.multiline ? '(?<=^|\\n)' : '^';
        break;
      case '$':
        aus += flags.multiline ? '(?=\\n|(?![\\s\\S]))' : '(?=\\n?(?![\\s\\S]))';
        break;
      case '(':
        if (muster.startsWith('(?P<', i)) {
          aus += '(?<';
          i += 3;
        } else if (muster.startsWith('(?P=', i)) {
          const ende = muster.indexOf(')', i);
          aus += `\\k<${muster.slice(i + 4, ende)}>`;
          i = ende;
        } else aus += '(';
        break;
      case '{': {
        const quantor = QUANTOR.exec(muster.slice(i));
        aus += quantor === null ? '\\{' : quantor[0].replace('{,', '{0,');
        i += quantor === null ? 0 : quantor[0].length - 1;
        break;
      }
      case '}':
        aus += '\\}';
        break;
      default:
        aus += c;
    }
  }
  return aus;
}

/** One match with Python's accessors; groups that did not take part are null. */
export class Treffer {
  readonly #m: RegExpExecArray;
  readonly #text: string;
  readonly #mitSpannen: RegExp;
  #spannen?: RegExpIndicesArray | undefined;
  constructor(m: RegExpExecArray, text: string, mitSpannen: RegExp) {
    this.#m = m;
    this.#text = text;
    this.#mitSpannen = mitSpannen;
  }
  #spanne(n: number | string): [number, number] | undefined {
    if (n === 0) return [this.#m.index, this.#m.index + this.#m[0].length];
    if (this.#spannen === undefined) {
      this.#mitSpannen.lastIndex = this.#m.index;
      this.#spannen = da(this.#mitSpannen.exec(this.#text)).indices;
    }
    return typeof n === 'number' ? this.#spannen?.[n] : this.#spannen?.groups?.[n];
  }
  group(n: number | string = 0): string | null {
    return (typeof n === 'number' ? this.#m[n] : this.#m.groups?.[n]) ?? null;
  }
  /** Like `group(n)`, for a group the pattern always fills when it matches. */
  g(n: number | string = 0): string {
    const wert = this.group(n);
    if (wert === null) throw new Error(`py: group ${String(n)} did not match`);
    return wert;
  }
  start(n: number | string = 0): number {
    return this.#spanne(n)?.[0] ?? -1;
  }
  end(n: number | string = 0): number {
    return this.#spanne(n)?.[1] ?? -1;
  }
  groups(): (string | null)[] {
    return Array.from({ length: this.#m.length - 1 }, (_, i) => this.#m[i + 1] ?? null);
  }
}

/** A compiled Python pattern: `search`, `match`, `finditer`, `findall` and `sub` behave as in `re`. */
export class Re {
  readonly #suche: RegExp;
  readonly #anfang: RegExp;
  readonly #spannen: RegExp;
  readonly #gruppen: number;
  constructor(muster: string, flags: Flags = {}) {
    const js = uebersetze(muster, flags);
    const i = flags.ignorecase ? 'i' : '';
    this.#suche = new RegExp(js, `gu${i}`);
    this.#anfang = new RegExp(js, `yu${i}`);
    this.#spannen = new RegExp(js, `ydu${i}`);
    this.#gruppen = da(new RegExp(`${js}|`, `u${i}`).exec('')).length - 1;
  }
  search(text: string, pos = 0): Treffer | null {
    this.#suche.lastIndex = pos;
    const m = this.#suche.exec(text);
    return m === null ? null : new Treffer(m, text, this.#spannen);
  }
  match(text: string, pos = 0): Treffer | null {
    this.#anfang.lastIndex = pos;
    const m = this.#anfang.exec(text);
    return m === null ? null : new Treffer(m, text, this.#spannen);
  }
  test(text: string): boolean {
    this.#suche.lastIndex = 0;
    return this.#suche.test(text);
  }
  *finditer(text: string, pos = 0): Generator<Treffer> {
    this.#suche.lastIndex = pos;
    for (;;) {
      const m = this.#suche.exec(text);
      if (m === null) return;
      const weiter = this.#suche.lastIndex;
      yield new Treffer(m, text, this.#spannen);
      this.#suche.lastIndex = m[0] === '' ? weiter + 1 : weiter;
    }
  }
  /** `re.findall`: whole matches without groups, the one group with one, else tuples; unmatched groups are ''. */
  findall(text: string): (string | string[])[] {
    return [...this.finditer(text)].map(t =>
      this.#gruppen === 0 ? t.g() : this.#gruppen === 1 ? (t.group(1) ?? '') : t.groups().map(g => g ?? ''),
    );
  }
  /** `findall` for a pattern with at most one group. */
  alle(text: string): string[] {
    if (this.#gruppen > 1) throw new Error('py: alle() needs a pattern with at most one group');
    const aus: string[] = [];
    this.#suche.lastIndex = 0;
    for (;;) {
      const m = this.#suche.exec(text);
      if (m === null) return aus;
      aus.push((this.#gruppen === 0 ? m[0] : m[1]) ?? '');
      if (m[0] === '') this.#suche.lastIndex++;
    }
  }
  sub(ersatz: string | ((t: Treffer) => string), text: string): string {
    let aus = '';
    let letzte = 0;
    for (const t of this.finditer(text)) {
      aus += text.slice(letzte, t.start()) + (typeof ersatz === 'string' ? ersatz : ersatz(t));
      letzte = t.end();
    }
    return aus + text.slice(letzte);
  }
}

export const re = (muster: string, flags: Flags = {}): Re => new Re(muster, flags);

const LEERZEICHEN = new RegExp(`^[${LEER}]+|[${LEER}]+$`, 'gu');
const LINKS = new RegExp(`^[${LEER}]+`, 'u');
const RECHTS = new RegExp(`[${LEER}]+$`, 'u');

/** `str.strip()`: whitespace as Python's `str.isspace` defines it (no BOM, unlike `String.trim`). */
export const strip = (s: string): string => s.replace(LEERZEICHEN, '');
export const lstrip = (s: string): string => s.replace(LINKS, '');
export const rstrip = (s: string): string => s.replace(RECHTS, '');

const TRENNER = String.fromCharCode(0x1c, 0x1d, 0x1e);
const ZEILENENDE = new RegExp(`\\r\\n|[\\n\\r\\v\\f${TRENNER}\\x85\\u2028\\u2029]`, 'gu');

/** `str.splitlines(keepends)`. */
export function splitlines(s: string, keepends = false): string[] {
  const zeilen: string[] = [];
  let start = 0;
  for (const m of s.matchAll(ZEILENENDE)) {
    zeilen.push(s.slice(start, keepends ? m.index + m[0].length : m.index));
    start = m.index + m[0].length;
  }
  if (start < s.length) zeilen.push(s.slice(start));
  return zeilen;
}

/** `str.count(sub, start, end)` for a non-empty `sub`. */
export function zaehle(s: string, teil: string, start = 0, ende = s.length): number {
  let n = 0;
  for (let i = s.indexOf(teil, start); i >= 0 && i + teil.length <= ende; i = s.indexOf(teil, i + teil.length)) n++;
  return n;
}

const ZAHL = /^[+-]?(?:(?:\d(?:_?\d)*)(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;
const SONDER = /^([+-]?)(inf|infinity|nan)$/i;

/** `int(s)` for base 10; a string Python rejects throws as Python raises ValueError. */
export function pyInt(s: string): number {
  const t = strip(s);
  if (!/^[+-]?\d+(?:_\d+)*$/.test(t)) throw new Error(`invalid literal for int() with base 10: ${s}`);
  return Number(t.replaceAll('_', ''));
}

/** `float(s)`, or null where Python raises ValueError. */
export function pyFloat(s: string): number | null {
  const t = strip(s);
  if (ZAHL.test(t)) return Number(t.replaceAll('_', ''));
  const sonder = SONDER.exec(t);
  if (sonder === null) return null;
  if (at(sonder, 2).toLowerCase() === 'nan') return Number.NaN;
  return sonder[1] === '-' ? -Infinity : Infinity;
}

/** `repr(x)` of a Python float. */
export function floatRepr(x: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const [mantisse = '', exp = '0'] = x.toExponential().split('e');
  const e = Number(exp);
  const negativ = mantisse.startsWith('-');
  const ziffern = mantisse.replace('-', '').replace('.', '');
  let text: string;
  if (e < -4 || e >= 16) {
    const m = ziffern.length > 1 ? `${at(ziffern, 0)}.${ziffern.slice(1)}` : ziffern;
    text = `${m}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
  } else if (e < 0) text = `0.${'0'.repeat(-e - 1)}${ziffern}`;
  else if (ziffern.length <= e + 1) text = `${ziffern}${'0'.repeat(e + 1 - ziffern.length)}.0`;
  else text = `${ziffern.slice(0, e + 1)}.${ziffern.slice(e + 1)}`;
  return negativ ? `-${text}` : text;
}

function exaktDezimal(x: number): { ganz: bigint; nenner: bigint } {
  const puffer = new DataView(new ArrayBuffer(8));
  puffer.setFloat64(0, x);
  const bits = puffer.getBigUint64(0);
  const exp = Number((bits >> 52n) & 0x7ffn);
  let mantisse = bits & 0xfffffffffffffn;
  if (exp !== 0) mantisse |= 1n << 52n;
  const e = (exp === 0 ? 1 : exp) - 1075;
  return e >= 0 ? { ganz: mantisse << BigInt(e), nenner: 1n } : { ganz: mantisse, nenner: 1n << BigInt(-e) };
}

function gerundet(x: number, stellen: number): bigint {
  const { ganz, nenner } = exaktDezimal(Math.abs(x));
  const zaehler = stellen >= 0 ? ganz * 10n ** BigInt(stellen) : ganz;
  const teiler = stellen >= 0 ? nenner : nenner * 10n ** BigInt(-stellen);
  let q = zaehler / teiler;
  const rest = zaehler - q * teiler;
  if (rest * 2n > teiler || (rest * 2n === teiler && q % 2n === 1n)) q += 1n;
  return q;
}

/** `round(x, stellen)` with Python's exact round-half-even on the binary value. */
export function pyRound(x: number, stellen: number): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const wert = Number(`${gerundet(x, stellen).toString()}e-${stellen}`);
  return x < 0 ? -wert : wert;
}

const vorzeichen = (x: number, plus: boolean): string => (x < 0 || Object.is(x, -0) ? '-' : plus ? '+' : '');

/** `format(x, "g")`, or `format(x, "+g")` with `plus`. */
export function formatG(x: number, plus = false): string {
  if (Number.isNaN(x)) return `${plus ? '+' : ''}nan`;
  const v = vorzeichen(x, plus);
  if (!Number.isFinite(x)) return `${v}inf`;
  if (x === 0) return `${v}0`;
  const stellen = 6;
  let e = Math.floor(Math.log10(Math.abs(x)));
  let q = gerundet(x, stellen - 1 - e);
  while (q >= 10n ** BigInt(stellen) || q < 10n ** BigInt(stellen - 1)) {
    e += q >= 10n ** BigInt(stellen) ? 1 : -1;
    q = gerundet(x, stellen - 1 - e);
  }
  const ziffern = q.toString();
  const ohneNullen = (s: string): string => s.replace(/0+$/, '');
  if (e < -4 || e >= stellen) {
    const rest = ohneNullen(ziffern.slice(1));
    const exponent = `${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`;
    return `${v}${ziffern.slice(0, 1)}${rest === '' ? '' : `.${rest}`}e${exponent}`;
  }
  const ganz = e >= 0 ? ziffern.slice(0, e + 1) : '0';
  const bruch = ohneNullen(e >= 0 ? ziffern.slice(e + 1) : `${'0'.repeat(-e - 1)}${ziffern}`);
  return `${v}${ganz}${bruch === '' ? '' : `.${bruch}`}`;
}

/** `format(x, f".{stellen}f")`. */
export function formatF(x: number, stellen: number): string {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return `${vorzeichen(x, false)}inf`;
  const ziffern = gerundet(x, stellen)
    .toString()
    .padStart(stellen + 1, '0');
  const ganz = ziffern.slice(0, ziffern.length - stellen);
  return `${vorzeichen(x, false)}${ganz}${stellen > 0 ? `.${ziffern.slice(-stellen)}` : ''}`;
}

/** A value `json.dumps` can write: a `bigint` is a Python int, a `number` a Python float, a `Map` a dict. */
export type JsonWert =
  | null
  | boolean
  | string
  | number
  | bigint
  | readonly JsonWert[]
  | ReadonlyMap<string, JsonWert>
  | { readonly [schluessel: string]: JsonWert | undefined };

const istListe = (w: JsonWert): w is readonly JsonWert[] => Array.isArray(w);
const istMap = (w: JsonWert): w is ReadonlyMap<string, JsonWert> => w instanceof Map;

function jsonText(s: string): string {
  let aus = '"';
  for (const c of s) {
    const code = da(c.codePointAt(0));
    if (c === '"' || c === '\\') aus += `\\${c}`;
    else if (c === '\n') aus += '\\n';
    else if (c === '\r') aus += '\\r';
    else if (c === '\t') aus += '\\t';
    else if (c === '\b') aus += '\\b';
    else if (c === '\f') aus += '\\f';
    else if (code >= 0x20 && code < 0x7f) aus += c;
    else for (let i = 0; i < c.length; i++) aus += `\\u${da(c.charCodeAt(i)).toString(16).padStart(4, '0')}`;
  }
  return `${aus}"`;
}

/** `json.dumps(wert, indent=einzug)` with the default `ensure_ascii`. */
export function jsonDumps(wert: JsonWert, einzug = 2, tiefe = 0): string {
  if (wert === null) return 'null';
  if (typeof wert === 'boolean') return wert ? 'true' : 'false';
  if (typeof wert === 'string') return jsonText(wert);
  if (typeof wert === 'bigint') return wert.toString();
  if (typeof wert === 'number')
    return Number.isNaN(wert) ? 'NaN' : Number.isFinite(wert) ? floatRepr(wert) : wert > 0 ? 'Infinity' : '-Infinity';
  const innen = `\n${' '.repeat(einzug * (tiefe + 1))}`;
  const aussen = `\n${' '.repeat(einzug * tiefe)}`;
  if (istListe(wert)) {
    const teile = wert.map(w => jsonDumps(w, einzug, tiefe + 1));
    return teile.length === 0 ? '[]' : `[${innen}${teile.join(`,${innen}`)}${aussen}]`;
  }
  const eintraege: [string, JsonWert | undefined][] = istMap(wert) ? [...wert] : Object.entries(wert);
  const teile = eintraege.flatMap(([k, w]) =>
    w === undefined ? [] : [`${jsonText(k)}: ${jsonDumps(w, einzug, tiefe + 1)}`],
  );
  return teile.length === 0 ? '{}' : `{${innen}${teile.join(`,${innen}`)}${aussen}}`;
}

/** Python's `<` on str: code point order. */
export function vergleiche(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = da(a.codePointAt(i));
    const y = da(b.codePointAt(j));
    if (x !== y) return x - y;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  return a.length - i - (b.length - j);
}

export const sortiert = (werte: Iterable<string>): string[] => [...werte].sort(vergleiche);
