import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { unter } from '../auswahl.ts';
import type { Befund, Lauf, Pruefer } from '../befund.ts';
import { DateiIndex } from '../dateiindex.ts';
import { osFehler } from '../modell/audit.ts';
import { findeHoi4 } from '../hoi4.ts';
import { blockEnde } from '../klammern.ts';
import { pyInt, re, sortiert, zaehle } from '../py.ts';
import { alleDateien, listeDateien, ohneKommentare, relativ } from '../quellen.ts';

const SLOTS: Readonly<Record<string, string>> = {
  diff: 'texture_diffuse',
  n: 'texture_normal',
  spec: 'texture_specular',
};
const SLOT_NAMEN = new Set(Object.values(SLOTS));
const TEXTUR_ENDUNGEN = ['.dds', '.tga', '.png'];
const INDEX_VERSION = 1;

const PDXMESH = re(String.raw`\bpdxmesh\s*=\s*\{`, { ignorecase: true });
const MESHSETTINGS = re(String.raw`\bmeshsettings\s*=\s*\{`, { ignorecase: true });
const FILE = re(String.raw`\bfile\s*=\s*"([^"]+)"`, { ignorecase: true });
const NAME = re(String.raw`\bname\s*=\s*"([^"]*)"`, { ignorecase: true });
const INDEX = re(String.raw`\bindex\s*=\s*(\d+)`);
const TEXTURE = re(String.raw`\b(texture_\w+)\s*=\s*"([^"]*)"`, { ignorecase: true });

/** A material of a mesh: its shape, the index of its mesh in the shape, shader and texture slots in file order. */
export interface Material {
  shape: string;
  index: number;
  shader: string;
  textures: [string, string][];
}

/** A `meshsettings` block: the shape it targets (or none) and the textures it sets. */
export interface Setting {
  name: string | null;
  index: number;
  textures: [string, string][];
}

/** A `pdxmesh` definition of a .gfx or .asset file. */
export interface Pdxmesh {
  line: number;
  name: string;
  file: string;
  settings: Setting[];
}

class MeshFehler extends Error {}

const latin1 = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

function u32(daten: Uint8Array, pos: number): number {
  if (pos < 0 || pos + 4 > daten.length)
    throw new MeshFehler(
      `unpack_from requires a buffer of at least ${pos + 4} bytes for unpacking 4 bytes at offset ${pos} (actual buffer size is ${daten.length})`,
    );
  return new DataView(daten.buffer, daten.byteOffset, daten.byteLength).getUint32(pos, true);
}

const bytesRepr = (b: Uint8Array): string =>
  `b'${[...b].map(x => (x >= 0x20 && x < 0x7f && x !== 0x27 && x !== 0x5c ? String.fromCharCode(x) : `\\x${x.toString(16).padStart(2, '0')}`)).join('')}'`;

