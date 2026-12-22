import { existsSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { Befund, Lauf, Pruefer } from '../befund.ts';
import { melde } from '../ergebnis.ts';
import { findeHoi4 } from '../hoi4.ts';
import { blockAb } from '../klammern.ts';
import { re, type Re, sortiert, splitlines } from '../py.ts';
import { listeDateien, ohneKommentar, ohneKommentare, relativ, sammle, ueberspringen } from '../quellen.ts';

const TEXTUR_ENDUNGEN = ['.dds', '.tga', '.png'];
const AUSGENOMMEN = ['resources', 'loadingscreens'];
const FLAGGEN = 'gfx/flags/';
const SPIELORDNER = ['common', 'history', 'events', 'portraits', 'gfx'];

const TEXTUR_REFS = [
  re(String.raw`portrait\s*=\s*"([^"]+\.(?:dds|tga|png))"`, { ignorecase: true }),
  re(String.raw`picture\s*=\s*"([^"]+\.(?:dds|tga|png))"`, { ignorecase: true }),
  re(String.raw`"(gfx/[^"]+\.(?:dds|tga|png))"`, { ignorecase: true }),
];
const TEXT_ICON = re(String.raw`£([A-Za-z0-9_.]+)`);
const SPRITE_NAME = re(String.raw`\bname\s*=\s*"([^"]+)"`);
const GFX_TEXTUR = re(String.raw`(?:texturefile|texture_(?:diffuse|normal|specular))\s*=\s*(?:"([^"]*)"|([^\s#{}]+))`, {
  ignorecase: true,
});
const MESH_DATEI = re(String.raw`\bfile\s*=\s*"([^"]+\.mesh)"`, { ignorecase: true });
const SPRITE_TYPEN = re(
  String.raw`\b(?:spriteType|frameAnimatedSpriteType|corneredTileSpriteType|maskedShieldType|progressbartype|textSpriteType|pieChartType|lineChartType|circularProgressBarType)\s*=\s*\{`,
  { ignorecase: true },
);
const TEXTURFILE = re(String.raw`\btexture[fF]ile\s*=\s*(?:"([^"]*)"|([^\s#{}]+))`, { ignorecase: true });
const MESH_TEXTUR = /[A-Za-z0-9_\-.]+\.(?:dds|tga)/gi;

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** `open(encoding="utf-8-sig", errors="replace").read()`: newlines translated, BOM dropped. */
function liesLocker(pfad: string): string | undefined {
  try {
    return new TextDecoder('utf-8').decode(readFileSync(pfad)).replace(/\r\n?/g, '\n');
  } catch {
    return undefined;
  }
}

/** FileOpener.open_text_file: strict UTF-8, BOM dropped, newlines as written. */
const liesStreng = (pfad: string): string => UTF8.decode(readFileSync(pfad));

/** _normalize_texture_path: `/` separators, no leading or doubled slashes. */
export const normalisiert = (pfad: string): string =>
  pfad
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');

const quotedOderBlank = (m: { group(n: number): string | null }): string => m.group(1) ?? m.group(2) ?? '';

interface Texturen {
  dateien: Set<string>;
  nachName: Map<string, string[]>;
}

/** _resolve_texture_ref: the on-disk textures a normalized reference loads. */
function aufloesen(ref: string, t: Texturen): readonly string[] {
  if (t.dateien.has(ref)) return [ref];
  if (ref.includes('/')) return [];
  return t.nachName.get(ref) ?? [];
}

const ausgenommen = (pfad: string): boolean => AUSGENOMMEN.some(m => pfad.includes(m));

function texturDateien(mod: string): Texturen {
  const dateien = new Set<string>();
  for (const endung of TEXTUR_ENDUNGEN)
    for (const pfad of listeDateien(join(mod, 'gfx'), [endung])) {
      if (ausgenommen(pfad)) continue;
      const rel = relativ(mod, pfad);
      if (!rel.startsWith(FLAGGEN)) dateien.add(rel);
    }
  const nachName = new Map<string, string[]>();
  for (const rel of dateien) {
    const name = basename(rel);
    nachName.set(name, [...(nachName.get(name) ?? []), rel]);
  }
  return { dateien, nachName };
}

const gfxDateien = (wurzel: string): string[] =>
  ['gfx', 'interface'].flatMap(o => listeDateien(join(wurzel, o), ['.gfx']).filter(p => !ausgenommen(p)));

function gfxReferenzen(wurzel: string, t: Texturen): { aufgeloest: Set<string>; roh: Set<string> } {
  const aufgeloest = new Set<string>();
  const roh = new Set<string>();
  for (const pfad of gfxDateien(wurzel)) {
    const text = liesLocker(pfad);
    if (text === undefined) continue;
    for (const m of GFX_TEXTUR.finditer(ohneKommentare(text))) {
      const ref = normalisiert(quotedOderBlank(m));
      roh.add(ref);
      for (const r of aufloesen(ref, t)) aufgeloest.add(r);
    }
  }
  return { aufgeloest, roh };
}

function referenzenIn(text: string, muster: readonly Re[]): Set<string> {
  const refs = new Set<string>();
  for (const m of muster) for (const ref of m.alle(text)) refs.add(normalisiert(ref));
  return refs;
}

function spielReferenzen(mod: string, t: Texturen): Set<string> {
  const treffer = new Set<string>();
  for (const ordner of SPIELORDNER)
    for (const pfad of listeDateien(join(mod, ordner))) {
      if (ordner !== 'gfx' && ueberspringen(relative(mod, pfad))) continue;
      let text: string;
      try {
        text = ohneKommentare(liesStreng(pfad));
      } catch {
        text = '';
      }
      for (const ref of referenzenIn(text, TEXTUR_REFS)) for (const r of aufloesen(ref, t)) treffer.add(r);
    }
  return treffer;
}

function textIconReferenzen(mod: string, t: Texturen): Set<string> {
  const staemme = new Set<string>();
  for (const pfad of sammle(mod, ['localisation/english/**/*.yml'])) {
    const text = liesLocker(pfad);
    if (text === undefined) continue;
    for (const s of TEXT_ICON.alle(splitlines(text).map(ohneKommentar).join('\n'))) staemme.add(s);
  }
  const treffer = new Set<string>();
  if (staemme.size === 0) return treffer;
  const spriteTextur = new Map<string, string>();
  for (const pfad of gfxDateien(mod)) {
    const text = ohneKommentare(liesStreng(pfad));
    for (const m of SPRITE_TYPEN.finditer(text)) {
      const [block, ende] = blockAb(text, m.end() - 1);
      if (ende < 0) continue;
      const name = SPRITE_NAME.search(block);
      const datei = TEXTURFILE.search(block);
      if (name !== null && datei !== null) spriteTextur.set(name.g(1), normalisiert(quotedOderBlank(datei)));
    }
  }
  for (const stamm of staemme) {
    const kandidaten = [`GFX_${stamm}`, ...(stamm.startsWith('GFX_') ? [stamm] : [])];
    for (const name of kandidaten) {
      const textur = spriteTextur.get(name);
      if (textur) for (const r of aufloesen(textur, t)) treffer.add(r);
    }
  }
  return treffer;
}

function meshReferenzen(wurzel: string): Set<string> {
  const refs = new Set<string>();
  for (const ordner of ['gfx', 'interface'])
    for (const pfad of listeDateien(join(wurzel, ordner), ['.gfx', '.asset'])) {
      const text = liesLocker(pfad);
      if (text === undefined) continue;
      for (const ref of MESH_DATEI.alle(ohneKommentare(text))) refs.add(normalisiert(ref).toLowerCase());
    }
  return refs;
}

function meshTexturen(meshes: readonly string[], t: Texturen): Set<string> {
  const treffer = new Set<string>();
  for (const pfad of meshes) {
    let daten: Buffer;
    try {
      daten = readFileSync(pfad);
    } catch {
      continue;
    }
    for (const name of daten.toString('latin1').match(MESH_TEXTUR) ?? [])
      for (const r of t.nachName.get(name) ?? []) treffer.add(r);
  }
  return treffer;
}

function installation(lauf: Lauf): string | undefined {
  const angegeben = lauf.optionen?.['hoi4-path'];
  if (angegeben !== undefined) {
    const pfad = angegeben.startsWith('~') ? join(process.env['USERPROFILE'] ?? '', angegeben.slice(1)) : angegeben;
    if (existsSync(pfad)) return pfad;
    lauf.log.push(`Warning: Provided HoI4 path does not exist: ${pfad}`);
  }
  const gefunden = findeHoi4();
  if (gefunden === undefined)
    lauf.log.push('Warning: Could not find HoI4 installation. Vanilla .gfx files will not be checked.');
  return gefunden;
}

/** Textures and meshes nothing references, and references to textures that do not exist (validate_unused_textures.py). */
export const unusedTextures: Pruefer = {
  titel: 'UNUSED TEXTURE VALIDATION',
  pruefe(mod: string, lauf: Lauf): Befund[] {
    const hoi4 = installation(lauf);
    const t = texturDateien(mod);
    const mod_ = gfxReferenzen(mod, t);
    const vanilla =
      hoi4 === undefined ? { aufgeloest: new Set<string>(), roh: new Set<string>() } : gfxReferenzen(hoi4, t);
    const spiel = spielReferenzen(mod, t);
    const icons = textIconReferenzen(mod, t);
    const meshRefs = meshReferenzen(mod);
    if (hoi4 !== undefined) for (const r of meshReferenzen(hoi4)) meshRefs.add(r);
    const benutzt: string[] = [];
    const unbenutzt: string[] = [];
    for (const pfad of listeDateien(join(mod, 'gfx'), ['.mesh']))
      (meshRefs.has(relativ(mod, pfad).toLowerCase()) ? benutzt : unbenutzt).push(pfad);
    const meshTex = meshTexturen(benutzt, t);

    const ungenutzt = sortiert(t.dateien).filter(
      p => !mod_.aufgeloest.has(p) && !spiel.has(p) && !icons.has(p) && !meshTex.has(p),
    );
    const fehlend = sortiert(mod_.roh).filter(
      ref =>
        aufloesen(ref, t).length === 0 &&
        !existsSync(join(mod, ref)) &&
        !vanilla.aufgeloest.has(ref) &&
        !vanilla.roh.has(ref) &&
        !(hoi4 !== undefined && existsSync(join(hoi4, ref))),
    );
    if (hoi4 === undefined)
      lauf.log.push(
        '  No HOI4 install detected — missing-texture findings reported as warnings (vanilla textures cannot be verified)',
      );
    lauf.log.push(
      `  Total texture files in gfx/: ${t.dateien.size}`,
      `  Texture references in mod .gfx files: ${mod_.aufgeloest.size}`,
      `  Texture references in game files: ${spiel.size}`,
      `  Texture references via loc text icons: ${icons.size}`,
      ...(hoi4 === undefined ? [] : [`  Texture references in vanilla .gfx files: ${vanilla.roh.size}`]),
      `  Unused texture files: ${ungenutzt.length}`,
      `  Unused mesh files: ${unbenutzt.length}`,
      `  Missing texture references: ${fehlend.length}`,
    );
    return [
      ...melde(ungenutzt, 'Texture files not referenced in any .gfx or game files:'),
      ...melde(sortiert(unbenutzt.map(p => relativ(mod, p))), 'Mesh files no pdxmesh uses:', 'error', 'unused-mesh'),
      ...melde(
        fehlend,
        hoi4 === undefined
          ? 'Referenced textures that do not exist (vanilla not checked — WARNING only):'
          : 'Referenced textures that do not exist in mod or vanilla .gfx files:',
        hoi4 === undefined ? 'warning' : 'error',
      ),
    ];
  },
};
