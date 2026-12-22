import { normalize, sep } from 'node:path';
import { ohneKommentar } from '../../pruefer/quellen.ts';
import { lstrip, re, rstrip, strip, zaehle } from '../../pruefer/py.ts';
import { at } from '../../pruefer/da.ts';
import { codepunkte, liesStreng, schreibeAtomar, schreibeText } from './datei.ts';
import { gestagteZeilen, StagedDiffError, wieImIndex } from './git.ts';

const RE_NO_SP_OPEN = re(String.raw`([^\s]+)\{|\{([^\s]+)`, { multiline: true, ignorecase: true });
const RE_NO_SP_CLOSE = re(String.raw`([^\s]+)\}|\}([^\s]+)`, { multiline: true, ignorecase: true });
const RE_LEERER_BLOCK = re(String.raw`\{\s*\}`);
const RE_LEER = re(String.raw`\s+`);
const RE_STRING_QUOTE = re(String.raw`(?<!\\)"`);
const RE_EQ_SEP = /={3,}/g;
const RE_TOKEN = /!=|<=|==|>=|\{\}|[{}=<>]/g;
const VERGLEICHE = new Set(['!=', '==', '>=', '<=']);
const REINDENT_ORDNER = new Set(['common', 'events', 'history', 'music']);

const FIXABLE = new Set([
  'Missing space before or after open brace',
  'Missing space before or after close brace',
  "Two spaces before or after '='",
  "Missing space before or after '='",
]);

const istLeer = (c: string): boolean => RE_LEER.match(c) !== null;
const verbinde = (text: string): string => strip(RE_LEER.sub(' ', text));

function istEscaped(text: string, index: number): boolean {
  let n = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) n++;
  return n % 2 === 1;
}

/** split_code_and_comment of validate_style.py: the code and the `#` comment outside quotes. */
export function codeUndKommentar(zeile: string): [string, string] {
  let imText = false;
  for (let i = 0; i < zeile.length; i++) {
    const c = zeile[i];
    if (c === '"' && !istEscaped(zeile, i)) imText = !imText;
    else if (c === '#' && !imText) return [zeile.slice(0, i), zeile.slice(i)];
  }
  return [zeile, ''];
}

/** blank_quoted_strings of shared_utils.py: string interiors become spaces, quotes and newlines stay. */
export function ohneStrings(text: string): string {
  if (!text.includes('"')) return text;
  const quotes = [...RE_STRING_QUOTE.finditer(text)].map(t => t.start());
  quotes.push(text.length);
  let aus = '';
  let fertig = 0;
  for (let i = 0; i + 1 < quotes.length; i += 2) {
    const auf = at(quotes, i);
    const zu = at(quotes, i + 1);
    const innen = text.slice(auf + 1, zu);
    aus += text.slice(fertig, auf + 1);
    aus += innen
      .split('\n')
      .map(teil => ' '.repeat(codepunkte(teil)))
      .join('\n');
    fertig = zu;
  }
  return aus + text.slice(fertig);
}

/** line_spacing_warnings of validate_style.py for one line. */
export function abstandsWarnungen(zeile: string): string[] {
  const warnungen: string[] = [];
  const [code] = codeUndKommentar(zeile);
  const nurCode = ohneStrings(code);
  const abstand = RE_LEERER_BLOCK.sub('', nurCode);
  if (nurCode.includes('{')) {
    const offen = zaehle(abstand, '{') - zaehle(abstand, ' {\n') - zaehle(abstand, ' { ');
    if (offen > 0 && RE_NO_SP_OPEN.search(abstand) !== null) warnungen.push('Missing space before or after open brace');
  }
  if (nurCode.includes('}')) {
    const offen = zaehle(abstand, '}') - zaehle(abstand, ' }\n') - zaehle(abstand, ' } ');
    if (offen > 0 && RE_NO_SP_CLOSE.search(abstand) !== null)
      warnungen.push('Missing space before or after close brace');
  }
  let quotes = 0;
  for (let i = 0; i < code.length; i++) if (code[i] === '"' && !istEscaped(code, i)) quotes++;
  if (quotes % 2 === 1) warnungen.push('Odd number of quotation marks');
  if (nurCode.includes('=')) {
    let offen = zaehle(nurCode, '=') - zaehle(nurCode, ' = ') - zaehle(nurCode, ' =\n');
    const doppelt = zaehle(nurCode, '  =') + zaehle(nurCode, '=  ');
    if (doppelt > 0) {
      warnungen.push("Two spaces before or after '='");
      offen -= doppelt;
    }
    if (offen !== 0) warnungen.push("Missing space before or after '='");
  }
  return warnungen;
}

