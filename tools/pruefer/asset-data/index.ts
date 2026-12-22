import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { Befund, Lauf, Pruefer, Schwere } from '../befund.ts';
import { osFehler, pruefeMesh, pruefeTextur } from '../modell/audit.ts';
import { mipmapRule, SMALL_PORTRAIT_SIZE, textureFormat, type Format } from '../modell/standards.ts';
import { vergleiche } from '../py.ts';

const MODELLE = 'gfx/models';
const TEXTUR_ORDNER = ['gfx', 'map'];
const DDS_KOPF = 128;
const BGRA = [0xff0000, 0xff00, 0xff, 0xff000000];
const DXT = new Set(['DXT1', 'DXT5']);
const RAW = 'uncompressed 32-bit A8R8G8B8';
const COMPRESSED = 'DXT1 or DXT5 (DXT5 if alpha carries data)';
const SCHON_GEPRUEFT = new Set(['dx10_header', 'uncompressed', 'no_mipmaps']);

const ascii = (kopf: Uint8Array, von: number, bis: number): string => String.fromCharCode(...kopf.subarray(von, bis));

/** foreign_format: what a `.dds` header holds instead of DDS data, or undefined when it is DDS. */
export function fremdesFormat(kopf: Uint8Array): string | undefined {
  if (ascii(kopf, 0, 4) === 'DDS ' && kopf.length >= DDS_KOPF) return undefined;
  if (kopf[0] === 0x89 && ascii(kopf, 1, 4) === 'PNG') return 'PNG';
  if (kopf[0] === 0xff && kopf[1] === 0xd8 && kopf[2] === 0xff) return 'JPEG';
  return 'TGA, truncated or unknown';
}

function formatProblem(d: DataView, kopf: Uint8Array, regel: Format, kurzeSeite: number): string | undefined {
  const flags = d.getUint32(80, true);
  const fourcc = flags & 4 ? ascii(kopf, 84, 88) : '';
  if (fourcc === 'DX10') return 'use a legacy DDS header, not DX10';
  const bits = d.getUint32(88, true);
  const masken = [92, 96, 100, 104].map(o => d.getUint32(o, true));
  const roh = fourcc === '' && (flags & 0x41) === 0x41 && bits === 32 && masken.every((m, i) => m === BGRA[i]);
  if (regel === 'icon' || (regel === 'portrait' && kurzeSeite < SMALL_PORTRAIT_SIZE))
    return roh ? undefined : `use ${RAW}`;
  if (regel === 'dxt5') return roh || fourcc === 'DXT5' ? undefined : `use DXT5 or ${RAW} for flat art`;
  if (regel === 'portrait') return roh || DXT.has(fourcc) ? undefined : `use ${COMPRESSED}, or ${RAW} for flat art`;
  if (regel === 'compressed') return DXT.has(fourcc) ? undefined : `use ${COMPRESSED}`;
  if (!(roh || DXT.has(fourcc) || fourcc === 'DXT3'))
    return `use ${RAW}, or legacy DXT for large art that passes the quality check`;
  return undefined;
}

/** _standard_problems: what the folder's format and mipmap rules find in a DDS header. */
export function standardProbleme(kopf: Uint8Array, rel: string): string[] {
  const format = textureFormat(rel);
  const mip = mipmapRule(rel);
  if (format === 'keep' && mip === 'keep') return [];
  const d = new DataView(kopf.buffer, kopf.byteOffset, kopf.byteLength);
  const [flags, hoehe, breite, , , anzahl] = [8, 12, 16, 20, 24, 28].map(o => d.getUint32(o, true));
  if (d.getUint32(4, true) !== 124 || d.getUint32(76, true) !== 32 || !Math.min(breite ?? 0, hoehe ?? 0))
    return ['invalid DDS header size, pixel format size or image dimensions'];
  const probleme: string[] = [];
  if (format !== 'keep') {
    const p = formatProblem(d, kopf, format, Math.min(breite ?? 0, hoehe ?? 0));
    if (p !== undefined) probleme.push(p);
  }
  const mitMipmaps = ((flags ?? 0) & 0x20000) !== 0 && (anzahl ?? 0) > 1;
  if (mip === 'needed' && !mitMipmaps && Math.max(breite ?? 0, hoehe ?? 0) > 4) probleme.push('add mipmaps');
  else if (mip === 'none' && mitMipmaps) probleme.push('remove mipmaps');
  return probleme;
}

/** shlex.quote. */
export const shellQuote = (s: string): string =>
  s === '' ? "''" : /[^\w@%+=:,./-]/.test(s) ? `'${s.replaceAll("'", `'"'"'`)}'` : s;

