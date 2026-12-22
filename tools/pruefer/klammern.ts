import { zaehle } from './py.ts';

/**
 * find_unquoted_block_end of shared_utils.py: from just past an opening `{`, the index one past its closing `}` and
 * true, or the text length and false when it never closes. Braces inside quotes count.
 */
export function blockEnde(text: string, start: number): [number, boolean] {
  let tiefe = 1;
  let pos = start;
  for (;;) {
    const zu = text.indexOf('}', pos);
    if (zu < 0) return [text.length, false];
    tiefe += zaehle(text, '{', pos, zu) - 1;
    if (tiefe === 0) return [zu + 1, true];
    pos = zu + 1;
  }
}

/** find_matching_brace of shared_utils.py: the `}` closing the `{` at `offen`, or -1; quoted braces do not count. */
export function passendeKlammer(text: string, offen: number): number {
  let tiefe = 0;
  let imText = false;
  for (let i = Math.max(offen, 0); i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (text.at(i - 1) !== '\\') imText = !imText;
    } else if (!imText && c === '{') tiefe++;
    else if (!imText && c === '}' && --tiefe === 0) return i;
  }
  return -1;
}

/** extract_block_from_text of shared_utils.py: the body of the first `{…}` block at or after `start` and the index past it. */
export function blockAb(text: string, start: number): [string, number] {
  const offen = text.indexOf('{', start);
  if (offen < 0) return ['', -1];
  const zu = passendeKlammer(text, offen);
  if (zu < 0) return ['', -1];
  return [text.slice(offen + 1, zu), zu + 1];
}
