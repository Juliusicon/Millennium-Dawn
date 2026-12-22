import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface Eintrag<T> {
  groesse: number;
  zeit: number;
  wert: T;
}

interface Datei<T> {
  version: number;
  eintraege: Record<string, Eintrag<T>>;
}

/**
 * What a validator extracted from each file, kept in `build/index/<name>.json` below the mod and reused while the
 * file's size and modification time stay the same. A run reads only the files that changed since the index was written.
 */
export class DateiIndex<T> {
  readonly #pfad: string;
  readonly #version: number;
  readonly #alt: Record<string, Eintrag<T>>;
  readonly #neu = new Map<string, Eintrag<T>>();
  #gelesen = 0;

  constructor(mod: string, name: string, version: number) {
    this.#pfad = join(mod, 'build', 'index', `${name}.json`);
    this.#version = version;
    let alt: Record<string, Eintrag<T>> = {};
    try {
      const daten = JSON.parse(readFileSync(this.#pfad, 'utf8')) as Datei<T>;
      if (daten.version === version) alt = daten.eintraege;
    } catch {
      alt = {};
    }
    this.#alt = alt;
  }

  /** The value for `schluessel` (a path relative to the mod) at `pfad`, from the index or freshly from `lies`. */
  hole(schluessel: string, pfad: string, lies: () => T): T {
    const vorher = this.#neu.get(schluessel);
    if (vorher !== undefined) return vorher.wert;
    let groesse = -1;
    let zeit = -1;
    try {
      const s = statSync(pfad);
      groesse = s.size;
      zeit = s.mtimeMs;
    } catch {
      return lies();
    }
    const alt = this.#alt[schluessel];
    if (alt !== undefined && alt.groesse === groesse && alt.zeit === zeit) {
      this.#neu.set(schluessel, alt);
      return alt.wert;
    }
    this.#gelesen++;
    const eintrag = { groesse, zeit, wert: lies() };
    this.#neu.set(schluessel, eintrag);
    return eintrag.wert;
  }

  /** How many files this run read because the index had no current entry for them. */
  get gelesen(): number {
    return this.#gelesen;
  }

  /** Writes the index; `vollstaendig` drops the entries of files this run did not visit (they are gone). */
  speichere(vollstaendig: boolean): void {
    const eintraege: Record<string, Eintrag<T>> = vollstaendig ? {} : { ...this.#alt };
    for (const [k, e] of this.#neu) eintraege[k] = e;
    mkdirSync(dirname(this.#pfad), { recursive: true });
    writeFileSync(this.#pfad, JSON.stringify({ version: this.#version, eintraege } satisfies Datei<T>));
  }
}
