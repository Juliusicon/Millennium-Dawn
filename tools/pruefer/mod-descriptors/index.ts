import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Befund, Lauf, Pruefer } from '../befund.ts';
import { re, splitlines } from '../py.ts';

const DATEIEN = ['descriptor.mod', 'Millennium_Dawn.mod'] as const;
const REPLACE_PATH = re(String.raw`^\s*replace_path\s*=\s*"([^"]+)"`);
const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** The replace_path values of a descriptor with their 1-based line, commented-out entries left out. */
export function replacePaths(text: string): [string, number][] {
  return splitlines(text).flatMap((zeile, i): [string, number][] => {
    const m = REPLACE_PATH.match(zeile);
    return m === null ? [] : [[m.g(1), i + 1]];
  });
}

const istDatei = (pfad: string): boolean => {
  try {
    return statSync(pfad).isFile();
  } catch {
    return false;
  }
};

function duplikate(eintraege: ReadonlyMap<string, [string, number][]>): Befund[] {
  const befunde: Befund[] = [];
  for (const [datei, liste] of eintraege) {
    const erste = new Map<string, number>();
    for (const [wert, zeile] of liste) {
      const vorher = erste.get(wert);
      if (vorher === undefined) erste.set(wert, zeile);
      else
        befunde.push({
          severity: 'warning',
          category: 'duplicate-replace-path',
          message: `duplicate replace_path "${wert}" (first at line ${vorher})`,
          file: datei,
          line: zeile,
        });
    }
  }
  return befunde;
}

function abgleich(
  von: string,
  vonListe: readonly [string, number][],
  gegen: string,
  gegenListe: readonly [string, number][],
): Befund[] {
  const werte = new Set(gegenListe.map(([w]) => w));
  return vonListe
    .filter(([w]) => !werte.has(w))
    .map(([wert, zeile]) => ({
      severity: 'error',
      category: 'replace-path-sync',
      message: `replace_path "${wert}" is in ${von} but not ${gegen}`,
      file: von,
      line: zeile,
    }));
}

/** Keep the replace_path entries of descriptor.mod and Millennium_Dawn.mod identical (validate_mod_descriptors.py). */
export const modDescriptors: Pruefer = {
  titel: 'MOD DESCRIPTOR VALIDATION',
  pruefe(mod: string, lauf: Lauf): Befund[] {
    const auswahl = lauf.auswahl;
    if (
      auswahl !== undefined &&
      !auswahl.dateien.some(f => DATEIEN.some(d => d === basename(f)) && existsSync(join(mod, f)))
    ) {
      lauf.log.push('No descriptor.mod or Millennium_Dawn.mod staged — skipping mod descriptor validation');
      return [];
    }
    const befunde: Befund[] = [];
    const eintraege = new Map<string, [string, number][]>();
    for (const datei of DATEIEN) {
      const pfad = join(mod, datei);
      if (!istDatei(pfad)) {
        befunde.push({
          severity: 'error',
          category: 'missing-mod-file',
          message: `${datei} missing at mod root`,
          file: datei,
          line: 0,
        });
        continue;
      }
      eintraege.set(datei, replacePaths(UTF8.decode(readFileSync(pfad))));
    }
    if (eintraege.size !== DATEIEN.length) return befunde;
    const [descriptor, launcher] = DATEIEN;
    const d = eintraege.get(descriptor) ?? [];
    const l = eintraege.get(launcher) ?? [];
    return [
      ...befunde,
      ...duplikate(eintraege),
      ...abgleich(descriptor, d, launcher, l),
      ...abgleich(launcher, l, descriptor, d),
    ];
  },
};