function ohneMehrfachLeerAusserhalbStrings(text: string): string {
  if (!text.includes('"')) return verbinde(text);
  let aus = '';
  let imText = false;
  let leer = false;
  for (let i = 0; i < text.length; i++) {
    const c = at(text, i);
    if (c === '"' && (i === 0 || text[i - 1] !== '\\')) {
      imText = !imText;
      aus += c;
      leer = false;
    } else if (imText) aus += c;
    else if (istLeer(c)) {
      if (!leer) aus += ' ';
      leer = true;
    } else {
      aus += c;
      leer = false;
    }
  }
  return strip(aus);
}

/** normalize_spacing of shared_utils.py: single spaces around braces, assignments and comparisons. */
export function normalisiereAbstand(zeile: string): string {
  const code = ohneKommentar(zeile);
  const kommentar = strip(zeile.slice(code.length));
  const kern = strip(code);
  if (kern === '' || kern.startsWith('#')) return rstrip(zeile);
  const einzug = code.slice(0, code.length - lstrip(code).length);
  let rumpf: string;
  if (!code.includes('"')) rumpf = verbinde(code.replace(RE_TOKEN, ' $& '));
  else {
    let aus = '';
    let imText = false;
    for (let i = 0; i < code.length; i++) {
      const c = at(code, i);
      const zwei = code.slice(i, i + 2);
      if (c === '"' && (i === 0 || code[i - 1] !== '\\')) {
        imText = !imText;
        aus += c;
      } else if (imText) aus += c;
      else if (VERGLEICHE.has(zwei) || zwei === '{}') {
        aus += ` ${zwei} `;
        i++;
      } else if ('{}=<>'.includes(c)) aus += ` ${c} `;
      else aus += c;
    }
    rumpf = ohneMehrfachLeerAusserhalbStrings(aus);
  }
  return kommentar === '' ? `${einzug}${rumpf}` : rstrip(`${einzug}${rumpf} ${kommentar}`);
}

/** fix_line of fix_styling.py: the repaired line and the number of fixes in it. */
export function repariereZeile(zeile: string, kommentarAusrichtung = false): [string, number] {
  const ende = zeile.slice(zeile.replace(/[\r\n]+$/, '').length);
  const rumpf = zeile.slice(0, zeile.length - ende.length);
  let fixes = 0;
  let [code, kommentar] = codeUndKommentar(rumpf);
  const reparieren = abstandsWarnungen(rumpf).some(w => FIXABLE.has(w));
  let luecke = '';
  if (reparieren) {
    luecke = code.slice(rstrip(code).length);
    const neu = normalisiereAbstand(code);
    if (neu !== rstrip(code)) fixes++;
    code = neu;
  }
  if (kommentarAusrichtung && kommentar !== '') {
    if (strip(code) !== '') {
      const ausgerichtet = !reparieren && (luecke !== '' || rstrip(code) !== code);
      code = rstrip(code);
      luecke = '';
      kommentar = ` ${strip(kommentar)}`;
      if (ausgerichtet) fixes++;
    }
    const gekuerzt = kommentar.replace(RE_EQ_SEP, m => '-'.repeat(m.length));
    if (gekuerzt !== kommentar) fixes++;
    kommentar = gekuerzt;
  }
  return [code + luecke + kommentar + ende, fixes];
}

function klammern(text: string): [number, number] {
  const code = ohneKommentar(text);
  let auf = 0;
  let zu = 0;
  let imText = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '"' && (i === 0 || code[i - 1] !== '\\')) imText = !imText;
    else if (!imText && c === '{') auf++;
    else if (!imText && c === '}') zu++;
  }
  return [auf, zu];
}

/** reindent_by_brace_depth of shared_utils.py: tab depth from brace nesting alone. */
function nachKlammertiefe(zeilen: readonly string[]): string[] {
  let tiefe = 0;
  return zeilen.map(zeile => {
    const kern = strip(zeile);
    if (kern === '') return '';
    const [auf, zu] = klammern(kern);
    const diese = kern.startsWith('}') ? tiefe - 1 : tiefe;
    tiefe = Math.max(0, tiefe + auf - zu);
    return '\t'.repeat(Math.max(0, diese)) + kern;
  });
}

function imReindentBereich(datei: string): boolean {
  const teile = normalize(datei).split(sep).slice(0, -1);
  return !teile.includes('interface') && teile.some(t => REINDENT_ORDNER.has(t));
}

