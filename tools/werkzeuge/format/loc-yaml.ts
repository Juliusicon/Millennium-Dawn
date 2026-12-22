import { readFileSync } from 'node:fs';
import { lstrip, re, strip } from '../../pruefer/py.ts';
import { at } from '../../pruefer/da.ts';
import { BOM, dekodiere, schreibeAtomar, startetMitBom } from './datei.ts';

const SMART_QUOTES: readonly [string, string][] = [
  ['“', '"'],
  ['”', '"'],
  ['‘', "'"],
  ['’', "'"],
];

const RE_VERSION = re(String.raw`^\s*\S+:\d+\s+"`);
const RE_COLON = re(String.raw`^\s*\S+:"`);
const RE_EINZUG = re(String.raw`^( +)\S`);
const RE_WERT = re(String.raw`^\s*\S+:[\d\s]*"`);
const RE_PRAEFIX = re(String.raw`^(\s*\S+:\s*)"`);
const RE_PRAEFIX_VERSION = re(String.raw`^(\s*\S+:\d*\s*)"`);
const RE_FIX_VERSION = re(String.raw`^(\s*\S+):\d+(\s+")`);
const RE_FIX_COLON = re(String.raw`^(\s*\S+):"`);

/** One finding of check_line in fix_loc_yaml.py: line, issue type, description. */
export type LocProblem = [number, string, string];

const repr = (c: string): string => `'${c}'`;

/** check_line of fix_loc_yaml.py: the fixable issues of one localisation line. */
export function pruefeLocZeile(zeile: string, nummer: number): LocProblem[] {
  const probleme: LocProblem[] = [];
  const kern = strip(zeile);
  if (zeile.includes('\t')) probleme.push([nummer, 'tab', 'tab character found']);
  const quote = SMART_QUOTES.find(([c]) => zeile.includes(c));
  if (quote !== undefined) probleme.push([nummer, 'smart_quote', `smart quote ${repr(quote[0])} found`]);
  if (kern === '' || kern.startsWith('#')) return probleme;
  if (RE_VERSION.match(zeile) !== null) probleme.push([nummer, 'version_key', 'version-number key format']);
  if (RE_COLON.match(zeile) !== null) probleme.push([nummer, 'colon_space', 'missing space after colon']);
  const einzug = RE_EINZUG.match(zeile);
  if (einzug !== null && einzug.g(1).length > 1)
    probleme.push([nummer, 'indent', `${einzug.g(1).length} spaces instead of 1`]);
  if (RE_WERT.match(zeile) !== null) {
    const nachDoppelpunkt = zeile.slice(zeile.indexOf(':') + 1);
    let quotes = 0;
    for (let j = 0; j < nachDoppelpunkt.length; j++) {
      if (nachDoppelpunkt[j] === '\\') j++;
      else if (nachDoppelpunkt[j] === '"') quotes++;
    }
    if (quotes % 2 !== 0) probleme.push([nummer, 'missing_close_quote', 'value has no closing quote']);
  }
  const treffer = RE_PRAEFIX.match(zeile) ?? RE_PRAEFIX_VERSION.match(zeile);
  if (treffer !== null) {
    const rest = zeile.slice(treffer.end() - 1);
    const letzte = rest.lastIndexOf('"');
    if (rest.length >= 2 && letzte > 0) {
      const innen = rest.slice(1, letzte);
      for (let i = 0; i < innen.length; i++) {
        if (innen[i] === '\\' && innen[i + 1] === '"') {
          i++;
          continue;
        }
        if (innen[i] === '"') {
          probleme.push([nummer, 'unescaped_quote', `...${innen.slice(Math.max(0, i - 20), i + 20)}...`]);
          break;
        }
      }
    }
  }
  return probleme;
}

/** fix_line of fix_loc_yaml.py: one localisation line with every fixable issue repaired. */
export function repariereLocZeile(eingabe: string): string {
  const kern = strip(eingabe);
  let zeile = eingabe.replaceAll('\t', ' ');
  for (const [c, ersatz] of SMART_QUOTES) zeile = zeile.replaceAll(c, ersatz);
  if (kern === '' || kern.startsWith('#')) return zeile;
  const einzug = RE_EINZUG.match(zeile);
  if (einzug !== null && einzug.g(1).length > 1) zeile = ` ${lstrip(zeile)}`;
  let m = RE_FIX_VERSION.match(zeile);
  if (m !== null) zeile = `${m.g(1)}:${m.g(2)}${zeile.slice(m.end())}`;
  m = RE_FIX_COLON.match(zeile);
  if (m !== null) zeile = `${m.g(1)}: "${zeile.slice(m.end())}`;
  m = RE_PRAEFIX.match(zeile);
  if (m !== null) {
    const praefix = zeile.slice(0, m.end());
    const rest = zeile.slice(m.end());
    const letzte = rest.lastIndexOf('"');
    if (letzte >= 0) {
      const innen = rest.slice(0, letzte);
      let neu = '';
      for (let i = 0; i < innen.length; i++) {
        if (innen[i] === '\\' && innen[i + 1] === '"') {
          neu += '\\"';
          i++;
        } else neu += innen[i] === '"' ? '\\"' : at(innen, i);
      }
      zeile = praefix + neu + rest.slice(letzte);
    }
  }
  return zeile;
}

/** fix_loc_yaml.py --fix over the named files; 1 when a file is not valid UTF-8. */
export function repariereLocYaml(dateien: string[]): number {
  let gesamt = 0;
  let ungueltig = 0;
  for (const datei of dateien) {
    const roh = readFileSync(datei);
    const mitBom = startetMitBom(roh);
    let inhalt: string;
    try {
      inhalt = dekodiere(mitBom ? roh.subarray(3) : roh);
    } catch (fehler) {
      console.error(
        `  ${datei}: invalid UTF-8 (${fehler instanceof Error ? fehler.message : String(fehler)}); skipping`,
      );
      ungueltig++;
      continue;
    }
    const zeilen = inhalt.split('\n');
    const probleme = zeilen.flatMap((z, i) => pruefeLocZeile(z, i + 1));
    if (probleme.length === 0) continue;
    const neu = Buffer.from(zeilen.map(repariereLocZeile).join('\n'), 'utf8');
    const bytes = mitBom ? Buffer.concat([BOM, neu]) : neu;
    if (!bytes.equals(roh)) schreibeAtomar(datei, bytes);
    const anzahl = new Map<string, number>();
    for (const [, typ] of probleme) anzahl.set(typ, (anzahl.get(typ) ?? 0) + 1);
    const summe = [...anzahl]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([typ, n]) => `${n} ${typ}`)
      .join(', ');
    console.log(`  Fixed ${datei}: ${summe}`);
    gesamt += probleme.length;
  }
  if (ungueltig > 0)
    console.error(
      `\n${ungueltig} file(s) could not be decoded as UTF-8 and were skipped; fix the invalid byte(s) manually.`,
    );
  if (gesamt > 0) console.log(`\nFixed ${gesamt} issue(s).`);
  return ungueltig > 0 ? 1 : 0;
}