/** parse_mesh_materials: the materials of a binary PDX mesh in file order. */
export function meshMaterialien(daten: Uint8Array): Material[] {
  if (!(daten[0] === 0x40 && daten[1] === 0x40 && daten[2] === 0x62 && daten[3] === 0x40))
    throw new MeshFehler('missing @@b@ header');
  const materialien: Material[] = [];
  let form = '';
  let meshIndex = -1;
  let aktuell: Material | undefined;
  let pos = 4;
  while (pos < daten.length) {
    const marke = daten[pos] ?? 0;
    if (marke === 0x5b) {
      let tiefe = 0;
      while (pos < daten.length && daten[pos] === 0x5b) {
        tiefe++;
        pos++;
      }
      const stopp = daten.indexOf(0, pos);
      if (stopp < 0) throw new MeshFehler(`unterminated object name at byte ${pos}`);
      const name = latin1(daten.subarray(pos, stopp));
      pos = stopp + 1;
      aktuell = undefined;
      if (tiefe === 2) {
        form = name;
        meshIndex = -1;
      } else if (tiefe === 3 && name === 'mesh') meshIndex++;
      else if (tiefe === 4 && name === 'material') {
        aktuell = { shape: form, index: meshIndex, shader: '', textures: [] };
        materialien.push(aktuell);
      }
    } else if (marke === 0x21) {
      const laenge = daten[pos + 1] ?? 0;
      const schluessel = latin1(daten.subarray(pos + 2, pos + 2 + laenge));
      pos += 2 + laenge;
      const art = daten.subarray(pos, pos + 1);
      const anzahl = u32(daten, pos + 1);
      pos += 5;
      const zeichen = art[0] === undefined ? '' : String.fromCharCode(art[0]);
      if (zeichen === 'i' || zeichen === 'f') {
        pos += 4 * anzahl;
        continue;
      }
      if (zeichen !== 's') throw new MeshFehler(`unknown property type ${bytesRepr(art)} at byte ${pos}`);
      const werte: Uint8Array[] = [];
      for (let n = 0; n < anzahl; n++) {
        const groesse = u32(daten, pos);
        let wert = daten.subarray(pos + 4, pos + 4 + groesse);
        let ende = wert.length;
        while (ende > 0 && wert[ende - 1] === 0) ende--;
        wert = wert.subarray(0, ende);
        werte.push(wert);
        pos += 4 + groesse;
      }
      const erster = werte[0];
      if (aktuell === undefined || erster === undefined) continue;
      const wert = latin1(erster);
      const slot = SLOTS[schluessel];
      if (schluessel === 'shader') aktuell.shader = wert;
      else if (slot !== undefined) setze(aktuell.textures, slot, wert);
    } else throw new MeshFehler(`unexpected byte 0x${marke.toString(16)} at ${pos}`);
  }
  return materialien;
}

function setze(liste: [string, string][], schluessel: string, wert: string): void {
  const da = liste.find(([k]) => k === schluessel);
  if (da === undefined) liste.push([schluessel, wert]);
  else da[1] = wert;
}

const blockKoerper = (text: string, start: number): string => text.slice(start, blockEnde(text, start)[0] - 1);

/** parse_pdxmeshes: line, name, mesh file and meshsettings of each pdxmesh definition. */
export function pdxmeshes(text: string): Pdxmesh[] {
  const sauber = ohneKommentare(text);
  const aus: Pdxmesh[] = [];
  for (const m of PDXMESH.finditer(sauber)) {
    const koerper = blockKoerper(sauber, m.end());
    const datei = FILE.search(koerper);
    if (datei === null) continue;
    const settings: Setting[] = [];
    for (const ms of MESHSETTINGS.finditer(koerper)) {
      const msKoerper = blockKoerper(koerper, ms.end());
      const textures: [string, string][] = [];
      for (const t of TEXTURE.finditer(msKoerper)) {
        const k = t.g(1).toLowerCase();
        if (SLOT_NAMEN.has(k)) setze(textures, k, t.g(2));
      }
      const index = INDEX.search(msKoerper);
      settings.push({ name: NAME.search(msKoerper)?.g(1) ?? null, index: index ? pyInt(index.g(1)) : 0, textures });
    }
    const erste = MESHSETTINGS.search(koerper);
    const name = NAME.search(erste ? koerper.slice(0, erste.start()) : koerper);
    aus.push({
      line: zaehle(sauber, '\n', 0, m.start()) + 1,
      name: name?.g(1) ?? '?',
      file: datei.g(1),
      settings,
    });
  }
  return aus;
}

/** effective_materials: the rendered materials with the meshsettings applied. */
export function effektiv(materialien: readonly Material[], settings: readonly Setting[]): Material[] {
  const aus = materialien
    .filter(m => m.shader.toLowerCase() !== 'collision')
    .map(m => ({ ...m, textures: m.textures.map(([k, v]): [string, string] => [k, v]) }));
  for (const s of settings) {
    const ziele =
      s.name !== null
        ? aus.filter(m => m.shape === s.name && m.index === s.index)
        : s.index < aus.length
          ? [aus[s.index]]
          : [];
    for (const ziel of ziele) if (ziel !== undefined) for (const [k, v] of s.textures) setze(ziel.textures, k, v);
  }
  return aus;
}

