import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { lstrip, vergleiche } from './py.ts';
import { at, da } from './da.ts';

const OHNE_GROSS = process.platform === 'win32';

/** A file as Python's `open(path, encoding="utf-8", errors="replace")` reads it: newlines translated, BOM kept. */
export function liesText(pfad: string): string {
  return readFileSync(pfad, 'utf8').replace(/\r\n?/g, '\n');
}

/** `f.readlines()` of {@link liesText}: every line keeps its `\n`. */
export function zeilenVon(text: string): string[] {
  const zeilen = text.split('\n').map(z => `${z}\n`);
  const letzte = da(zeilen.pop());
  if (letzte !== '\n') zeilen.push(letzte.slice(0, -1));
  return zeilen;
}

/** strip_inline_comment of shared_utils.py: the line up to a `#` outside a double-quoted string. */
export function ohneKommentar(zeile: string): string {
  if (!zeile.includes('#')) return zeile;
  let imText = false;
  for (let i = 0; i < zeile.length; i++) {
    const c = zeile[i];
    if (c === '"' && (i === 0 || zeile[i - 1] !== '\\')) imText = !imText;
    else if (c === '#' && !imText) return zeile.slice(0, i);
  }
  return zeile;
}

/** strip_comments of shared_utils.py: comment lines become empty, inline comments are cut. */
export function ohneKommentare(text: string): string {
  return text
    .split('\n')
    .map(z => (!z.includes('#') ? z : lstrip(z).startsWith('#') ? '' : ohneKommentar(z)))
    .join('\n');
}

const IGNORIERT = new Set(['.git', '.claude', 'gfx', 'tools', 'resources', 'docs', 'map']);
const INHALT = new Set(['common', 'events', 'history', 'interface', 'localisation']);

/** should_skip_file of shared_utils.py for a path relative to the mod. */
export function ueberspringen(rel: string, zusatz: readonly string[] = []): boolean {
  const normal = rel.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  const teile = normal.split('/');
  if (
    teile.slice(-2).join('/') === 'map/adjacency_rules.txt' &&
    !teile.slice(0, -2).some(t => t !== 'map' && IGNORIERT.has(t))
  )
    return false;
  for (const [i, teil] of teile.entries()) {
    if (!IGNORIERT.has(teil)) continue;
    if (teil === '.git' || teil === '.claude' || !teile.slice(0, i).some(t => INHALT.has(t))) return true;
  }
  return zusatz.some(m => normal.includes(m));
}

const istVerzeichnis = (pfad: string): boolean => {
  try {
    return statSync(pfad).isDirectory();
  } catch {
    return false;
  }
};

function eintraege(ordner: string): { name: string; ordner: boolean }[] {
  let namen: string[];
  try {
    namen = readdirSync(ordner);
  } catch {
    return [];
  }
  return namen
    .filter(n => !n.startsWith('.'))
    .sort((a, b) => vergleiche(a.toUpperCase(), b.toUpperCase()) || vergleiche(a, b))
    .map(name => ({ name, ordner: istVerzeichnis(join(ordner, name)) }));
}

const endetAuf = (name: string, endung: string): boolean =>
  OHNE_GROSS ? name.toLowerCase().endsWith(endung.toLowerCase()) : name.endsWith(endung);

/**
 * `glob.iglob(join(mod, muster), recursive=True)` for the shapes the validators use: `dir/**\/*.ext`, `dir/*.ext` and
 * a plain file. Hidden names are skipped as glob skips them; on Windows the extension matches without case.
 */
export function glob(mod: string, muster: string): string[] {
  const teile = muster.split('/');
  const stern = teile.findIndex(t => t.includes('*'));
  if (stern < 0) {
    const pfad = resolve(mod, muster);
    try {
      statSync(pfad);
      return [pfad];
    } catch {
      return [];
    }
  }
  const basis = resolve(mod, ...teile.slice(0, stern));
  const rest = teile.slice(stern);
  const endung = at(rest, rest.length - 1).replace(/^\*/, '');
  if (
    at(rest, rest.length - 1)
      .slice(1)
      .includes('*') ||
    !(rest.length === 1 || (rest.length === 2 && rest[0] === '**'))
  )
    throw new Error(`glob: pattern ${muster} is not supported`);
  const gefunden: string[] = [];
  const lauf = (ordner: string, tief: boolean): void => {
    const liste = eintraege(ordner);
    for (const e of liste) if (!e.ordner && endetAuf(e.name, endung)) gefunden.push(join(ordner, e.name));
    if (tief) for (const e of liste) if (e.ordner) lauf(join(ordner, e.name), true);
  };
  if (istVerzeichnis(basis)) lauf(basis, rest.length === 2);
  return gefunden;
}

/** BaseValidator._collect_files outside staged mode: matching files, each once, minus should_skip_file. */
export function sammle(mod: string, muster: readonly string[]): string[] {
  const gesehen = new Set<string>();
  const dateien: string[] = [];
  for (const m of muster)
    for (const f of glob(mod, m))
      if (!gesehen.has(f)) {
        gesehen.add(f);
        dateien.push(f);
      }
  return dateien.filter(f => !ueberspringen(relative(mod, f)));
}

/** list_files of shared_utils.py: sorted paths below `ordner` ending in one of `endungen`, hidden names skipped. */
export function listeDateien(ordner: string, endungen: readonly string[] = ['.txt'], tief = true): string[] {
  const gefunden: string[] = [];
  const lauf = (o: string): void => {
    for (const e of eintraege(o)) {
      const pfad = join(o, e.name);
      if (e.ordner) {
        if (tief) lauf(pfad);
      } else if (endungen.some(endung => endetAuf(e.name, endung))) gefunden.push(pfad);
    }
  };
  lauf(ordner);
  return gefunden.sort(vergleiche);
}

/** Every file below `ordner` in `os.walk` order (top-down, hidden names included). */
export function alleDateien(ordner: string): string[] {
  const gefunden: string[] = [];
  const lauf = (o: string): void => {
    let namen: string[];
    try {
      namen = readdirSync(o);
    } catch {
      return;
    }
    namen.sort((a, b) => vergleiche(a.toUpperCase(), b.toUpperCase()) || vergleiche(a, b));
    const ordnerListe: string[] = [];
    for (const n of namen) {
      const pfad = join(o, n);
      if (istVerzeichnis(pfad)) ordnerListe.push(pfad);
      else gefunden.push(pfad);
    }
    for (const u of ordnerListe) lauf(u);
  };
  lauf(ordner);
  return gefunden;
}

/** A path below `mod` as the sidecar writes it: relative, with `/`. */
export const relativ = (mod: string, pfad: string): string => relative(mod, pfad).split(sep).join('/');
