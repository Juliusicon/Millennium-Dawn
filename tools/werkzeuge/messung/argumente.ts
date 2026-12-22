import { basename } from 'node:path';
import { pyInt } from '../../pruefer/py.ts';

/** How an option takes its value: one string, one int, none, one or more strings, or any number of strings. */
export type Art = 'wert' | 'zahl' | 'schalter' | 'liste+' | 'liste*';

/** One `--name` option of an argparse-style command line. */
export interface Option {
  readonly name: string;
  readonly art: Art;
  readonly hilfe: string;
  readonly auswahl?: readonly string[];
  readonly metavar?: string;
}

type Wert = string | number | boolean | string[];

const BREITE = 78;
const HILFE_SPALTE = 24;

class Fehler extends Error {}

const istOption = (token: string): boolean =>
  token.startsWith('-') && token !== '-' && !/^-\d+$|^-\d*\.\d+$/.test(token);

function metavar(o: Option): string {
  if (o.metavar !== undefined) return o.metavar;
  return o.auswahl === undefined ? o.name.slice(2).toUpperCase().replaceAll('-', '_') : `{${o.auswahl.join(',')}}`;
}

function aufruf(o: Option): string {
  const m = metavar(o);
  switch (o.art) {
    case 'schalter':
      return o.name;
    case 'wert':
    case 'zahl':
      return `${o.name} ${m}`;
    case 'liste+':
      return `${o.name} ${m} [${m} ...]`;
    case 'liste*':
      return `${o.name} [${m} ...]`;
  }
}

function umbrechen(woerter: readonly string[], breite: number): string[] {
  const zeilen: string[] = [];
  let zeile = '';
  for (const wort of woerter) {
    if (zeile !== '' && zeile.length + 1 + wort.length > breite) {
      zeilen.push(zeile);
      zeile = wort;
    } else zeile = zeile === '' ? wort : `${zeile} ${wort}`;
  }
  if (zeile !== '') zeilen.push(zeile);
  return zeilen;
}

/** The options an argparse parser was given, read back after {@link parse}. */
export class Argumente {
  readonly #werte: ReadonlyMap<string, Wert>;
  constructor(werte: ReadonlyMap<string, Wert>) {
    this.#werte = werte;
  }
  text(name: string): string | undefined {
    const w = this.#werte.get(name);
    return typeof w === 'string' ? w : undefined;
  }
  zahl(name: string, standard: number): number {
    const w = this.#werte.get(name);
    return typeof w === 'number' ? w : standard;
  }
  schalter(name: string): boolean {
    return this.#werte.get(name) === true;
  }
  liste(name: string): string[] | undefined {
    const w = this.#werte.get(name);
    return Array.isArray(w) ? w : undefined;
  }
}

/** An argparse-compatible command line: `--name value`, `--name=value`, unique prefixes, `-h`; errors exit 2. */
export class Kommandozeile {
  readonly #prog = basename(process.argv[1] ?? 'werkzeug');
  readonly #beschreibung: string;
  readonly #optionen: readonly Option[];
  constructor(beschreibung: string, optionen: readonly Option[]) {
    this.#beschreibung = beschreibung;
    this.#optionen = optionen;
  }

