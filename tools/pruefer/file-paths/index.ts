import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { Befund, Lauf, Pruefer } from '../befund.ts';
import { melde, type Ergebnis } from '../ergebnis.ts';
import { findeHoi4 } from '../hoi4.ts';
import { re, sortiert, splitlines, strip, vergleiche } from '../py.ts';

/** The folders HOI4 loads content from; a tracked path outside them never ships. */
export const CONTENT_ROOTS = [
  'common',
  'descriptions',
  'events',
  'gfx',
  'history',
  'interface',
  'localisation',
  'map',
  'music',
  'portraits',
  'sound',
  'tests',
  'tutorial',
] as const;

const PRAEFIXE = CONTENT_ROOTS.map(r => `${r}/`);
const MANIFEST = new URL('../../validation/vanilla_paths.txt', import.meta.url);
const REPLACE_PATH = re(String.raw`replace_path\s*=\s*"([^"]+)"`);
const WINDOWS_ZEICHEN = '<>:"|?*';
const WINDOWS_RESERVIERT = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
]);
const KUNST = 'gfx/';
const ARBEITSDATEIEN = new Set(['.psd', '.xcf', '.tif', '.tiff']);
const UNKOMPRIMIERT = new Set(['.png', '.jpg', '.jpeg']);
const SCRIPTED_LOC = 'common/scripted_localisation/';
const NUMMER = /^[0-9]{2}_/;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

function liesStreng(pfad: string | URL): string | undefined {
  try {
    return UTF8.decode(readFileSync(pfad));
  } catch {
    return undefined;
  }
}

/** parse_checksum_manifest: the (directory, extension, recurse) rules of the game's checksum_manifest.txt. */
export function checksumRegeln(text: string): [string, string, boolean][] {
  const regeln: [string, string, boolean][] = [];
  let name: string | undefined;
  let tief = true;
  for (const roh of splitlines(text)) {
    const zeile = strip(roh);
    if (zeile === 'directory') {
      name = undefined;
      tief = true;
      continue;
    }
    const gleich = zeile.indexOf('=');
    const schluessel = strip(gleich < 0 ? zeile : zeile.slice(0, gleich));
    const wert = gleich < 0 ? '' : strip(zeile.slice(gleich + 1));
    if (schluessel === 'name') name = wert;
    else if (schluessel === 'sub_directories') tief = wert === 'yes';
    else if (schluessel === 'file_extension' && name) regeln.push([name, wert.toLowerCase(), tief]);
  }
  return regeln;
}

const istOrdner = (pfad: string): boolean => {
  try {
    return statSync(pfad).isDirectory();
  } catch {
    return false;
  }
};

function* inhaltsWurzeln(install: string): Generator<string> {
  yield install;
  for (const gruppe of ['dlc', 'integrated_dlc']) {
    const basis = join(install, gruppe);
    if (!istOrdner(basis)) continue;
    for (const name of sortiert(readdirSync(basis))) if (istOrdner(join(basis, name))) yield join(basis, name);
  }
}

