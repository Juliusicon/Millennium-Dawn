import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { extname, basename } from 'node:path';
import * as yaml from 'prettier/plugins/yaml';
import { sortiert, uebersetze } from '../../pruefer/py.ts';
import { at } from '../../pruefer/da.ts';
import { BOM, dekodiere, schreibeAtomar, startetMitBom } from './datei.ts';
import { git, gitZeilen, hinzugefuegt, imMerge } from './git.ts';
import { kuerzeZeilenenden, meldung, repariereGestagt } from './styling.ts';
import { pruefeChangelog } from './changelog.ts';
import { repariereLocYaml } from './loc-yaml.ts';

/** One pre-commit hook: its file filter and its run over the matching repo-relative paths. */
export interface Haken {
  id: string;
  dateien?: RegExp;
  ohne?: RegExp;
  typ?: 'text' | 'yaml' | 'json';
  lauf: (dateien: string[]) => number | Promise<number>;
}

const TEXT_ENDUNGEN = new Set(
  'astro cjs css csv gitattributes gitignore editorconfig ini js json lua map md mdx mjs prettierignore py sh toml ts txt yaml yml'.split(
    ' ',
  ),
);
const BINAER_ENDUNGEN = new Set('bmp jpeg jpg png tgz ttf wav zip'.split(' '));
const TEXT_NAMEN = new Set(['LICENSE', 'Makefile', '.gitignore', '.gitattributes', '.editorconfig', '.prettierignore']);
const BINAER_BYTES = new Set([...Array(32).keys(), 0x7f].filter(b => ![7, 8, 9, 10, 11, 12, 13, 27].includes(b)));

/** identify's text/binary tag: by name or extension where it knows one, else from the first KiB of content. */
export function istText(pfad: string): boolean {
  const name = basename(pfad);
  const endung = extname(name).slice(1).toLowerCase();
  if (TEXT_NAMEN.has(name) || TEXT_ENDUNGEN.has(endung)) return true;
  if (BINAER_ENDUNGEN.has(endung)) return false;
  return !readFileSync(pfad)
    .subarray(0, 1024)
    .some(b => BINAER_BYTES.has(b));
}

/** identify's tags this runner filters on. */
export function hatTyp(pfad: string, typ: NonNullable<Haken['typ']>): boolean {
  const endung = extname(pfad).slice(1).toLowerCase();
  if (typ === 'yaml') return endung === 'yml' || endung === 'yaml';
  if (typ === 'json') return endung === 'json';
  return istText(pfad);
}

function bytesVon(pfad: string): Buffer {
  return readFileSync(pfad);
}

const ASSET_ORDNER = String.raw`^(gfx|map|interface|music|sound)/`;
const LOC_ENGLISCH = /localisation\/english\/.*\.yml$|localisation\/.*_l_english\.yml$/;

function trailingWhitespace(dateien: string[]): number {
  return Math.max(0, ...dateien.map(d => kuerzeZeilenenden(d)));
}

function locKodierung(dateien: string[]): number {
  let fehler = 0;
  let geschrieben = 0;
  const gemeldet: string[] = [];
  for (const d of dateien) {
    const bytes = bytesVon(d);
    const doppelt = startetMitBom(bytes) && startetMitBom(bytes.subarray(3));
    if (startetMitBom(bytes) && !doppelt) {
      try {
        dekodiere(bytes.subarray(3));
        gemeldet.push(`${d}: Correct UTF-8 with BOM encoding`);
      } catch (e) {
        console.error(`${d}: Invalid UTF-8 encoding: ${meldung(e)}`);
        fehler++;
      }
      continue;
    }
    let rumpf = bytes;
    while (startetMitBom(rumpf)) rumpf = rumpf.subarray(3);
    try {
      dekodiere(rumpf);
    } catch (e) {
      console.error(`${d}: Cannot fix - invalid UTF-8: ${meldung(e)}`);
      fehler++;
      continue;
    }
    schreibeAtomar(d, Buffer.concat([BOM, rumpf]));
    geschrieben++;
    gemeldet.push(`${d}: Normalized UTF-8 BOM`);
  }
  for (const z of gemeldet) console.log(z);
  if (dateien.length > 1)
    console.log(`\nSummary: ${dateien.length - fehler - geschrieben} valid, ${geschrieben} fixed, ${fehler} errors`);
  return fehler > 0 ? 1 : 0;
}

