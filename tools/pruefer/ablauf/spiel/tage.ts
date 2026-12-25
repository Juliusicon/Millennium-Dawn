import {
  ANLAUF_TAGE,
  EXIT,
  MESS_TAGE,
  ablegen,
  kennzahl,
  mangel,
  ramText,
  schluessel,
  spielen,
  verschiebe,
} from './kern.ts';

/**
 * `Leistung:` measure of the pull request (belege.json): one game start, prints `KENNZAHL days_per_min`. The belege stage
 * runs it main, head, head, main; the result of the head also serves `spiel.ts`, so the observer run needs no second start.
 *   node tools/pruefer/ablauf/spiel/tage.ts [--tage <n>]
 */
const args = process.argv.slice(2);
const i = args.indexOf('--tage');
const gemessen = i >= 0 ? Number(args[i + 1]) : MESS_TAGE;
if (!Number.isInteger(gemessen) || gemessen < 2) {
  console.error('usage: node tools/pruefer/ablauf/spiel/tage.ts [--tage <measured days after the start month>]');
  process.exit(EXIT.bedienfehler);
}
const tage = ANLAUF_TAGE + gemessen;
const wurzel = process.cwd();

try {
  const s = spielen(wurzel, wurzel, 'tage', tage);
  if ('verschoben' in s) process.exit(verschiebe(s.verschoben));
  const fehler = mangel(s, tage);
  if (fehler.length > 0 || s.aufnahme.days_per_min === null) {
    console.log(`Tage: ROT\n  ${fehler.join('\n  ')}`);
    process.exit(EXIT.rot);
  }
  ablegen(wurzel, schluessel(wurzel, tage), s.aufnahme);
  console.log(`Tage: ${String(s.aufnahme.tage)} Spieltage in ${String(s.aufnahme.dauer_s)} s, ${ramText(s.aufnahme)}`);
  kennzahl(s.aufnahme);
} catch (fehler) {
  console.error(fehler instanceof Error ? fehler.message : String(fehler));
  process.exit(EXIT.bedienfehler);
}
