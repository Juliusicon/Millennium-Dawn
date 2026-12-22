import { re, zaehle, type Treffer } from '../py.ts';
import { ohneKommentar } from '../quellen.ts';
import { at } from '../da.ts';

export const RE_QUOTED_STRING = re(String.raw`"[^"]*"`);
const RE_SCRIPT_NODE = re(String.raw`[{}]|[<>]=?|=|[^\s{}=<>]+`);
export const NODE_OPERATORS = new Set(['=', '<', '>', '<=', '>=']);

/** One `key = value` or `key = { ... }` statement, with its 1-based line. */
export interface Knoten {
  key: string;
  op: string;
  value: string | null;
  line: number;
  children: Knoten[];
}

export type Token = readonly [text: string, zeile: number];

const zaehleZeichen = (s: string, c: string): number => {
  let n = 0;
  for (let i = s.indexOf(c); i >= 0; i = s.indexOf(c, i + 1)) n++;
  return n;
};

/** _code_for_depth: the line without its comment and with quoted strings blanked. */
export function codeForDepth(zeile: string): string {
  if (!zeile.includes('"')) return ohneKommentar(zeile);
  return RE_QUOTED_STRING.sub('""', ohneKommentar(zeile));
}

/** A file's lines plus what the checks derive from them, each built once (_Source). */
export class Quelle {
  readonly zeilen: readonly string[];
  readonly raw: string;
  readonly code: readonly string[];
  readonly depthCode: readonly string[];
  #starts?: number[];
  #text?: string;
  #delta?: number[];
  #opens?: number[];
  #closes?: number[];
  #braceLines?: number[];
  #tokens?: Token[];
  #tokenZeilen?: number[];
  #tree?: Knoten[];

  constructor(zeilen: readonly string[]) {
    this.zeilen = zeilen;
    this.raw = zeilen.join('');
    this.code = zeilen.map(ohneKommentar);
    this.depthCode = this.code.map(c => (c.includes('"') ? RE_QUOTED_STRING.sub('""', c) : c));
  }
  get length(): number {
    return this.zeilen.length;
  }
  zeile(i: number): string {
    return at(this.zeilen, i);
  }
  get starts(): number[] {
    if (this.#starts === undefined) {
      const s = [0];
      for (const z of this.zeilen) s.push(at(s, s.length - 1) + z.length);
      this.#starts = s;
    }
    return this.#starts;
  }
  /** depth_code joined one line per line, for whole-file block scans. */
  get text(): string {
    this.#text ??= this.depthCode.map(c => `${c.replace(/\n+$/, '')}\n`).join('');
    return this.#text;
  }
  get delta(): number[] {
    this.#delta ??= this.depthCode.map(c => zaehleZeichen(c, '{') - zaehleZeichen(c, '}'));
    return this.#delta;
  }
  get opens(): number[] {
    this.#opens ??= this.code.map(c => zaehleZeichen(c, '{'));
    return this.#opens;
  }
  get closes(): number[] {
    this.#closes ??= this.code.map(c => zaehleZeichen(c, '}'));
    return this.#closes;
  }
  get braceLines(): number[] {
    this.#braceLines ??= this.code.flatMap((c, i) => (c.includes('{') || c.includes('}') ? [i] : []));
    return this.#braceLines;
  }
  get tokens(): Token[] {
    this.#tokens ??= this.depthCode.flatMap((c, i) => RE_SCRIPT_NODE.alle(c).map(t => [t, i + 1] as const));
    return this.#tokens;
  }
  /** The line of each token, for bisecting. */
  get tokenZeilen(): number[] {
    this.#tokenZeilen ??= this.tokens.map(t => t[1]);
    return this.#tokenZeilen;
  }
  get tree(): Knoten[] {
    this.#tree ??= parseScriptNodes(this.tokens, 0)[0];
    return this.#tree;
  }
}

/** bisect_right over a sorted number list. */
export function bisectRight(liste: readonly number[], x: number, lo = 0): number {
  let hi = liste.length;
  while (lo < hi) {
    const mitte = (lo + hi) >> 1;
    if (x < at(liste, mitte)) hi = mitte;
    else lo = mitte + 1;
  }
  return lo;
}

/** bisect_left over a sorted number list. */
export function bisectLeft(liste: readonly number[], x: number, lo = 0): number {
  let hi = liste.length;
  while (lo < hi) {
    const mitte = (lo + hi) >> 1;
    if (at(liste, mitte) < x) lo = mitte + 1;
    else hi = mitte;
  }
  return lo;
}

