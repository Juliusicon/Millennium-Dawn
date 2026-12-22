import type { Auswahl } from './auswahl.ts';

export type Schwere = 'error' | 'warning';

/** One finding, the shape of an entry in the `<name>.json` sidecar the CI reads. */
export interface Befund {
  severity: Schwere;
  category: string;
  message: string;
  file: string;
  line: number;
}

/** What one run hands a validator: the switches of the command line and the report lines it writes before the findings. */
export interface Lauf {
  readonly fix: boolean;
  readonly fixTags: readonly string[];
  readonly log: string[];
  /** The changed files a `--staged` or PR run is limited to; absent when the whole mod is checked. */
  readonly auswahl?: Auswahl;
  /** Validator-specific switches (`--hoi4-path`, `--texture-paths-from`), by name without dashes. */
  readonly optionen?: Readonly<Record<string, string>>;
}

/** A validator: `pruefe` reads the mod below `mod` and returns every finding, in report order. */
export interface Pruefer {
  titel: string;
  pruefe(mod: string, lauf: Lauf): Befund[];
  /** Writes the per-file index under build/index/ that lets a PR run read only the files it changed. */
  index?(mod: string): void;
}

/** A run without switches, for callers that only want the findings. */
export const stillerLauf = (): Lauf => ({ fix: false, fixTags: [], log: [] });
