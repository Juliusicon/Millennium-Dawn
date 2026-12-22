import { re } from '../py.ts';
import { ohneKommentar } from '../quellen.ts';

const NAME_BLOCK_RE = re(String.raw`([A-Za-z_][\w.]*)\s*=\s*\{`);
const KLAMMER_ODER_TEXT = /["{}]/g;

const vorher = (text: string, i: number): string | undefined => text[i > 0 ? i - 1 : text.length - 1];

/** find_matching_brace of shared_utils.py: the `}` closing the `{` at `offen`, or -1; braces in strings are text. */
export function findMatchingBrace(text: string, offen: number): number {
  let tiefe = 0;
  let imText = false;
  KLAMMER_ODER_TEXT.lastIndex = Math.max(offen, 0);
  for (let m = KLAMMER_ODER_TEXT.exec(text); m !== null; m = KLAMMER_ODER_TEXT.exec(text)) {
    const c = m[0];
    if (c === '"' && vorher(text, m.index) !== '\\') imText = !imText;
    else if (!imText) {
      if (c === '{') tiefe++;
      else if (c === '}' && --tiefe === 0) return m.index;
    }
  }
  return -1;
}

/** One `name = { ... }` block: its name and the span of its body. */
export interface Block {
  name: string;
  lo: number;
  hi: number;
}

/** _iter_blocks of equipment_module_slots.py: the top-level `name = { ... }` blocks of `text[lo:hi]`. */
export function* bloecke(text: string, lo: number, hi: number): Generator<Block> {
  let pos = lo;
  while (pos < hi) {
    const m = NAME_BLOCK_RE.search(text, pos);
    if (m === null || m.end() > hi) return;
    const offen = m.end() - 1;
    const zu = findMatchingBrace(text, offen);
    if (zu === -1 || zu > hi) return;
    yield { name: m.g(1), lo: offen + 1, hi: zu };
    pos = zu + 1;
  }
}

/** _depth0_text of equipment_module_slots.py: `text[lo:hi]` without its nested blocks. */
export function tiefeNull(text: string, lo: number, hi: number): string {
  let aus = '';
  let tiefe = 0;
  let imText = false;
  let lauf = lo;
  KLAMMER_ODER_TEXT.lastIndex = lo;
  for (let m = KLAMMER_ODER_TEXT.exec(text); m !== null && m.index < hi; m = KLAMMER_ODER_TEXT.exec(text)) {
    const i = m.index;
    const c = m[0];
    if (tiefe === 0) aus += text.slice(lauf, i);
    lauf = i + 1;
    if (c === '"' || imText) {
      if (c === '"' && vorher(text, i) !== '\\') imText = !imText;
      if (tiefe === 0) aus += c;
    } else if (c === '{') tiefe++;
    else tiefe--;
  }
  if (tiefe === 0) aus += text.slice(lauf, hi);
  return aus;
}

/** blank_comments of equipment_module_slots.py: every `#` comment becomes spaces, offsets stay. */
export function ohneKommentarZeichen(text: string): string {
  if (!text.includes('#')) return text;
  return text
    .split('\n')
    .map(zeile => {
      const code = ohneKommentar(zeile);
      return code + ' '.repeat(zeile.length - code.length);
    })
    .join('\n');
}