function sammleUnter(wurzel: string, relativ: string, endung: string, tief: boolean, aus: Set<string>): void {
  let eintraege;
  try {
    eintraege = readdirSync(join(wurzel, relativ), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of eintraege) {
    if (e.isSymbolicLink() && istOrdner(join(wurzel, relativ, e.name))) continue;
    if (e.isDirectory()) {
      if (tief) sammleUnter(wurzel, `${relativ}/${e.name}`, endung, tief, aus);
    } else if (e.name.toLowerCase().endsWith(endung)) aus.add(`${relativ}/${e.name}`);
  }
}

/** collect_vanilla_paths: every checksummed path of the install and its DLC roots, relative to their root. */
export function vanillaPfade(install: string): Set<string> {
  const text = liesStreng(join(install, 'checksum_manifest.txt'));
  const pfade = new Set<string>();
  if (text === undefined) return pfade;
  const regeln = checksumRegeln(text);
  for (const wurzel of inhaltsWurzeln(install))
    for (const [name, endung, tief] of regeln)
      if (istOrdner(join(wurzel, name))) sammleUnter(wurzel, name, endung, tief, pfade);
  return pfade;
}

function manifestPfade(): Set<string> {
  const text = liesStreng(MANIFEST);
  if (text === undefined) return new Set();
  return new Set(
    text
      .split('\n')
      .filter(z => strip(z) !== '' && !z.startsWith('#'))
      .map(strip),
  );
}

function indexPfade(mod: string): string[] | undefined {
  const r = spawnSync('git', ['-C', mod, 'ls-files', '-z'], { maxBuffer: 256 * 1024 * 1024 });
  if (r.error !== undefined || r.status !== 0) return undefined;
  return r.stdout
    .toString('utf8')
    .split('\0')
    .filter(p => PRAEFIXE.some(v => p.startsWith(v)));
}

function ersetzteOrdner(mod: string): Set<string> {
  const text = liesStreng(join(mod, 'descriptor.mod'));
  if (text === undefined) return new Set();
  return new Set(REPLACE_PATH.alle(text).map(w => w.replace(/^\/+|\/+$/g, '')));
}

const ordnerVon = (pfad: string): string => posix.dirname(pfad).replace(/^\.$/, '');

const kleinIndex = (namen: Iterable<string>): Map<string, string> => new Map([...namen].map(n => [n.toLowerCase(), n]));

function nurFallAnders(ref: string, index: ReadonlyMap<string, string>): string | undefined {
  const treffer = index.get(ref.toLowerCase());
  return treffer !== undefined && treffer !== ref ? treffer : undefined;
}

/** case_collision_groups: groups of paths only a case-insensitive filesystem would merge, sorted. */
export function fallKollisionen(pfade: Iterable<string>): string[][] {
  const eimer = new Map<string, string[]>();
  for (const p of pfade) eimer.set(p.toLowerCase(), [...(eimer.get(p.toLowerCase()) ?? []), p]);
  const gruppen = [...eimer.values()].filter(g => g.length > 1).map(g => sortiert(g));
  return gruppen.sort((a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const v = vergleiche(a[i] ?? '', b[i] ?? '');
      if (v !== 0) return v;
    }
    return a.length - b.length;
  });
}

const STEUER: Record<string, string> = { '\t': '\\t', '\n': '\\n', '\r': '\\r' };
function zeichenRepr(c: string): string {
  const code = c.charCodeAt(0);
  if (code < 0x20) return `'${STEUER[c] ?? `\\x${code.toString(16).padStart(2, '0')}`}'`;
  return `'${c}'`;
}

/** windows_name_problem: why Windows cannot check this path out, or undefined. */
export function windowsProblem(pfad: string): string | undefined {
  for (const teil of pfad.split('/')) {
    const verboten = [...teil].find(c => WINDOWS_ZEICHEN.includes(c) || c.charCodeAt(0) < 0x20);
    if (verboten !== undefined) return `contains ${zeichenRepr(verboten)}, which Windows forbids in a name`;
    if (teil !== teil.replace(/[ .]+$/, '')) return 'ends in a space or dot, which Windows silently strips';
    const stamm = (teil.split('.')[0] ?? '').toUpperCase();
    if (WINDOWS_RESERVIERT.has(stamm)) return `uses the reserved device name ${stamm}`;
  }
  return undefined;
}

/** source_art_problem: why a file under gfx/ must not ship in its format, or undefined. */
export function kunstProblem(pfad: string): string | undefined {
  const endung = posix.extname(pfad).toLowerCase();
  if (ARBEITSDATEIEN.has(endung)) return `${endung} is a working file the engine cannot load`;
  if (UNKOMPRIMIERT.has(endung)) return `${endung} loads uncompressed and without mipmaps`;
  return undefined;
}

const setup = (message: string): Befund => ({ severity: 'error', category: 'paths-setup', message, file: '', line: 0 });

