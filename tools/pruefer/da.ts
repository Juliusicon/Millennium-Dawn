/** The element at `i` of a list or string; an index outside it is a bug of the caller. */
export function at<T>(liste: readonly T[], i: number): T;
export function at(text: string, i: number): string;
export function at<T>(liste: readonly T[] | string, i: number): T | string {
  const wert = liste[i];
  if (wert === undefined) throw new RangeError(`index ${i} outside 0..${liste.length - 1}`);
  return wert;
}

/** The value of a key the caller knows is in the map. */
export function wert<K, V>(map: ReadonlyMap<K, V>, schluessel: K): V {
  const w = map.get(schluessel);
  if (w === undefined) throw new RangeError(`missing key ${String(schluessel)}`);
  return w;
}

/** A value the caller knows is there. */
export function da<T>(w: T | null | undefined): T {
  if (w === undefined || w === null) throw new TypeError('expected a value');
  return w;
}