function kopfVon(pfad: string): Uint8Array {
  const fd = openSync(pfad, 'r');
  try {
    const puffer = new Uint8Array(DDS_KOPF);
    const n = readSync(fd, puffer, 0, DDS_KOPF, 0);
    return puffer.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

const istDatei = (pfad: string): boolean => {
  try {
    return statSync(pfad).isFile();
  } catch {
    return false;
  }
};

const istAsset = (name: string): boolean => /\.(mesh|dds)$/i.test(name);

function alleAssets(ordner: string): string[] {
  const aus: string[] = [];
  const lauf = (o: string): void => {
    let eintraege;
    try {
      eintraege = readdirSync(o, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of eintraege) {
      if (e.isDirectory()) lauf(join(o, e.name));
      else if (istAsset(e.name)) aus.push(join(o, e.name));
    }
  };
  lauf(ordner);
  return aus;
}

const befund = (severity: Schwere, category: string, message: string, file: string): Befund => ({
  severity,
  category,
  message,
  file,
  line: 0,
});

function pruefeDds(pfad: string, rel: string, schwere: Schwere, befunde: Befund[]): boolean {
  let kopf: Uint8Array;
  try {
    kopf = kopfVon(pfad);
  } catch (fehler) {
    befunde.push(befund('error', 'texture-unreadable', osFehler(fehler, pfad), rel));
    return false;
  }
  const vorschau = `python3 tools/assets/dds_standardize.py ${shellQuote(rel)}`;
  const fremd = fremdesFormat(kopf);
  if (fremd !== undefined) {
    befunde.push(
      befund(
        'error',
        'texture-not-dds-data',
        `holds ${fremd} data under a .dds name; save it as DDS. Preview: ${vorschau}`,
        rel,
      ),
    );
    return false;
  }
  const probleme = standardProbleme(kopf, rel);
  if (probleme.length > 0)
    befunde.push(
      befund(
        schwere,
        'texture-art-standard',
        `${probleme.join('; ')}. Re-export from source if needed. Preview: ${vorschau}`,
        rel,
      ),
    );
  return true;
}

const ordnerFolge = (a: string, b: string): number => {
  const x = a.toLowerCase().split(/[\\/]/);
  const y = b.toLowerCase().split(/[\\/]/);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const v = vergleiche(x[i] ?? '', y[i] ?? '');
    if (v !== 0) return v;
  }
  return x.length - y.length;
};

function pruefeModelle(mod: string, pfade: readonly string[], befunde: Befund[], lauf: Lauf): void {
  const dateien = [...new Set(pfade)].sort(ordnerFolge);
  let meshFunde = false;
  for (const pfad of dateien) {
    const rel = relative(mod, pfad).split(sep).join('/');
    const istMesh = pfad.toLowerCase().endsWith('.mesh');
    let funde: string[];
    if (istMesh) funde = pruefeMesh(pfad, rel);
    else {
      try {
        funde = pruefeTextur(kopfVon(pfad));
      } catch (fehler) {
        funde = [`unreadable: ${osFehler(fehler, pfad)}`];
      }
    }
    if (funde.length > 0 && istMesh) meshFunde = true;
    const art = istMesh ? 'mesh' : 'texture';
    for (const fund of funde) {
      const name = (fund.split(' ')[0] ?? '').replace(/:+$/, '');
      if (!istMesh && SCHON_GEPRUEFT.has(name)) continue;
      const warnung = name === 'triangles' || (!istMesh && name !== 'unreadable');
      befunde.push(befund(warnung ? 'warning' : 'error', `${art}-${name.replaceAll('_', '-')}`, fund, rel));
    }
  }
  if (meshFunde) lauf.log.push('  Fix one model at a time and check it in game: see gfx/models/README.md');
}

function dateien(mod: string, lauf: Lauf, liste: string | undefined): string[] {
  if (liste !== undefined)
    return readFileSync(liste)
      .toString('utf8')
      .split('\0')
      .filter(n => n !== '')
      .map(n => join(mod, n));
  if (lauf.auswahl !== undefined)
    return lauf.auswahl.dateien.filter(n => /\.(mesh|dds)$/i.test(n)).map(n => join(mod, n));
  return TEXTUR_ORDNER.flatMap(o => alleAssets(join(mod, o)));
}

/** DDS data and folder rules of every texture, mesh and model texture checks under gfx/models (validate_asset_data.py). */
export const assetData: Pruefer = {
  titel: 'ASSET DATA',
  pruefe(modPfad: string, lauf: Lauf): Befund[] {
    const mod = resolve(modPfad);
    const liste = lauf.optionen?.['texture-paths-from'];
    const schwere: Schwere = lauf.auswahl !== undefined || liste !== undefined ? 'error' : 'warning';
    const befunde: Befund[] = [];
    const modelle: string[] = [];
    const modellOrdner = join(mod, MODELLE).toLowerCase() + sep;
    for (const pfad of dateien(mod, lauf, liste)) {
      if (liste === undefined && !istDatei(pfad)) continue;
      const rel = relative(mod, pfad).split(sep).join('/');
      const textur = pfad.toLowerCase().endsWith('.dds');
      if (textur && TEXTUR_ORDNER.includes((rel.split('/')[0] ?? '').toLowerCase()))
        if (!pruefeDds(pfad, rel, schwere, befunde)) continue;
      if (liste === undefined && pfad.toLowerCase().startsWith(modellOrdner)) modelle.push(pfad);
    }
    if (modelle.length > 0) pruefeModelle(mod, modelle, befunde, lauf);
    return befunde;
  },
};
