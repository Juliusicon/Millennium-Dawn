import { strRepr } from '../py.ts';

/** A property of a mesh node: 4-byte ints, 4-byte floats or length-prefixed byte strings. */
export type Eigenschaft =
  { art: 'i'; werte: Int32Array } | { art: 'f'; werte: Float32Array } | { art: 's'; werte: Uint8Array[] };

/** An object of a binary PDX mesh with its properties and children. */
export interface Knoten {
  name: string;
  tiefe: number;
  props: Map<string, Eigenschaft>;
  kinder: Knoten[];
}

/** A broken mesh file; the message is the one pdx_mesh.py raises. */
export class MeshParseError extends Error {}

class Kaputt extends Error {}

const KOPF = [0x40, 0x40, 0x62, 0x40];
const latin1 = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

export const kind = (k: Knoten, name: string): Knoten | undefined => k.kinder.find(c => c.name === name);

function u32(daten: Uint8Array, pos: number): number {
  if (pos + 4 > daten.length) throw new Kaputt();
  return (
    (daten[pos] ?? 0) +
    (daten[pos + 1] ?? 0) * 0x100 +
    (daten[pos + 2] ?? 0) * 0x10000 +
    (daten[pos + 3] ?? 0) * 0x1000000
  );
}

function eigenschaft(daten: Uint8Array, start: number, knoten: Knoten): number {
  if (start + 1 >= daten.length) throw new Kaputt();
  const laenge = daten[start + 1] ?? 0;
  const name = latin1(daten.subarray(start + 2, start + 2 + laenge));
  let pos = start + 2 + laenge;
  if (pos >= daten.length) throw new Kaputt();
  const art = String.fromCharCode(daten[pos] ?? 0);
  const anzahl = u32(daten, pos + 1);
  pos += 5;
  if (art === 'i' || art === 'f') {
    if (pos > daten.length || pos + 4 * anzahl > daten.length) throw new Kaputt();
    const kopie = daten.slice(pos, pos + 4 * anzahl).buffer;
    knoten.props.set(
      name,
      art === 'i' ? { art, werte: new Int32Array(kopie) } : { art, werte: new Float32Array(kopie) },
    );
    return pos + 4 * anzahl;
  }
  if (art !== 's') throw new MeshParseError(`unknown property type ${strRepr(art)} at byte ${pos}`);
  const werte: Uint8Array[] = [];
  for (let n = 0; n < anzahl && pos <= daten.length; n++) {
    const kopf = daten.subarray(pos, pos + 4);
    const groesse = kopf.reduceRight((s, b) => s * 256 + b, 0);
    werte.push(daten.subarray(pos + 4, pos + 4 + groesse));
    pos += 4 + groesse;
  }
  if (pos > daten.length) throw new MeshParseError(`string property ${strRepr(name)} runs past the end`);
  knoten.props.set(name, { art, werte });
  return pos;
}

/** pdx_mesh.parse: the tree of a `.mesh` file; the root holds the top-level objects. */
export function parse(daten: Uint8Array): Knoten {
  if (!KOPF.every((b, i) => daten[i] === b)) throw new MeshParseError('missing @@b@ header');
  const wurzel: Knoten = { name: '', tiefe: 0, props: new Map(), kinder: [] };
  const stapel = [wurzel];
  let pos = KOPF.length;
  try {
    while (pos < daten.length) {
      const marke = daten[pos] ?? 0;
      if (marke === 0x21) pos = eigenschaft(daten, pos, stapel[stapel.length - 1] ?? wurzel);
      else if (marke === 0x5b) {
        let tiefe = 0;
        while (daten[pos] === 0x5b) {
          tiefe++;
          pos++;
        }
        const ende = daten.indexOf(0, pos);
        if (ende < 0) throw new Kaputt();
        const knoten: Knoten = { name: latin1(daten.subarray(pos, ende)), tiefe, props: new Map(), kinder: [] };
        pos = ende + 1;
        while ((stapel[stapel.length - 1]?.tiefe ?? -1) >= tiefe) stapel.pop();
        stapel[stapel.length - 1]?.kinder.push(knoten);
        stapel.push(knoten);
      } else throw new MeshParseError(`unexpected byte 0x${marke.toString(16)} at ${pos}`);
    }
  } catch (fehler) {
    if (fehler instanceof Kaputt) throw new MeshParseError(`truncated or corrupt data near byte ${pos}`);
    throw fehler;
  }
  return wurzel;
}

function* lauf(k: Knoten): Generator<Knoten> {
  yield k;
  for (const c of k.kinder) yield* lauf(c);
}

/** A mesh with geometry, its skin and the joint count of its shape's skeleton. */
export interface Teil {
  mesh: Knoten;
  skin: Knoten | undefined;
  gelenke: number;
}

/** pdx_mesh.mesh_parts: every mesh that has geometry, in file order. */
export function teile(wurzel: Knoten): Teil[] {
  const aus: Teil[] = [];
  for (const form of lauf(wurzel)) {
    const gelenke = kind(form, 'skeleton')?.kinder.length ?? 0;
    for (const mesh of form.kinder)
      if (mesh.name === 'mesh' && mesh.props.has('p') && mesh.props.has('tri'))
        aus.push({ mesh, skin: kind(mesh, 'skin'), gelenke });
  }
  return aus;
}

/** Whether a mesh renders: its material's shader is not `Collision`. */
export function gerendert(teil: Teil): boolean {
  const shader = kind(teil.mesh, 'material')?.props.get('shader');
  if (shader === undefined || shader.art !== 's') return true;
  const erster = shader.werte[0];
  if (erster === undefined) return true;
  let ende = erster.length;
  while (ende > 0 && erster[ende - 1] === 0) ende--;
  return latin1(erster.subarray(0, ende)).toLowerCase() !== 'collision';
}

/** Number of values of a property, as numpy's `.size`. */
export const groesse = (e: Eigenschaft | undefined): number => e?.werte.length ?? 0;