  usage(): string {
    const teile = ['[-h]', ...this.#optionen.map(o => `[${aufruf(o)}]`)];
    const kopf = `usage: ${this.#prog} `;
    return umbrechen(teile, BREITE - kopf.length)
      .map((z, i) => (i === 0 ? kopf : ' '.repeat(kopf.length)) + z)
      .join('\n');
  }

  hilfe(): string {
    const zeilen = [this.usage(), '', ...umbrechen(this.#beschreibung.split(' '), BREITE), '', 'options:'];
    const eintrag = (links: string, text: string): void => {
      const rumpf = umbrechen(text.split(' '), BREITE - HILFE_SPALTE);
      const kopf = `  ${links}`;
      if (kopf.length <= HILFE_SPALTE - 2) {
        zeilen.push(kopf.padEnd(HILFE_SPALTE) + (rumpf[0] ?? ''));
        rumpf.shift();
      } else zeilen.push(kopf);
      for (const z of rumpf) zeilen.push(' '.repeat(HILFE_SPALTE) + z);
    };
    eintrag('-h, --help', 'show this help message and exit');
    for (const o of this.#optionen) eintrag(aufruf(o), o.hilfe);
    return zeilen.join('\n');
  }

  /** Parses `argv` as argparse would; prints help or a usage error and exits where argparse exits. */
  parse(argv: readonly string[]): Argumente {
    try {
      return new Argumente(this.#lies(argv));
    } catch (e) {
      if (!(e instanceof Fehler)) throw e;
      process.stderr.write(`${this.usage()}\n${this.#prog}: error: ${e.message}\n`);
      process.exit(2);
    }
  }

  #finde(name: string): Option | 'hilfe' {
    if (name === '-h' || name === '--help') return 'hilfe';
    const genau = this.#optionen.find(o => o.name === name);
    if (genau !== undefined) return genau;
    const passend = [...this.#optionen.map(o => o.name), '--help'].filter(
      n => n.startsWith(name) && name.startsWith('--'),
    );
    if (passend.length > 1) throw new Fehler(`ambiguous option: ${name} could match ${passend.join(', ')}`);
    const einzige = passend[0];
    if (einzige === undefined) throw new Fehler(`unrecognized arguments: ${name}`);
    return einzige === '--help' ? 'hilfe' : this.#finde(einzige);
  }

  #lies(argv: readonly string[]): Map<string, Wert> {
    const werte = new Map<string, Wert>();
    const fremd: string[] = [];
    const pruefeAuswahl = (o: Option, w: string): string => {
      if (o.auswahl !== undefined && !o.auswahl.includes(w))
        throw new Fehler(`argument ${o.name}: invalid choice: '${w}' (choose from ${o.auswahl.join(', ')})`);
      return w;
    };
    for (let i = 0; i < argv.length; i++) {
      const token = argv[i] ?? '';
      if (!istOption(token)) {
        fremd.push(token);
        continue;
      }
      const gleich = token.indexOf('=');
      const o = this.#finde(gleich < 0 ? token : token.slice(0, gleich));
      if (o === 'hilfe') {
        process.stdout.write(`${this.hilfe()}\n`);
        process.exit(0);
      }
      const explizit = gleich < 0 ? undefined : token.slice(gleich + 1);
      const folgende = (): string[] => {
        const liste: string[] = [];
        while (i + 1 < argv.length && !istOption(argv[i + 1] ?? '')) liste.push(argv[++i] ?? '');
        return liste;
      };
      switch (o.art) {
        case 'schalter':
          if (explizit !== undefined) throw new Fehler(`argument ${o.name}: ignored explicit argument '${explizit}'`);
          werte.set(o.name, true);
          break;
        case 'wert':
        case 'zahl': {
          const roh = explizit ?? (i + 1 < argv.length && !istOption(argv[i + 1] ?? '') ? argv[++i] : undefined);
          if (roh === undefined) throw new Fehler(`argument ${o.name}: expected one argument`);
          if (o.art === 'wert') {
            werte.set(o.name, pruefeAuswahl(o, roh));
            break;
          }
          try {
            werte.set(o.name, pyInt(roh));
          } catch {
            throw new Fehler(`argument ${o.name}: invalid int value: '${roh}'`);
          }
          break;
        }
        case 'liste+':
        case 'liste*': {
          const liste = explizit === undefined ? folgende() : [explizit];
          if (o.art === 'liste+' && liste.length === 0)
            throw new Fehler(`argument ${o.name}: expected at least one argument`);
          werte.set(
            o.name,
            liste.map(w => pruefeAuswahl(o, w)),
          );
          break;
        }
      }
    }
    if (fremd.length > 0) throw new Fehler(`unrecognized arguments: ${fremd.join(' ')}`);
    return werte;
  }
}