function endOfFile(dateien: string[]): number {
  let ergebnis = 0;
  for (const d of dateien) {
    const b = bytesVon(d);
    if (b.length === 0) continue;
    const istEnde = (i: number): boolean => b[i] === 0x0a || b[i] === 0x0d;
    let neu: Buffer | null = null;
    if (!istEnde(b.length - 1)) neu = Buffer.concat([b, Buffer.from('\n')]);
    else {
      let ende = b.length;
      while (ende > 0 && istEnde(ende - 1)) ende--;
      if (ende === 0) neu = Buffer.alloc(0);
      else {
        const rest = b.subarray(ende).toString('latin1');
        const folge = ['\n', '\r\n', '\r'].find(f => rest.startsWith(f)) ?? '';
        if (rest !== folge) neu = b.subarray(0, ende + folge.length);
      }
    }
    if (neu !== null) {
      schreibeAtomar(d, neu);
      console.log(`Fixing ${d}`);
      ergebnis = 1;
    }
  }
  return ergebnis;
}

/** `bytes.splitlines(keepends=True)`: lines end at `\r\n`, `\n` or `\r`. */
function bytesZeilen(b: Buffer): Buffer[] {
  const zeilen: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 0x0d && b[i + 1] === 0x0a) i++;
    else if (b[i] !== 0x0a && b[i] !== 0x0d) continue;
    zeilen.push(b.subarray(start, i + 1));
    start = i + 1;
  }
  if (start < b.length) zeilen.push(b.subarray(start));
  return zeilen;
}

function zeilenendenLf(dateien: string[]): number {
  let ergebnis = 0;
  for (const d of dateien) {
    const zeilen = bytesZeilen(bytesVon(d));
    const fremd = zeilen.some(z => z.at(-1) === 0x0d || (z.at(-1) === 0x0a && z.at(-2) === 0x0d));
    if (!fremd) continue;
    const ohneEnde = (z: Buffer): Buffer => {
      let ende = z.length;
      while (ende > 0 && (z[ende - 1] === 0x0a || z[ende - 1] === 0x0d)) ende--;
      return z.subarray(0, ende);
    };
    schreibeAtomar(d, Buffer.concat(zeilen.flatMap(z => [ohneEnde(z), Buffer.from('\n')])));
    console.log(`${d}: fixed mixed line endings`);
    ergebnis = 1;
  }
  return ergebnis;
}

const DRUCKBAR = /[^\t\n\r\x20-\x7E\x85\xA0-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const YAML_PARSER: { parse(text: string, optionen: object): unknown } = yaml.parsers.yaml;

const feld = (knoten: unknown, name: string): unknown =>
  typeof knoten === 'object' && knoten !== null ? Reflect.get(knoten, name) : undefined;
const kinder = (knoten: unknown): unknown[] => {
  const liste = feld(knoten, 'children');
  return Array.isArray(liste) ? liste : [];
};

function doppelteSchluessel(knoten: unknown): string | null {
  if (feld(knoten, 'type') === 'mapping') {
    const gesehen = new Set<string>();
    for (const eintrag of kinder(knoten)) {
      const k = feld(kinder(kinder(eintrag)[0])[0], 'value');
      if (typeof k !== 'string') continue;
      if (gesehen.has(k)) return `found duplicate key "${k}"`;
      gesehen.add(k);
    }
  }
  for (const kind of kinder(knoten)) {
    const fund = doppelteSchluessel(kind);
    if (fund !== null) return fund;
  }
  return null;
}

async function yamlFehler(text: string): Promise<string | null> {
  const ungueltig = DRUCKBAR.exec(text);
  if (ungueltig !== null) return `unacceptable character #x${da4(ungueltig[0])}: special characters are not allowed`;
  let wurzel: unknown;
  try {
    wurzel = await YAML_PARSER.parse(text, {});
  } catch (e) {
    return meldung(e);
  }
  if (kinder(wurzel).length > 1) return 'expected a single document in the stream';
  return doppelteSchluessel(wurzel);
}

const da4 = (zeichen: string): string => (zeichen.codePointAt(0) ?? 0).toString(16).padStart(4, '0');

async function checkYaml(dateien: string[]): Promise<number> {
  let ergebnis = 0;
  for (const d of dateien) {
    let text: string;
    try {
      text = dekodiere(bytesVon(d)).replace(/\r\n?/g, '\n');
    } catch (e) {
      console.log(`${d}: ${meldung(e)}`);
      ergebnis = 1;
      continue;
    }
    const fehler = await yamlFehler(text);
    if (fehler !== null) {
      console.log(`${d}: ${fehler}`);
      ergebnis = 1;
    }
  }
  return ergebnis;
}

function checkJson(dateien: string[]): number {
  let ergebnis = 0;
  for (const d of dateien) {
    try {
      const b = bytesVon(d);
      new JsonLeser(dekodiere(startetMitBom(b) ? b.subarray(3) : b)).dokument();
    } catch (e) {
      console.log(`${d}: Failed to json decode (${meldung(e)})`);
      ergebnis = 1;
    }
  }
  return ergebnis;
}

const ZAHL_ODER_WORT = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?|true|false|null|NaN|Infinity|-Infinity/y;
const JSON_STRING = /"(?:[^"\\]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"/y;

