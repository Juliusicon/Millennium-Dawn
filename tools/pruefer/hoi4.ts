import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { re } from './py.ts';
import { listeDateien } from './quellen.ts';

const TOOL_WURZEL = fileURLToPath(new URL('../..', import.meta.url));
const SPIEL_UNTERORDNER = join('steamapps', 'common', 'Hearts of Iron IV');
const VDF_PFAD = re(String.raw`"path"\s*"([^"]+)"`);
const EDITOR_PFAD = re(
  String.raw`"(?:mdHoi4Utilities\.installPath|hoi4ModUtilities\.installPath|cwtools\.cache\.hoi4)"\s*:\s*"([^"]+)"`,
);

const heim = (p: string): string => (p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);

const FESTE_PFADE = [
  heim('~/.steam/debian-installation/steamapps/common/Hearts of Iron IV'),
  heim('~/.local/share/Steam/steamapps/common/Hearts of Iron IV'),
  heim('~/.steam/steam/steamapps/common/Hearts of Iron IV'),
  'C:/Program Files (x86)/Steam/steamapps/common/Hearts of Iron IV',
  'C:/Program Files/Steam/steamapps/common/Hearts of Iron IV',
  heim('~/Library/Application Support/Steam/steamapps/common/Hearts of Iron IV'),
  'C:/GOG Games/Hearts of Iron IV',
  'C:/Program Files (x86)/GOG Galaxy/Games/Hearts of Iron IV',
];

const istOrdner = (pfad: string): boolean => {
  try {
    return statSync(pfad).isDirectory();
  } catch {
    return false;
  }
};

function lies(pfad: string): string | undefined {
  try {
    return readFileSync(pfad, 'utf8');
  } catch {
    return undefined;
  }
}

function registry(schluessel: string, wert: string): string | undefined {
  const r = spawnSync('reg', ['query', schluessel, '/v', wert], { encoding: 'utf8' });
  if (r.error !== undefined || r.status !== 0) return undefined;
  const zeile = r.stdout.split(/\r?\n/).find(z => z.trim().startsWith(wert));
  const treffer = zeile === undefined ? null : /REG_\w+\s+(.*)$/.exec(zeile.trim());
  return treffer?.[1];
}

function steamWurzeln(): string[] {
  const wurzeln: string[] = [];
  if (process.platform === 'win32')
    for (const [schluessel, wert] of [
      ['HKCU\\Software\\Valve\\Steam', 'SteamPath'],
      ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'],
    ] as const) {
      const pfad = registry(schluessel, wert);
      if (pfad !== undefined) wurzeln.push(pfad);
    }
  wurzeln.push(
    ...[
      '~/.steam/steam',
      '~/.local/share/Steam',
      '~/.steam/debian-installation',
      '~/Library/Application Support/Steam',
    ].map(heim),
  );
  return wurzeln;
}

function steamBibliotheken(): string[] {
  const gefunden: string[] = [];
  for (const wurzel of steamWurzeln())
    for (const vdf of [join(wurzel, 'steamapps', 'libraryfolders.vdf'), join(wurzel, 'config', 'libraryfolders.vdf')]) {
      const text = lies(vdf);
      if (text === undefined) continue;
      for (const bibliothek of VDF_PFAD.alle(text)) {
        const kandidat = join(bibliothek.replaceAll('\\\\', '\\'), SPIEL_UNTERORDNER);
        if (!gefunden.includes(kandidat)) gefunden.push(kandidat);
      }
    }
  return gefunden;
}

function editorEinstellungen(): string[] {
  const vscode = join(TOOL_WURZEL, '.vscode');
  const appdata = process.env['APPDATA'] ?? '';
  const dateien = [
    join(vscode, 'settings.json'),
    ...listeDateien(vscode, ['.code-workspace'], false),
    join(appdata, 'Code', 'User', 'settings.json'),
    join(appdata, 'Code - Insiders', 'User', 'settings.json'),
    heim('~/.config/Code/User/settings.json'),
    heim('~/Library/Application Support/Code/User/settings.json'),
  ];
  const gefunden: string[] = [];
  for (const datei of dateien) {
    const text = lies(datei);
    if (text === undefined) continue;
    for (const roh of EDITOR_PFAD.alle(text)) {
      const kandidat = roh.replaceAll('\\\\', '\\').replace(/[\\/]+$/, '');
      if (kandidat !== '' && !gefunden.includes(kandidat)) gefunden.push(kandidat);
    }
  }
  return gefunden;
}

/**
 * find_hoi4_install of shared_utils.py: the first existing HOI4 install from `explizit`, `$HOI4_PATH`, the Steam
 * libraries, the VS Code HOI4 extension settings and the usual install folders.
 */
export function findeHoi4(explizit?: string): string | undefined {
  const kandidaten = [
    ...(explizit ? [explizit] : []),
    ...(process.env['HOI4_PATH'] ? [process.env['HOI4_PATH']] : []),
    ...steamBibliotheken(),
    ...editorEinstellungen(),
    ...FESTE_PFADE,
  ];
  return kandidaten.find(istOrdner);
}
