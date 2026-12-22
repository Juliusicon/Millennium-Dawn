import { readFileSync } from 'node:fs';
import { sortiert } from '../py.ts';
import {
  groesse,
  MeshParseError,
  parse,
  teile,
  gerendert,
  type Eigenschaft,
  type Knoten,
  type Teil,
} from './pdx-mesh.ts';
import { MAX_TEXTURE_SIZE, triangleTarget } from './standards.ts';

const F = Math.fround;
const EPS = F(1e-6);
const TOLERANZ = F(0.01);
const VERTEX_ATTRS = [
  ['p', 3],
  ['n', 3],
  ['ta', 4],
  ['u0', 2],
  ['u1', 2],
  ['u2', 2],
  ['u3', 2],
] as const;
const KOMPRIMIERT = new Set(['DXT1', 'DXT3', 'DXT5']);

class Zaehler extends Map<string, number> {
  plus(name: string, n = 1): void {
    this.set(name, (this.get(name) ?? 0) + n);
  }
}

/** A numeric property as numbers, with the float32 rounding numpy applies when it computes on it. */
function zahlen(e: Eigenschaft | undefined): { werte: ArrayLike<number>; r: (x: number) => number } {
  if (e === undefined || e.art === 's') return { werte: [], r: x => x };
  return { werte: e.werte, r: e.art === 'f' ? F : x => x };
}

const wert = (werte: ArrayLike<number>, i: number): number => werte[i] ?? Number.NaN;

/** `np.linalg.norm` of `n` consecutive values from `start`, summed left to right in the array's precision. */
function norm(werte: ArrayLike<number>, start: number, n: number, r: (x: number) => number): number {
  let summe = 0;
  for (let i = 0; i < n; i++) {
    const x = wert(werte, start + i);
    summe = i === 0 ? r(x * x) : r(summe + r(x * x));
  }
  return r(Math.sqrt(summe));
}

function vertexFunde(mesh: Knoten, anzahl: number, funde: Zaehler): void {
  for (const [name, breite] of VERTEX_ATTRS) {
    const e = mesh.props.get(name);
    if (e === undefined) continue;
    if (groesse(e) !== anzahl * breite) funde.plus(`${name}_length_mismatch`);
    else {
      const { werte } = zahlen(e);
      let schlecht = 0;
      for (let z = 0; z < anzahl; z++)
        for (let k = 0; k < breite; k++)
          if (!Number.isFinite(wert(werte, z * breite + k))) {
            schlecht++;
            break;
          }
      if (schlecht > 0) funde.plus(`${name}_invalid_values`, schlecht);
    }
  }
  const n = mesh.props.get('n');
  if (n !== undefined && groesse(n) === anzahl * 3) {
    const { werte, r } = zahlen(n);
    let null_ = 0;
    let nichtEins = 0;
    for (let z = 0; z < anzahl; z++) {
      const laenge = norm(werte, z * 3, 3, r);
      if (!(laenge >= EPS)) null_++;
      else if (Math.abs(r(laenge - 1)) > TOLERANZ) nichtEins++;
    }
    funde.plus('normal_zero_length', null_);
    funde.plus('normal_not_unit', nichtEins);
  }
  const ta = mesh.props.get('ta');
  if (ta !== undefined && groesse(ta) === anzahl * 4) {
    const { werte, r } = zahlen(ta);
    let null_ = 0;
    let haendig = 0;
    for (let z = 0; z < anzahl; z++) {
      if (!(norm(werte, z * 4, 3, r) >= EPS)) null_++;
      if (Math.abs(r(Math.abs(wert(werte, z * 4 + 3)) - 1)) > TOLERANZ) haendig++;
    }
    funde.plus('tangent_zero_length', null_);
    funde.plus('tangent_bad_handedness', haendig);
  }
}

function skinFunde(teil: Teil, skin: Knoten, anzahl: number, funde: Zaehler): void {
  const ix = zahlen(skin.props.get('ix')).werte;
  const w = zahlen(skin.props.get('w'));
  if (groesse(skin.props.get('ix')) !== anzahl * 4 || groesse(skin.props.get('w')) !== anzahl * 4) {
    funde.plus('skin_not_four_slots');
    return;
  }
  const z = { ungueltig: 0, ungewichtet: 0, nichtNormiert: 0, negativ: 0, ausserhalb: 0 };
  for (let v = 0; v < anzahl; v++) {
    const gewichte = [0, 1, 2, 3].map(k => wert(w.werte, v * 4 + k));
    const endlich = gewichte.every(Number.isFinite);
    if (!endlich) z.ungueltig++;
    const summe = endlich ? gewichte.reduce((s, g, k) => (k === 0 ? w.r(g) : w.r(s + g)), 0) : 1;
    if (summe <= EPS) z.ungewichtet++;
    if (summe > EPS && Math.abs(w.r(summe - 1)) > TOLERANZ) z.nichtNormiert++;
    if (gewichte.some(g => g < 0)) z.negativ++;
    if (
      teil.gelenke > 0 &&
      gewichte.some((g, k) => {
        const knochen = wert(ix, v * 4 + k);
        return g > 0 && (knochen < 0 || knochen >= teil.gelenke);
      })
    )
      z.ausserhalb++;
  }
  funde.plus('skin_invalid_weights', z.ungueltig);
  funde.plus('skin_unweighted', z.ungewichtet);
  funde.plus('skin_weights_not_normalized', z.nichtNormiert);
  funde.plus('skin_negative_weights', z.negativ);
  if (teil.gelenke === 0) funde.plus('skin_without_skeleton');
  else funde.plus('skin_bone_index_out_of_range', z.ausserhalb);
}