/** Python's `json.load` grammar: NaN and Infinity allowed, control characters in strings and duplicate keys not. */
class JsonLeser {
  #i = 0;
  readonly #t: string;
  constructor(text: string) {
    this.#t = text;
  }
  dokument(): void {
    this.#wert();
    this.#leer();
    if (this.#i < this.#t.length) this.#fehler('Extra data');
  }
  #fehler(text: string): never {
    const vorher = this.#t.slice(0, this.#i);
    const zeile = vorher.split('\n').length;
    throw new Error(`${text}: line ${zeile} column ${this.#i - vorher.lastIndexOf('\n')} (char ${this.#i})`);
  }
  #leer(): void {
    while (' \t\n\r'.includes(this.#t[this.#i] ?? 'x')) this.#i++;
  }
  #wert(): void {
    this.#leer();
    const c = this.#t[this.#i];
    if (c === '{') this.#objekt();
    else if (c === '[') this.#liste();
    else if (c === '"') this.#string();
    else {
      ZAHL_ODER_WORT.lastIndex = this.#i;
      const m = ZAHL_ODER_WORT.exec(this.#t);
      if (m === null) this.#fehler('Expecting value');
      this.#i += m[0].length;
    }
  }
  #objekt(): void {
    this.#i++;
    this.#leer();
    const gesehen = new Set<string>();
    if (this.#t[this.#i] === '}') {
      this.#i++;
      return;
    }
    for (;;) {
      this.#leer();
      if (this.#t[this.#i] !== '"') this.#fehler('Expecting property name enclosed in double quotes');
      const k = this.#string();
      if (gesehen.has(k)) throw new Error(`Duplicate key: ${k}`);
      gesehen.add(k);
      this.#leer();
      if (this.#t[this.#i] !== ':') this.#fehler("Expecting ':' delimiter");
      this.#i++;
      this.#wert();
      this.#leer();
      const c = this.#t[this.#i++];
      if (c === '}') return;
      if (c !== ',') {
        this.#i--;
        this.#fehler("Expecting ',' delimiter");
      }
    }
  }
  #liste(): void {
    this.#i++;
    this.#leer();
    if (this.#t[this.#i] === ']') {
      this.#i++;
      return;
    }
    for (;;) {
      this.#wert();
      this.#leer();
      const c = this.#t[this.#i++];
      if (c === ']') return;
      if (c !== ',') {
        this.#i--;
        this.#fehler("Expecting ',' delimiter");
      }
    }
  }
  #string(): string {
    JSON_STRING.lastIndex = this.#i;
    const m = JSON_STRING.exec(this.#t);
    if (m === null) this.#fehler('Unterminated string or invalid control character');
    this.#i += m[0].length;
    const wert: unknown = JSON.parse(m[0]);
    return String(wert);
  }
}

const KONFLIKT = ['<<<<<<< ', '======= ', '=======\r\n', '=======\n', '>>>>>>> '];

function mergeKonflikt(dateien: string[]): number {
  if (!imMerge()) return 0;
  let ergebnis = 0;
  for (const d of dateien) {
    const b = bytesVon(d).toString('latin1');
    const zeilen = b.split(/(?<=\n)/);
    zeilen.forEach((zeile, i) => {
      for (const muster of KONFLIKT)
        if (zeile.startsWith(muster)) {
          console.log(`${d}:${i + 1}: Merge conflict string '${muster.trim()}' found`);
          ergebnis = 1;
        }
    });
  }
  return ergebnis;
}

const LFS_FILTER = (dateien: string[]): string[] => {
  if (dateien.length === 0) return [];
  const r = git(['check-attr', 'filter', '-z', '--stdin'], { eingabe: dateien.join('\0') });
  const teile = r.stdout
    .toString('utf8')
    .replace(/^\0+|\0+$/g, '')
    .split('\0');
  const lfs = new Set<string>();
  for (let i = 0; i + 2 < teile.length; i += 3) if (teile[i + 2] === 'lfs') lfs.add(at(teile, i));
  return dateien.filter(d => !lfs.has(d));
};

function grosseDateien(dateien: string[]): number {
  const neu = hinzugefuegt();
  let ergebnis = 0;
  for (const d of LFS_FILTER([...new Set(dateien)]).filter(x => neu.has(x))) {
    const kb = Math.ceil(statSync(d).size / 1024);
    if (kb > 100000) {
      console.log(`${d} (${kb} KB) exceeds 100000 KB.`);
      ergebnis = 1;
    }
  }
  return ergebnis;
}

function eltern(datei: string): string[] {
  const teile = datei.split('/');
  teile.pop();
  const aus: string[] = [];
  while (teile.length > 0) {
    aus.push(teile.join('/'));
    teile.pop();
  }
  return aus;
}

function grossKlein(dateien: string[]): number {
  const mitOrdnern = (menge: Set<string>): Set<string> => new Set([...menge, ...[...menge].flatMap(eltern)]);
  const repo = mitOrdnern(new Set(gitZeilen(['ls-files'])));
  const relevant = mitOrdnern(new Set([...dateien, ...hinzugefuegt()]));
  for (const r of relevant) repo.delete(r);
  const klein = (menge: Iterable<string>): Set<string> => new Set([...menge].map(x => x.toLowerCase()));
  const relevantKlein = klein(relevant);
  const konflikte = new Set([...klein(repo)].filter(x => relevantKlein.has(x)));
  const offen = klein(relevant);
  for (const r of relevant) {
    if (offen.has(r.toLowerCase())) offen.delete(r.toLowerCase());
    else konflikte.add(r.toLowerCase());
  }
  if (konflikte.size === 0) return 0;
  for (const d of sortiert(new Set([...repo, ...relevant].filter(x => konflikte.has(x.toLowerCase())))))
    console.log(`Case-insensitivity conflict found: ${d}`);
  return 1;
}

function windowsNamen(dateien: string[]): number {
  if (dateien.length === 0) return 0;
  console.log('Illegal Windows filenames detected');
  for (const d of dateien) console.log(d);
  return 1;
}

function bomEntfernen(dateien: string[]): number {
  let ergebnis = 0;
  for (const d of dateien) {
    const b = bytesVon(d);
    if (!startetMitBom(b)) continue;
    try {
      dekodiere(b.subarray(3));
    } catch (e) {
      console.error(`${d}: ${meldung(e)}`);
      ergebnis = 1;
      continue;
    }
    schreibeAtomar(d, b.subarray(3));
    console.log(`${d}: removed byte-order marker`);
    ergebnis = 1;
  }
  return ergebnis;
}

const PRETTIER_STAPEL = 200;

const prettier = (zusatz: string[]) => (dateien: string[]) => {
  let ergebnis = 0;
  for (let i = 0; i < dateien.length; i += PRETTIER_STAPEL) {
    const stapel = dateien.slice(i, i + PRETTIER_STAPEL);
    const r = spawnSync(
      process.execPath,
      ['node_modules/prettier/bin/prettier.cjs', '--write', '--ignore-unknown', ...zusatz, ...stapel],
      { stdio: 'inherit' },
    );
    if (r.status !== 0) ergebnis = 1;
  }
  return ergebnis;
};

function modKodierung(dateien: string[]): number {
  let fehler = 0;
  for (const d of dateien) {
    try {
      dekodiere(bytesVon(d));
      console.log(`${d}: Valid UTF-8 encoding`);
    } catch (e) {
      console.error(`${d}: Invalid UTF-8 encoding - ${meldung(e)}`);
      fehler++;
    }
  }
  if (dateien.length > 1) console.log(`\nSummary: ${dateien.length - fehler} valid, ${fehler} errors`);
  return fehler > 0 ? 1 : 0;
}

const STYLING_ORDNER = ['common', 'events', 'history', 'music', 'interface'];

function fixStyling(dateien: string[]): number {
  const gestagt = new Set(gitZeilen(['diff', '--cached', '--name-only', '--diff-filter=ACMRT']));
  let ergebnis = 0;
  for (const d of dateien.filter(x => gestagt.has(x) && STYLING_ORDNER.some(o => x.startsWith(`${o}/`)))) {
    const { fixes, hinweise } = repariereGestagt(d);
    if (fixes > 0) console.log(`  ${d}: fixed ${fixes} spacing issue(s)`);
    for (const h of hinweise) console.log(h);
    if (hinweise.some(h => h.trimStart().startsWith('Error'))) ergebnis = 1;
  }
  return ergebnis;
}

/** The format hooks in the order `.pre-commit-config.yaml` ran them. */
export const HAKEN: readonly Haken[] = [
  {
    id: 'md-trailing-whitespace',
    typ: 'text',
    ohne: new RegExp(String.raw`\.mod$|${ASSET_ORDNER}`),
    lauf: trailingWhitespace,
  },
  { id: 'fix-localization-encoding', dateien: LOC_ENGLISCH, lauf: locKodierung },
  { id: 'fix-loc-yaml', dateien: LOC_ENGLISCH, lauf: repariereLocYaml },
  { id: 'end-of-file-fixer', typ: 'text', ohne: new RegExp(String.raw`\.mod$|${ASSET_ORDNER}`), lauf: endOfFile },
  { id: 'mixed-line-ending', typ: 'text', ohne: new RegExp(String.raw`\.mod$|${ASSET_ORDNER}`), lauf: zeilenendenLf },
  { id: 'check-yaml', typ: 'yaml', dateien: /localisation\/english\/.*\.yml$/, lauf: checkYaml },
  { id: 'check-json', typ: 'json', dateien: /\.json$/, lauf: checkJson },
  { id: 'check-merge-conflict', typ: 'text', lauf: mergeKonflikt },
  { id: 'check-added-large-files', lauf: grosseDateien },
  { id: 'check-case-conflict', lauf: grossKlein },
  {
    id: 'check-illegal-windows-names',
    dateien: new RegExp(
      uebersetze(
        String.raw`((^|/)(CON|PRN|AUX|NUL|COM[\d¹²³]|LPT[\d¹²³])(\.|/|$)|[<>:\"\\|?*\x00-\x1F]|/[^/]*[\.\s]/|[^/]*[\.\s]$)`,
        { ignorecase: true },
      ),
      'iu',
    ),
    lauf: windowsNamen,
  },
  {
    id: 'fix-byte-order-marker',
    typ: 'text',
    ohne: new RegExp(String.raw`localisation/.*\.yml$|${ASSET_ORDNER}`),
    lauf: bomEntfernen,
  },
  { id: 'prettier', typ: 'text', dateien: /\.md$/, lauf: prettier(['--prose-wrap=preserve', '--print-width=120']) },
  { id: 'prettier', typ: 'yaml', dateien: /^docs\/.*\.yml$/, lauf: prettier(['--print-width=120']) },
  { id: 'check-mod-file-encoding', dateien: /\.mod$/, lauf: modKodierung },
  { id: 'check-changelog', dateien: /^Changelog\.txt$/, lauf: pruefeChangelog },
  {
    id: 'md-fix-styling',
    dateien: /\.txt$/,
    ohne: /Changelog\.txt$|AUTHORS\.txt$|descriptions.*\.txt$/,
    lauf: fixStyling,
  },
];