function einruecken(zeilen: readonly string[], nur: ReadonlySet<number> | null): [string[], number] {
  const ruempfe = zeilen.map(z => z.replace(/\r$/, ''));
  const eingerueckt = nachKlammertiefe(ruempfe);
  let fixes = 0;
  const aus = zeilen.map((zeile, i) => {
    const rumpf = at(ruempfe, i);
    const ohneEinzug = rumpf.replace(/^[ \t]+/, '');
    const soll = at(eingerueckt, i);
    const neu = soll.slice(0, soll.length - soll.replace(/^\t+/, '').length) + ohneEinzug;
    if (ohneEinzug === '' || neu === rumpf || (nur !== null && !nur.has(i + 1))) return zeile;
    fixes++;
    return neu + zeile.slice(rumpf.length);
  });
  return [aus, fixes];
}

/** clean_filepath of shared_utils.py: the path from its first mod directory on. */
export function kurzerPfad(pfad: string): string {
  for (const ordner of ['common', 'events', 'history', 'interface']) {
    const i = pfad.indexOf(ordner);
    if (i >= 0) return ordner + pfad.slice(i + ordner.length);
  }
  return pfad;
}

export interface Optionen {
  nur?: ReadonlySet<number> | null;
  einzug?: boolean;
  kommentarAusrichtung?: boolean;
  probe?: boolean;
}

export interface DateiErgebnis {
  datei: string;
  fixes: number;
  hinweise: string[];
}

/** fix_file of fix_styling.py: fixes one file, only the lines in `nur` when given. */
export function repariereDatei(datei: string, optionen: Optionen = {}): DateiErgebnis {
  const nur = optionen.nur ?? null;
  try {
    const inhalt = liesStreng(datei);
    let zeilen = inhalt.split('\n');
    let fixes = 0;
    const hinweise: string[] = [];
    if (optionen.einzug === true && imReindentBereich(datei)) [zeilen, fixes] = einruecken(zeilen, nur);
    const neu = zeilen.map((zeile, i) => {
      let aus = zeile;
      if (nur === null || nur.has(i + 1)) {
        const [repariert, n] = repariereZeile(zeile, optionen.kommentarAusrichtung === true);
        fixes += n;
        aus = repariert;
      }
      if (abstandsWarnungen(zeile).includes('Odd number of quotation marks'))
        hinweise.push(`  ${kurzerPfad(datei)}:${i + 1}: Possible missing quotation mark`);
      return aus;
    });
    if (nur === null) {
      while (neu.length > 0 && neu[neu.length - 1] === '') neu.pop();
      neu.push('');
    }
    const text = neu.join('\n');
    if (optionen.probe !== true && text !== inhalt) schreibeText(datei, text);
    return { datei, fixes, hinweise };
  } catch (fehler) {
    return { datei, fixes: 0, hinweise: [`  Error processing ${datei}: ${meldung(fehler)}`] };
  }
}

/** _fix_staged_lines of fix_styling.py: fixes the staged lines of a file whose worktree equals its index. */
export function repariereGestagt(datei: string, optionen: Optionen = {}): DateiErgebnis {
  let nur: Set<number>;
  try {
    wieImIndex(datei);
    nur = gestagteZeilen(datei);
  } catch (fehler) {
    if (!(fehler instanceof StagedDiffError)) throw fehler;
    return { datei, fixes: 0, hinweise: [`  Error: ${fehler.message}`] };
  }
  return repariereDatei(datei, { ...optionen, nur });
}

/** fix_trailing_whitespace of fix_styling.py: 1 when it trimmed (or would trim) staged lines or failed. */
export function kuerzeZeilenenden(datei: string, probe = false): number {
  try {
    wieImIndex(datei);
    const geaendert = gestagteZeilen(datei);
    const inhalt = liesStreng(datei, false);
    const zeilen = inhalt.split('\n');
    for (const n of geaendert) {
      const zeile = at(zeilen, n - 1);
      const rumpf = zeile.replace(/\r$/, '');
      zeilen[n - 1] = rumpf.replace(/[ \t]+$/, '') + zeile.slice(rumpf.length);
    }
    const text = zeilen.join('\n');
    if (text !== inhalt) {
      if (!probe) schreibeAtomar(datei, Buffer.from(text, 'utf8'));
      console.log(`${probe ? 'Would fix' : 'Fixing'} ${datei}`);
      return 1;
    }
  } catch (fehler) {
    console.error(`${datei}: ${meldung(fehler)}`);
    return 1;
  }
  return 0;
}

/** The message of a thrown value. */
export const meldung = (fehler: unknown): string => (fehler instanceof Error ? fehler.message : String(fehler));
