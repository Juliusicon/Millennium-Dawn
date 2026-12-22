import { lstatSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** U+FEFF, the BOM as a decoded character. */
export const BOM_ZEICHEN = String.fromCharCode(0xfeff);
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Strict UTF-8 decoding that keeps a leading BOM as U+FEFF; malformed bytes throw. */
export const dekodiere = (bytes: Uint8Array): string => UTF8.decode(bytes);

/** Python's `open(path, encoding=…, newline="")` read: `utf-8-sig` drops one leading BOM. */
export function liesStreng(pfad: string, ohneBom = true): string {
  ohneSymlink(pfad);
  const bytes = readFileSync(pfad);
  return dekodiere(ohneBom && startetMitBom(bytes) ? bytes.subarray(3) : bytes);
}

export const startetMitBom = (bytes: Uint8Array): boolean =>
  bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

/** Refuses a symlink or a path below a symlinked directory, as shared_utils does before it touches a file. */
export function ohneSymlink(pfad: string): void {
  const absolut = resolve(pfad);
  if (istSymlink(absolut)) throw new Error(`Refusing to access symlink: ${pfad}`);
  for (let ordner = dirname(absolut); ordner !== dirname(ordner); ordner = dirname(ordner))
    if (istSymlink(ordner)) throw new Error(`Refusing to access symlinked parent: ${ordner}`);
}

function istSymlink(pfad: string): boolean {
  try {
    return lstatSync(pfad).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Replaces a file through a temporary sibling, so a reader never sees half a file. */
export function schreibeAtomar(pfad: string, bytes: Uint8Array): void {
  ohneSymlink(pfad);
  const temp = join(dirname(pfad), `.${basename(pfad)}.${process.pid}.tmp`);
  try {
    writeFileSync(temp, bytes);
    renameSync(temp, pfad);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** atomic_write_text of shared_utils.py: keeps an existing BOM and an existing CRLF convention. */
export function schreibeText(pfad: string, text: string): void {
  const alt = gibtEs(pfad) ? readFileSync(pfad) : Buffer.alloc(0);
  let neu = text;
  if (alt.includes('\r\n') && neu.includes('\n')) neu = neu.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
  if (neu.startsWith(BOM_ZEICHEN)) neu = neu.slice(1);
  if (startetMitBom(alt)) neu = BOM_ZEICHEN + neu;
  schreibeAtomar(pfad, Buffer.from(neu, 'utf8'));
}

/** `os.path.exists`. */
export function gibtEs(pfad: string): boolean {
  try {
    statSync(pfad);
    return true;
  } catch {
    return false;
  }
}

/** Whether `pfad` names an existing regular file. */
export function istDatei(pfad: string): boolean {
  try {
    return statSync(pfad).isFile();
  } catch {
    return false;
  }
}

/** `len(text)` in Python: code points, a surrogate pair counting once. */
export const codepunkte = (text: string): number =>
  text.length - (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);