/** Indexes, in order, of the lines whose raw text contains any literal (_lines_with). */
export function linesWith(src: Quelle, ...literale: string[]): number[] {
  const gefunden = new Set<number>();
  const starts = src.starts;
  for (const literal of literale) {
    let pos = src.raw.indexOf(literal);
    while (pos !== -1) {
      const index = bisectRight(starts, pos) - 1;
      gefunden.add(index);
      pos = src.raw.indexOf(literal, starts[index + 1]);
    }
  }
  return [...gefunden].sort((a, b) => a - b);
}

/** Index after the block opening at src[start], counted as getBlock does (_block_end). */
export function blockEnd(src: Quelle, start: number): number {
  const delta = src.delta;
  let tiefe = at(delta, start);
  let j = start + 1;
  while (tiefe > 0 && j < delta.length) {
    tiefe += at(delta, j);
    j++;
  }
  return j;
}

/** (start, end, match) for each candidate line opener(start) matches, skipping lines inside a yielded block. */
export function* outerBlocks<T>(
  src: Quelle,
  kandidaten: Iterable<number>,
  opener: (i: number) => T | null | false | undefined,
): Generator<[number, number, T]> {
  let ende = 0;
  for (const start of kandidaten) {
    if (start < ende) continue;
    const m = opener(start);
    if (m) {
      ende = blockEnd(src, start);
      yield [start, ende, m];
    }
  }
}

/** The complete brace-delimited block starting at lines[start] and the index after it (_get_block). */
export function getBlock(zeilen: readonly string[], start: number): [string[], number] {
  let code = codeForDepth(at(zeilen, start));
  let tiefe = zaehleZeichen(code, '{') - zaehleZeichen(code, '}');
  let j = start + 1;
  while (tiefe > 0 && j < zeilen.length) {
    code = codeForDepth(at(zeilen, j));
    tiefe += zaehleZeichen(code, '{') - zaehleZeichen(code, '}');
    j++;
  }
  return [zeilen.slice(start, j), j];
}

/** Recursive-descent parse of (token, line) pairs into a node tree and the index after the closing brace. */
export function parseScriptNodes(tokens: readonly Token[], start: number): [Knoten[], number] {
  const kinder: Knoten[] = [];
  const n = tokens.length;
  let i = start;
  while (i < n) {
    const [tok, zeile] = at(tokens, i);
    if (tok === '}') return [kinder, i + 1];
    if (i + 2 < n && NODE_OPERATORS.has(at(tokens, i + 1)[0])) {
      const op = at(tokens, i + 1)[0];
      if (at(tokens, i + 2)[0] === '{') {
        const [sub, weiter] = parseScriptNodes(tokens, i + 3);
        kinder.push({ key: tok, op, value: null, line: zeile, children: sub });
        i = weiter;
      } else {
        kinder.push({ key: tok, op, value: at(tokens, i + 2)[0], line: zeile, children: [] });
        i += 3;
      }
      continue;
    }
    i++;
  }
  return [kinder, i];
}

/** The text line number (1-based) of offset `pos` in `text`. */
export const zeileBei = (text: string, pos: number): number => zaehle(text, '\n', 0, pos) + 1;

/** find_unquoted_brace_close of shared_utils.py, or len(text) when unbalanced (_find_brace_close). */
export function findBraceClose(text: string, offen: number): number {
  let tiefe = 0;
  let pos = offen;
  for (;;) {
    const zu = text.indexOf('}', pos);
    if (zu === -1) return text.length;
    tiefe += zaehle(text, '{', pos, zu) - 1;
    if (tiefe === 0) return zu;
    pos = zu + 1;
  }
}

/** Body of the block whose opening brace is the character before body_start. */
export const blockBody = (text: string, start: number): string => text.slice(start, findBraceClose(text, start - 1));

/** Matches of pattern sitting at depth 0 of body: its direct children. */
export function directChildMatches(body: string, muster: { finditer(text: string): Iterable<Treffer> }): Treffer[] {
  const gefunden: Treffer[] = [];
  let tiefe = 0;
  let pos = 0;
  for (const m of muster.finditer(body)) {
    const stueck = body.slice(pos, m.start());
    tiefe += zaehleZeichen(stueck, '{') - zaehleZeichen(stueck, '}');
    pos = m.start();
    if (tiefe === 0) gefunden.push(m);
  }
  return gefunden;
}
