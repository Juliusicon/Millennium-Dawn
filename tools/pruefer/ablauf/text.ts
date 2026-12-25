/** Text helpers for the kinds of identifiers that read raw script text; they keep line numbers and offsets of the file. */

/** The code part of a line: a `#` inside a double-quoted string is no comment. */
function ohneZeilenkommentar(zeile: string): string {
  let imText = false;
  for (let i = 0; i < zeile.length; i++) {
    const c = zeile[i];
    if (c === '"' && (i === 0 || zeile[i - 1] !== '\\')) imText = !imText;
    else if (c === '#' && !imText) return zeile.slice(0, i);
  }
  return zeile;
}

/** Text without `#` comments; comment lines stay empty lines, so line numbers hold. */
export function ohneKommentare(text: string): string {
  if (!text.includes('#')) return text;
  return text
    .split('\n')
    .map(zeile => {
      if (!zeile.includes('#')) return zeile;
      return zeile.trimStart().startsWith('#') ? '' : ohneZeilenkommentar(zeile);
    })
    .join('\n');
}

/** Blanks the interior of double-quoted strings; quotes, length and newlines stay. */
export function ohneTexte(text: string): string {
  if (!text.includes('"')) return text;
  const anfuehrung: number[] = [];
  for (let i = 0; i < text.length; i++) if (text[i] === '"' && (i === 0 || text[i - 1] !== '\\')) anfuehrung.push(i);
  anfuehrung.push(text.length);
  const teile: string[] = [];
  let fertig = 0;
  for (let k = 0; k + 1 < anfuehrung.length; k += 2) {
    const auf = anfuehrung[k] ?? 0;
    const zu = anfuehrung[k + 1] ?? text.length;
    teile.push(text.slice(fertig, auf + 1));
    teile.push(
      text
        .slice(auf + 1, zu)
        .split('\n')
        .map(t => ' '.repeat(t.length))
        .join('\n'),
    );
    fertig = zu;
  }
  teile.push(text.slice(fertig));
  return teile.join('');
}

/** Index of the `}` that closes the `{` at `auf` in text without quoted strings, or -1. */
export function schliessende(text: string, auf: number): number {
  let tiefe = 0;
  for (let i = auf; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 123) tiefe++;
    else if (c === 125 && --tiefe === 0) return i;
  }
  return -1;
}

/** Body between the braces of the first block at or after `start`, and the index after its `}`. */
export function block(text: string, start: number): { koerper: string; ende: number } | undefined {
  const auf = text.indexOf('{', start);
  if (auf < 0) return undefined;
  const zu = schliessende(text, auf);
  return zu < 0 ? undefined : { koerper: text.slice(auf + 1, zu), ende: zu + 1 };
}

/** 1-based line of an offset. */
export function zeileVon(text: string, position: number): number {
  let zeile = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < position; i = text.indexOf('\n', i + 1)) zeile++;
  return zeile;
}

export const maskiere = (muster: string): string => muster.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