type Wert = { pdx: Pdxmesh[] } | { materialien: Material[] } | { fehler: string };

const UTF8 = new TextDecoder('utf-8', { fatal: true });

function liesGfx(pfad: string): Wert {
  try {
    return { pdx: pdxmeshes(UTF8.decode(readFileSync(pfad)).replace(/\r\n?/g, '\n')) };
  } catch (fehler) {
    return { fehler: fehler instanceof Error ? fehler.message : String(fehler) };
  }
}

function liesMesh(pfad: string): Wert {
  try {
    return { materialien: meshMaterialien(readFileSync(pfad)) };
  } catch (fehler) {
    return { fehler: fehler instanceof Error ? fehler.message : String(fehler) };
  }
}

function texturDateien(wurzel: string): Map<string, string[]> {
  const dateien = new Map<string, string[]>();
  for (const pfad of alleDateien(join(wurzel, 'gfx'))) {
    const name = basename(pfad).toLowerCase();
    if (TEXTUR_ENDUNGEN.some(e => name.endsWith(e))) dateien.set(name, [...(dateien.get(name) ?? []), pfad]);
  }
  return dateien;
}

const meshSchluessel = (datei: string): string => datei.replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();

interface Stand {
  mod: string;
  index: DateiIndex<Wert>;
  meshes: Map<string, string>;
  gfx: string[];
}

function stand(mod: string): Stand | undefined {
  const meshes = new Map(listeDateien(join(mod, 'gfx'), ['.mesh']).map(p => [relativ(mod, p).toLowerCase(), p]));
  if (meshes.size === 0) return undefined;
  return {
    mod,
    index: new DateiIndex<Wert>(mod, 'mesh-textures', INDEX_VERSION),
    meshes,
    gfx: listeDateien(join(mod, 'gfx'), ['.gfx', '.asset']),
  };
}

const gfxWert = (s: Stand, pfad: string): Wert =>
  s.index.hole(`gfx:${relativ(s.mod, pfad)}`, pfad, () => liesGfx(pfad));

function meshWert(s: Stand, schluessel: string): Wert | undefined {
  const pfad = s.meshes.get(schluessel);
  return pfad === undefined ? undefined : s.index.hole(`mesh:${schluessel}`, pfad, () => liesMesh(pfad));
}

function beruehrt(s: Stand, geaendert: readonly string[]): Set<string> {
  const direkt = new Set(geaendert.map(f => join(s.mod, f)));
  const meshes = new Set(geaendert.filter(f => f.toLowerCase().endsWith('.mesh')).map(f => f.toLowerCase()));
  const texturen = new Set(
    geaendert.map(f => basename(f).toLowerCase()).filter(n => TEXTUR_ENDUNGEN.some(e => n.endsWith(e))),
  );
  const aus = new Set<string>();
  for (const pfad of s.gfx) {
    const w = gfxWert(s, pfad);
    if (direkt.has(pfad) || !('pdx' in w)) {
      aus.add(pfad);
      continue;
    }
    for (const eintrag of w.pdx) {
      const schluessel = meshSchluessel(eintrag.file);
      if (meshes.has(schluessel)) aus.add(pfad);
      const m = meshWert(s, schluessel);
      if (m === undefined || !('materialien' in m)) continue;
      for (const material of effektiv(m.materialien, eintrag.settings))
        if (material.textures.some(([, t]) => texturen.has(t.toLowerCase()))) aus.add(pfad);
    }
  }
  return aus;
}

function unterschiedlich(pfade: readonly string[]): boolean {
  const [erster, ...rest] = pfade.map(p => readFileSync(p));
  return erster !== undefined && rest.some(b => !b.equals(erster));
}

