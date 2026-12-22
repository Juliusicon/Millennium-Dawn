import { readFileSync } from 'node:fs';
import { re, rstrip, splitlines, strip, vergleiche } from '../../pruefer/py.ts';
import { at } from '../../pruefer/da.ts';
import { BOM_ZEICHEN, codepunkte, dekodiere, startetMitBom } from './datei.ts';
import { git } from './git.ts';

/** Longest entry a change may add: one line per distinct change. */
export const MAX_ENTRY_LENGTH = 200;

const VERSION = re(String.raw`^v\d+\.\d+`);
const KATEGORIE = re(String.raw`^\s*[^\s-][^:]*:\s*$`);
const EINTRAG = re(String.raw`^\s*- `);
const TAG = re(String.raw`^\s*- \[([^\]/]+)`);
const SPIEGELSTRICH = re(String.raw`^\s*-\s*`);
const TAG_PRAEFIX = re(String.raw`(?:\[[\w/]+\]\s*/?\s*)+`);
const WORT = re(String.raw`\w+`);
const SATZENDE = re(String.raw`[\w%]$`);
const LEER = re(String.raw`\s+`);
const HUNK = re(String.raw`^@@ -\d+(?:,\d+)? \+(\d+)`);

const istEintrag = (zeile: string): boolean => EINTRAG.match(zeile) !== null;
const istKategorie = (zeile: string): boolean => KATEGORIE.match(zeile) !== null;
const tagVon = (zeile: string): string | null => TAG.match(zeile)?.g(1) ?? null;
const BOMS = new RegExp(`^${BOM_ZEICHEN}+`);

/** The lines before the second version heading. */
export function obersteVersion(zeilen: readonly string[]): string[] {
  let gesehen = false;
  for (const [i, zeile] of zeilen.entries())
    if (VERSION.match(zeile.replace(BOMS, '')) !== null) {
      if (gesehen) return zeilen.slice(0, i);
      gesehen = true;
    }
  return [...zeilen];
}

/** Errors for misplaced entries and blank lines in the top version. */
export function pruefeZeilen(zeilen: readonly string[]): string[] {
  const fehler: string[] = [];
  let vorher: [number, string | null] | null = null;
  let leerAb: number | null = null;
  for (const [i, zeile] of obersteVersion(zeilen).entries()) {
    const nr = i + 1;
    if (strip(zeile) === '') {
      if (leerAb === null) leerAb = nr;
      else fehler.push(`line ${nr}: remove the repeated blank line`);
      continue;
    }
    const leerLauf = leerAb;
    leerAb = null;
    if (istKategorie(zeile)) {
      vorher = null;
      continue;
    }
    if (!istEintrag(zeile)) continue;
    const tag = tagVon(zeile);
    if (vorher !== null) {
      const [vorNr, vorTag] = vorher;
      if (leerLauf === vorNr + 1) fehler.push(`line ${leerLauf}: remove the blank line between entries`);
      if (vorTag !== null && tag === null)
        fehler.push(`line ${nr}: untagged entry must come before [${vorTag}] (line ${vorNr})`);
      else if (vorTag !== null && tag !== null && vergleiche(tag.toLowerCase(), vorTag.toLowerCase()) < 0)
        fehler.push(`line ${nr}: [${tag}] must come before [${vorTag}] (line ${vorNr})`);
    }
    vorher = [nr, tag];
  }
  return fehler;
}

const zeilenende = (zeile: string): string => zeile.slice(zeile.replace(/[\r\n]+$/, '').length);

/** Entries of each top-version category stably sorted by tag, blank lines between entries dropped. */
export function ordneZeilen(zeilen: readonly string[]): string[] {
  const oben = obersteVersion(zeilen);
  const geordnet: string[] = [];
  for (const zeile of oben) {
    const letzte = geordnet.at(-1);
    if (strip(zeile) === '' && letzte !== undefined && strip(letzte) === '') continue;
    if (
      istEintrag(zeile) &&
      geordnet.length > 1 &&
      strip(at(geordnet, geordnet.length - 1)) === '' &&
      istEintrag(at(geordnet, geordnet.length - 2))
    )
      geordnet.pop();
    geordnet.push(zeile);
  }
  const gruppen: number[][] = [[]];
  for (const [i, zeile] of geordnet.entries())
    if (istKategorie(zeile)) gruppen.push([]);
    else if (istEintrag(zeile)) at(gruppen, gruppen.length - 1).push(i);
  for (const indizes of gruppen) {
    const sortiert = indizes
      .map(i => at(geordnet, i))
      .sort((a, b) => vergleiche(tagVon(a)?.toLowerCase() ?? '', tagVon(b)?.toLowerCase() ?? ''));
    for (const [k, i] of indizes.entries())
      geordnet[i] = at(sortiert, k).replace(/[\r\n]+$/, '') + zeilenende(at(geordnet, i));
  }
  return [...geordnet, ...zeilen.slice(oben.length)];
}

/** clean_entry of check_changelog.py: ' - ' bullet, single spaces, [A]/[B] tags, closing period. */
export function saubererEintrag(zeile: string): string {
  let text = strip(LEER.sub(' ', SPIEGELSTRICH.sub('', zeile)));
  const praefix = TAG_PRAEFIX.match(text);
  if (praefix !== null) {
    const tags = WORT.alle(praefix.g())
      .map(t => `[${t}]`)
      .join('/');
    text = rstrip(`${tags} ${text.slice(praefix.end())}`);
  }
  if (SATZENDE.search(text) !== null) text += '.';
  return ` - ${text}`;
}

