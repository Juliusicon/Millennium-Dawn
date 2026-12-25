import { re, splitlines } from '../py.ts';
import { ohneKommentar } from '../quellen.ts';
import { at } from '../da.ts';

export type Fund = readonly [zeile: number, meldung: string];

const RE_TOKEN = re(String.raw`[{}=]|[^\s{}=#]+`);
const RE_OR_LINE = re(String.raw`^\s*OR\s*=\s*\{`);
const RE_OR_PREFIX = re(String.raw`^.*OR\s*=\s*\{`);
const RE_INLINE_OR = re(String.raw`\bOR\s*=\s*\{([^{}]+)\}`);
const RE_AND_OPEN = re(String.raw`^\s*AND\s*=\s*\{`);
const RE_AND_KEEPER_OPEN = re(String.raw`^\s*(?:OR|NOT)\s*=\s*\{`);

const OR_MELDUNG = 'redundant OR = { } wrapper around single condition -- run tools/cleanup_or.py to fix';
const AND_MELDUNG = 'redundant AND = { } wrapper (AND is the default scope) -- run tools/cleanup_or.py to fix';

const zaehleZeichen = (s: string, c: string): number => s.split(c).length - 1;

function tokenizeInner(text: string): string[] {
  return splitlines(text).flatMap(z => RE_TOKEN.alle(ohneKommentar(z)));
}

function countTopLevelConditions(tokens: readonly string[]): number {
  let tiefe = 0;
  let anzahl = 0;
  let i = 0;
  const n = tokens.length;
  while (i < n) {
    const tok = at(tokens, i);
    if (tok === '{') {
      tiefe++;
      i++;
    } else if (tok === '}') {
      tiefe--;
      i++;
    } else if (tiefe === 0 && tok !== '=') {
      anzahl++;
      i++;
      if (i < n && tokens[i] === '=') {
        i++;
        if (i < n && tokens[i] === '{') {
          let innen = 0;
          while (i < n) {
            if (tokens[i] === '{') innen++;
            else if (tokens[i] === '}') {
              innen--;
              if (innen === 0) {
                i++;
                break;
              }
            }
            i++;
          }
        } else if (i < n && tokens[i] !== '}') i++;
      }
    } else i++;
  }
  return anzahl;
}

function extractInnerText(block: readonly string[]): string {
  if (block.length === 0) return '';
  if (block.length === 1) {
    const z = at(block, 0);
    return z.slice(z.indexOf('{') + 1, z.lastIndexOf('}'));
  }
  const erste = at(block, 0);
  const letzte = at(block, block.length - 1);
  const zu = letzte.lastIndexOf('}');
  return [
    erste.slice(erste.indexOf('{') + 1),
    ...block.slice(1, -1),
    zu < 0 ? letzte.slice(0, -1) : letzte.slice(0, zu),
  ].join('');
}

function extendBlock(zeilen: readonly string[], start: number, block: string[], tiefe: number): [string[], number] {
  let j = start + 1;
  while (tiefe > 0 && j < zeilen.length) {
    const z = at(zeilen, j);
    block.push(z);
    const code = ohneKommentar(z);
    tiefe += zaehleZeichen(code, '{') - zaehleZeichen(code, '}');
    j++;
  }
  return [block, j];
}

function collectOrBlock(zeilen: readonly string[], start: number): [string[], number] {
  const z = at(zeilen, start);
  const code = ohneKommentar(z);
  const m = RE_OR_PREFIX.search(code);
  const danach = m === null ? code : code.slice(0, m.start()) + code.slice(m.end());
  return extendBlock(zeilen, start, [z], 1 + zaehleZeichen(danach, '{') - zaehleZeichen(danach, '}'));
}

function collectBlock(zeilen: readonly string[], start: number): [string[], number] {
  const code = ohneKommentar(at(zeilen, start));
  return extendBlock(zeilen, start, [at(zeilen, start)], zaehleZeichen(code, '{') - zaehleZeichen(code, '}'));
}

function pushPopOrContext(stapel: boolean[], istOr: boolean, opens: number, closes: number): void {
  for (let k = 0; k < opens; k++) stapel.push(istOr && k === 0);
  for (let k = 0; k < closes; k++) if (stapel.length > 1) stapel.pop();
}

/** Redundant single-condition OR blocks, line-start and inline (find_single_condition_or_blocks). */
export function findSingleConditionOrBlocks(zeilen: readonly string[]): Fund[] {
  const funde: Fund[] = [];
  let i = 0;
  while (i < zeilen.length) {
    const z = at(zeilen, i);
    if (!z.includes('OR')) {
      i++;
      continue;
    }
    if (RE_OR_LINE.match(z)) {
      const [block, j] = collectOrBlock(zeilen, i);
      if (countTopLevelConditions(tokenizeInner(extractInnerText(block))) === 1) funde.push([i + 1, OR_MELDUNG]);
      i = j;
    } else {
      for (const m of RE_INLINE_OR.finditer(ohneKommentar(z)))
        if (countTopLevelConditions(tokenizeInner(m.g(1))) === 1) {
          funde.push([i + 1, OR_MELDUNG]);
          break;
        }
      i++;
    }
  }
  return funde;
}

/** AND blocks outside an OR or NOT context (find_redundant_and_blocks). */
export function findRedundantAndBlocks(zeilen: readonly string[]): Fund[] {
  const funde: Fund[] = [];
  if (!zeilen.join('').includes('AND')) return funde;
  let i = 0;
  const stapel = [false];
  while (i < zeilen.length) {
    const z = at(zeilen, i);
    if (!z.includes('{') && !z.includes('}')) {
      i++;
      continue;
    }
    const code = ohneKommentar(z);
    if (RE_AND_OPEN.match(z)) {
      if (!stapel[stapel.length - 1]) funde.push([i + 1, AND_MELDUNG]);
      i = collectBlock(zeilen, i)[1];
      continue;
    }
    pushPopOrContext(stapel, RE_AND_KEEPER_OPEN.match(z) !== null, zaehleZeichen(code, '{'), zaehleZeichen(code, '}'));
    i++;
  }
  return funde;
}