function pruefeGfx(
  s: Stand,
  pfad: string,
  texturen: ReadonlySet<string> | undefined,
  modTexturen: ReadonlyMap<string, string[]>,
  geprueft: Set<string>,
  kaputt: Set<string>,
): Befund[] {
  const rel = relativ(s.mod, pfad);
  const w = gfxWert(s, pfad);
  if ('fehler' in w)
    return [
      { severity: 'error', category: 'mesh-read-error', message: `cannot read: ${w.fehler}`, file: rel, line: 0 },
    ];
  if (!('pdx' in w)) return [];
  const befunde: Befund[] = [];
  for (const { line, name, file, settings } of w.pdx) {
    const schluessel = meshSchluessel(file);
    const m = meshWert(s, schluessel);
    if (m === undefined) continue;
    const fehler = (category: string, message: string): number =>
      befunde.push({ severity: 'error', category, message, file: rel, line });
    if ('fehler' in m && !kaputt.has(schluessel)) {
      kaputt.add(schluessel);
      fehler('mesh-read-error', `cannot read ${file}: ${m.fehler}`);
    }
    const materialien = 'materialien' in m ? m.materialien : [];
    for (const material of effektiv(materialien, settings)) {
      const wo = `pdxmesh '${name}': ${file} shape '${material.shape}' mesh ${material.index}`;
      const leer = material.textures.filter(([, t]) => t === '').map(([slot]) => slot);
      if (leer.length > 0)
        fehler('mesh-texture-empty', `${wo} has no ${leer.join(', ')}; add a meshsettings block that names them`);
      for (const [slot, textur] of material.textures) {
        const name_ = textur.toLowerCase();
        if (texturen !== undefined && textur !== '' && !texturen.has(name_))
          fehler('mesh-texture-missing', `${wo} ${slot} '${textur}' matches no texture file`);
        const pfade = modTexturen.get(name_) ?? [];
        if (pfade.length < 2 || geprueft.has(name_)) continue;
        geprueft.add(name_);
        const namen = sortiert(pfade.map(p => relativ(s.mod, p))).join(', ');
        let verschieden: boolean;
        try {
          verschieden = unterschiedlich(pfade);
        } catch (f) {
          befunde.push({
            severity: 'error',
            category: 'mesh-read-error',
            message: `cannot read ${namen}: ${osFehler(f, pfade[0] ?? '')}`,
            file: rel,
            line: 0,
          });
          continue;
        }
        if (!verschieden) continue;
        befunde.push({
          severity: 'warning',
          category: 'mesh-texture-name-clash',
          message: `${wo} ${slot} '${textur}' is carried by ${pfade.length} files with different content (${namen}); the game may load any of them, so rename the ones the model should not use`,
          file: rel,
          line,
        });
      }
    }
  }
  return befunde;
}

/** Textures each 3D model renders with: empty slots, names no file carries, names several files carry (validate_mesh_textures.py). */
export const meshTextures: Pruefer = {
  titel: 'MESH TEXTURES',
  pruefe(mod: string, lauf: Lauf): Befund[] {
    const geaendert = lauf.auswahl?.dateien;
    if (geaendert !== undefined && !geaendert.some(f => unter(f, ['gfx']))) return [];
    const s = stand(mod);
    if (s === undefined) return [];
    const modTexturen = texturDateien(mod);
    const install = findeHoi4(lauf.optionen?.['hoi4-path']);
    const texturen =
      install === undefined ? undefined : new Set([...modTexturen.keys(), ...texturDateien(install).keys()]);
    const betroffen = geaendert === undefined ? undefined : beruehrt(s, geaendert);
    const ziele = betroffen === undefined ? s.gfx : s.gfx.filter(p => betroffen.has(p));
    const geprueft = new Set<string>();
    const kaputt = new Set<string>();
    return ziele.flatMap(pfad => pruefeGfx(s, pfad, texturen, modTexturen, geprueft, kaputt));
  },
  index(mod: string): void {
    const s = stand(mod);
    if (s === undefined) return;
    for (const pfad of s.gfx) {
      const w = gfxWert(s, pfad);
      if ('pdx' in w) for (const e of w.pdx) meshWert(s, meshSchluessel(e.file));
    }
    s.index.speichere(true);
  },
};