function flaechenFunde(p: ArrayLike<number>, anzahl: number, tri: ArrayLike<number>): number {
  if (tri.length === 0) return 0;
  let diagonale = 0;
  if (anzahl > 0) {
    const d = [0, 1, 2].map(k => {
      let min = Infinity;
      let max = -Infinity;
      for (let v = 0; v < anzahl; v++) {
        const x = wert(p, v * 3 + k);
        if (Number.isNaN(x) || Number.isNaN(min)) min = max = Number.NaN;
        else {
          min = Math.min(min, x);
          max = Math.max(max, x);
        }
      }
      return max - min;
    });
    diagonale = norm(d, 0, 3, x => x);
  }
  const grenze = (diagonale * 1e-6) ** 2;
  let null_ = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [wert(tri, t), wert(tri, t + 1), wert(tri, t + 2)].map(i =>
      [0, 1, 2].map(k => wert(p, i * 3 + k)),
    );
    const u = [0, 1, 2].map(k => (b?.[k] ?? 0) - (a?.[k] ?? 0));
    const w = [0, 1, 2].map(k => (c?.[k] ?? 0) - (a?.[k] ?? 0));
    const [u0 = 0, u1 = 0, u2 = 0] = u;
    const [w0 = 0, w1 = 0, w2 = 0] = w;
    const kreuz = [u1 * w2 - u2 * w1, u2 * w0 - u0 * w2, u0 * w1 - u1 * w0];
    if (norm(kreuz, 0, 3, x => x) <= grenze) null_++;
  }
  return null_;
}

/** mesh_findings of audit_models.py: each kind of problem across the meshes of a parsed file, by name. */
export function meshFunde(wurzel: Knoten): Map<string, number> {
  const funde = new Zaehler();
  for (const teil of teile(wurzel)) {
    const p = zahlen(teil.mesh.props.get('p')).werte;
    const anzahl = Math.floor(p.length / 3);
    const tri = zahlen(teil.mesh.props.get('tri')).werte;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < tri.length; i++) {
      min = Math.min(min, wert(tri, i));
      max = Math.max(max, wert(tri, i));
    }
    if (tri.length % 3 !== 0 || (tri.length > 0 && (min < 0 || max >= anzahl))) {
      funde.plus('triangle_index_out_of_range');
      continue;
    }
    vertexFunde(teil.mesh, anzahl, funde);
    funde.plus('zero_area_triangles', flaechenFunde(p, anzahl, tri));
    if (teil.skin !== undefined) skinFunde(teil, teil.skin, anzahl, funde);
  }
  return new Map([...funde].filter(([, n]) => n > 0));
}

const dreiecke = (wurzel: Knoten): number =>
  teile(wurzel)
    .filter(gerendert)
    .reduce((s, t) => s + Math.floor(groesse(t.mesh.props.get('tri')) / 3), 0);

/** The message Python's OSError carries for a file that cannot be opened. */
export function osFehler(fehler: unknown, pfad: string): string {
  const code = fehler instanceof Error && 'code' in fehler ? fehler.code : undefined;
  if (code === 'ENOENT') return `[Errno 2] No such file or directory: '${pfad}'`;
  if (code === 'EACCES' || code === 'EPERM') return `[Errno 13] Permission denied: '${pfad}'`;
  if (code === 'EISDIR') return `[Errno 21] Is a directory: '${pfad}'`;
  return String(fehler);
}

/** audit_mesh: the findings of one mesh file as `name xN` strings. */
export function pruefeMesh(pfad: string, rel: string): string[] {
  let wurzel: Knoten;
  try {
    wurzel = parse(readFileSync(pfad));
  } catch (fehler) {
    if (fehler instanceof MeshParseError) return [`unreadable: ${fehler.message}`];
    return [`unreadable: ${osFehler(fehler, pfad)}`];
  }
  const funde = meshFunde(wurzel);
  const aus = sortiert(funde.keys()).map(name => `${name} x${funde.get(name) ?? 0}`);
  const ziel = triangleTarget(rel);
  const n = dreiecke(wurzel);
  if (ziel !== undefined && n > ziel) aus.push(`triangles ${n} over target ${ziel}`);
  return aus;
}

const zweierPotenz = (x: number): boolean => x > 0 && (x & (x - 1)) === 0;

/** audit_texture: the findings of one model texture from its DDS header. */
export function pruefeTextur(kopf: Uint8Array): string[] {
  const text = (von: number, bis: number): string => String.fromCharCode(...kopf.subarray(von, bis));
  if (kopf.length < 128 || text(0, 4) !== 'DDS ') return ['not_dds_data'];
  const daten = new DataView(kopf.buffer, kopf.byteOffset, kopf.byteLength);
  const flags = daten.getUint32(8, true);
  const hoehe = daten.getUint32(12, true);
  const breite = daten.getUint32(16, true);
  const mipmaps = flags & 0x20000 ? daten.getUint32(28, true) : 1;
  const fourcc = daten.getUint32(80, true) & 4 ? text(84, 88) : '';
  const funde: string[] = [];
  if (fourcc === 'DX10') funde.push('dx10_header');
  else if (!KOMPRIMIERT.has(fourcc)) funde.push('uncompressed');
  if (mipmaps <= 1 && Math.max(breite, hoehe) > 4) funde.push('no_mipmaps');
  if (!(zweierPotenz(breite) && zweierPotenz(hoehe))) funde.push('not_power_of_two');
  if (Math.max(breite, hoehe) > MAX_TEXTURE_SIZE) funde.push(`larger_than_${MAX_TEXTURE_SIZE}`);
  return funde;
}