/** The tidied lines and the removed duplicate entries; older versions stay intact. */
export function saubereZeilen(zeilen: readonly string[]): [string[], string[]] {
  const oben = obersteVersion(zeilen);
  const sauber: string[] = [];
  const entfernt: string[] = [];
  const gesehen = new Set<string>();
  let kategorie = '';
  for (const zeile of oben) {
    const ende = zeilenende(zeile);
    if (istKategorie(zeile)) {
      kategorie = strip(zeile);
      sauber.push(kategorie + ende);
    } else if (istEintrag(zeile)) {
      const eintrag = saubererEintrag(zeile);
      const schluessel = `${kategorie}\u0000${eintrag}`;
      if (gesehen.has(schluessel)) {
        entfernt.push(eintrag);
        continue;
      }
      gesehen.add(schluessel);
      sauber.push(eintrag + ende);
    } else sauber.push(rstrip(zeile) + ende);
  }
  return [[...sauber, ...zeilen.slice(oben.length)], entfernt];
}

/** Warnings for top-version entries that repeat an earlier entry word for word. */
export function doppelWarnungen(zeilen: readonly string[]): string[] {
  const erste = new Map<string, [number, string]>();
  const warnungen: string[] = [];
  let kategorie = '(no category)';
  for (const [i, zeile] of obersteVersion(zeilen).entries()) {
    if (istKategorie(zeile)) {
      kategorie = rstrip(strip(zeile).slice(0, -1));
      continue;
    }
    if (!istEintrag(zeile)) continue;
    const eintrag = saubererEintrag(zeile);
    const frueher = erste.get(eintrag);
    if (frueher === undefined) {
      erste.set(eintrag, [i + 1, kategorie]);
      continue;
    }
    const [nr, wo] = frueher;
    const hinweis = wo === kategorie ? '--fix removes it' : `keep one of ${wo} and ${kategorie}`;
    warnungen.push(`line ${i + 1}: warning: duplicate of line ${nr}; ${hinweis}`);
  }
  return warnungen;
}

/** Line numbers of the additions in a unified diff, counted in the new file. */
export function hinzugefuegteZeilen(diff: string): number[] {
  const nummern: number[] = [];
  let neu = 0;
  for (const roh of splitlines(diff)) {
    if (roh.startsWith('---') || roh.startsWith('+++')) continue;
    const hunk = HUNK.match(roh);
    if (hunk !== null) neu = Number(hunk.g(1));
    else if (roh.startsWith('+')) nummern.push(neu++);
    else if (!roh.startsWith('-')) neu++;
  }
  return nummern;
}

/** Errors for added entries longer than {@link MAX_ENTRY_LENGTH}. */
export function langeEintraege(zeilen: readonly string[], neu: readonly number[]): string[] {
  const oben = obersteVersion(zeilen);
  const fehler: string[] = [];
  for (const nr of [...new Set(neu)].sort((a, b) => a - b)) {
    if (nr < 1 || nr > oben.length) continue;
    const zeile = at(oben, nr - 1);
    if (!istEintrag(zeile)) continue;
    const laenge = codepunkte(rstrip(zeile));
    if (laenge > MAX_ENTRY_LENGTH)
      fehler.push(
        `line ${nr}: entry is ${laenge} characters; write one line per distinct change, at most ${MAX_ENTRY_LENGTH}`,
      );
  }
  return fehler;
}

function gestagtHinzugefuegt(pfad: string): number[] {
  try {
    const r = git(['diff', '--cached', '--unified=0', '--no-color', '--', pfad]);
    return r.status === 0 ? hinzugefuegteZeilen(r.stdout.toString('utf8')) : [];
  } catch {
    return [];
  }
}

/** check_changelog.py on each named changelog against its staged additions; 1 on an ordering or length error. */
export function pruefeChangelog(dateien: string[]): number {
  let ergebnis = 0;
  for (const pfad of dateien) {
    let zeilen: string[];
    try {
      const roh = readFileSync(pfad);
      zeilen = splitlines(dekodiere(startetMitBom(roh) ? roh.subarray(3) : roh).replace(/\r\n?/g, '\n'));
    } catch (fehler) {
      console.error(`${pfad}: Unreadable - ${fehler instanceof Error ? fehler.message : String(fehler)}`);
      ergebnis = 1;
      continue;
    }
    const fehler = [...pruefeZeilen(zeilen), ...langeEintraege(zeilen, gestagtHinzugefuegt(pfad))];
    const warnungen = doppelWarnungen(zeilen);
    const aufgeraeumt = ordneZeilen(saubereZeilen(zeilen)[0]);
    if (fehler.length === 0 && (aufgeraeumt.length !== zeilen.length || aufgeraeumt.some((z, i) => z !== zeilen[i])))
      warnungen.push('warning: run python3 tools/merge_changelog.py --fix to tidy entries');
    for (const text of [...fehler, ...warnungen]) console.error(`${pfad}: ${text}`);
    if (fehler.length > 0) {
      console.error(
        '\nKeep untagged entries first in each category, then [TAG] entries in alphabetical order, with one blank ' +
          'line between categories.\nQuick fix: python3 tools/merge_changelog.py --fix',
      );
      ergebnis = 1;
    }
  }
  return ergebnis;
}
