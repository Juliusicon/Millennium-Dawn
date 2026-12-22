import { readFileSync } from 'node:fs';
import { re, zaehle } from './py.ts';
import { ohneKommentare } from './quellen.ts';

const ANFUEHRUNG = re(String.raw`(?<!\\)"`);
const KLAMMER_ODER_TEXT = /["{}]/g;
const ANWEISUNG = re(String.raw`([A-Za-z_][A-Za-z0-9_.:@]*)\s*(>=|<=|==|=|>|<)`);
const FOKUS_START = re(String.raw`^[ \t]*(focus|shared_focus|joint_focus)\s*=\s*\{`, { multiline: true });
const FOKUS_ID = re(String.raw`^[ \t]*id\s*=\s*(\S+)`, { multiline: true });

/** blank_quoted_strings of shared_utils.py: the inside of every `"..."` becomes spaces, newlines and offsets stay. */
export function ohneTexte(text: string): string {
  if (!text.includes('"')) return text;
  const stellen = [...ANFUEHRUNG.finditer(text)].map(t => t.start());
  stellen.push(text.length);
  let aus = '';
  let fertig = 0;
  for (let i = 0; i + 1 < stellen.length; i += 2) {
    const auf = stellen[i] ?? 0;
    const zu = stellen[i + 1] ?? text.length;
    aus += text.slice(fertig, auf + 1) + text.slice(auf + 1, zu).replace(/[^\n]/g, ' ');
    fertig = zu;
  }
  return aus + text.slice(fertig);
}

/** read_script of shared_utils.py: a mod file with comments, and unless `texteBehalten` quoted strings, blanked. */
export function liesSkript(pfad: string, texteBehalten = false): string {
  const roh = new TextDecoder().decode(readFileSync(pfad)).replace(/\r\n?/g, '\n');
  const text = ohneKommentare(roh);
  return texteBehalten ? text : ohneTexte(text);
}

/** find_matching_brace of shared_utils.py: the `}` that closes the `{` at `auf`, or -1. */
export function passendeKlammer(text: string, auf: number): number {
  let tiefe = 0;
  let imText = false;
  KLAMMER_ODER_TEXT.lastIndex = Math.max(auf, 0);
  for (let m = KLAMMER_ODER_TEXT.exec(text); m !== null; m = KLAMMER_ODER_TEXT.exec(text)) {
    const c = m[0];
    const i = m.index;
    if (c === '"' && text.at(i - 1) !== '\\') imText = !imText;
    else if (!imText) {
      if (c === '{') tiefe++;
      else if (c === '}' && --tiefe === 0) return i;
    }
  }
  return -1;
}

/** `(key, operator, scalar, block)` of one statement; exactly one of scalar and block is set. */
export type Anweisung = readonly [schluessel: string, operator: string, wert: string | null, block: string | null];

/** iter_statement_ops of shared_utils.py: every statement at depth 0 of `body`. */
export function* anweisungen(body: string): Generator<Anweisung> {
  const laenge = body.length;
  let i = 0;
  while (i < laenge) {
    const c = body[i];
    if (c === '{' || c === '}') {
      i++;
      continue;
    }
    const m = ANWEISUNG.match(body, i);
    if (m === null) {
      i++;
      continue;
    }
    const schluessel = m.g(1);
    const operator = m.g(2);
    let zeiger = m.end();
    while (zeiger < laenge && ' \t\r\n'.includes(body[zeiger] ?? '')) zeiger++;
    if (body[zeiger] === '{') {
      const zu = passendeKlammer(body, zeiger);
      if (zu === -1) return;
      yield [schluessel, operator, null, body.slice(zeiger + 1, zu)];
      i = zu + 1;
      continue;
    }
    if (body[zeiger] === '"') {
      const ende = ANFUEHRUNG.search(body, zeiger + 1);
      if (ende === null) return;
      yield [schluessel, operator, body.slice(zeiger + 1, ende.start()), null];
      i = ende.start() + 1;
      continue;
    }
    let stopp = zeiger;
    while (stopp < laenge && !' \t\r\n{}'.includes(body[stopp] ?? '')) stopp++;
    yield [schluessel, operator, body.slice(zeiger, stopp), null];
    i = stopp;
  }
}

/** line_of of shared_utils.py: the 1-based line of `stelle`. */
export const zeileVon = (text: string, stelle: number): number => zaehle(text, '\n', 0, stelle) + 1;

/** `(id, kind, line, body)` of one focus block. */
export type FokusBlock = readonly [id: string, art: string, zeile: number, body: string];

/** iter_focus_blocks of shared_utils.py: each `focus`, `shared_focus` and `joint_focus` with an `id`. */
export function* fokusBloecke(text: string): Generator<FokusBlock> {
  let stelle = 0;
  for (;;) {
    const m = FOKUS_START.search(text, stelle);
    if (m === null) return;
    const auf = text.indexOf('{', m.start());
    const zu = passendeKlammer(text, auf);
    if (zu === -1) return;
    const body = text.slice(auf + 1, zu);
    stelle = zu + 1;
    const id = FOKUS_ID.search(body);
    if (id !== null) yield [id.g(1), m.g(1), zeileVon(text, m.start()), body];
  }
}