function vanillaKollisionen(mod: string, pfade: readonly string[], vanilla: ReadonlySet<string>): Befund[] {
  const ersetzt = ersetzteOrdner(mod);
  const dateiIndex = kleinIndex(vanilla);
  const ordnerIndex = kleinIndex(new Set([...vanilla].map(ordnerVon)));
  const abweichend: Ergebnis[] = [];
  const traege: Ergebnis[] = [];
  for (const pfad of pfade) {
    const kanonisch = nurFallAnders(pfad, dateiIndex);
    if (kanonisch === undefined) continue;
    (ersetzt.has(ordnerVon(pfad)) ? traege : abweichend).push([
      `differs only in case from vanilla ${kanonisch}`,
      pfad,
      0,
    ]);
  }
  for (const ordner of sortiert(new Set(pfade.map(ordnerVon)))) {
    const kanonisch = nurFallAnders(ordner, ordnerIndex);
    if (kanonisch !== undefined)
      abweichend.push([
        `directory differs only in case from vanilla ${kanonisch}, so Linux never loads what it holds`,
        ordner,
        0,
      ]);
  }
  return [
    ...melde(abweichend, '', 'error', 'vanilla-path-case'),
    ...melde(traege, '', 'warning', 'vanilla-path-case-replaced'),
  ];
}

function interneKollisionen(pfade: readonly string[]): Befund[] {
  const ergebnisse: Ergebnis[] = [
    ...fallKollisionen(pfade).map((g): Ergebnis => [
      `tracked paths differ only in case: ${g.join(', ')}`,
      g[0] ?? '',
      0,
    ]),
    ...fallKollisionen(new Set(pfade.map(ordnerVon))).map((g): Ergebnis => [
      `tracked directories differ only in case: ${g.join(', ')}`,
      g[0] ?? '',
      0,
    ]),
  ];
  return melde(ergebnisse, '', 'error', 'internal-path-case');
}

function einzelpruefungen(pfade: readonly string[]): Befund[] {
  const windows: Ergebnis[] = [];
  const kunst: Ergebnis[] = [];
  const prefix: Ergebnis[] = [];
  for (const pfad of pfade) {
    const w = windowsProblem(pfad);
    if (w !== undefined) windows.push([w, pfad, 0]);
    const k = pfad.startsWith(KUNST) ? kunstProblem(pfad) : undefined;
    if (k !== undefined) kunst.push([k, pfad, 0]);
    if (pfad.startsWith(SCRIPTED_LOC)) {
      const name = pfad.slice(SCRIPTED_LOC.length);
      if (!name.includes('/') && name.endsWith('.txt') && !NUMMER.test(name))
        prefix.push(['filename lacks an NN_ prefix', pfad, 0]);
    }
  }
  return [
    ...melde(windows, '', 'error', 'windows-hostile-name'),
    ...melde(kunst, '', 'error', 'source-art-format'),
    ...melde(prefix, '', 'warning', 'scripted-loc-file-prefix'),
  ];
}

/** Shipped paths that diverge between Windows and Linux, or ship source art (validate_file_paths.py). */
export const filePaths: Pruefer = {
  titel: 'FILE PATH VALIDATION',
  pruefe(mod: string, lauf: Lauf): Befund[] {
    const pfade = indexPfade(mod);
    if (pfade === undefined)
      return [setup('git ls-files failed — the check needs the repository, not a copy of the working tree')];
    try {
      if (!statSync(join(mod, 'descriptor.mod')).isFile()) throw new Error('not a file');
    } catch {
      return [
        setup('descriptor.mod not found — its replace_path directives decide which case clashes actually diverge'),
      ];
    }
    const install = findeHoi4(lauf.optionen?.['hoi4-path']);
    let vanilla = install === undefined ? new Set<string>() : vanillaPfade(install);
    if (vanilla.size === 0) vanilla = manifestPfade();
    if (vanilla.size === 0)
      return [
        setup(
          'No vanilla path list: install HOI4 via Steam, set $HOI4_PATH, or regenerate vanilla_paths.txt with refresh_vanilla_data.py on a machine with the game.',
        ),
      ];
    return [...vanillaKollisionen(mod, pfade, vanilla), ...interneKollisionen(pfade), ...einzelpruefungen(pfade)];
  },
};
