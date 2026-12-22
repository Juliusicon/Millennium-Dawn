import type { Befund, Schwere } from './befund.ts';
import { pyInt, re, strip } from './py.ts';

const ORTE = [
  re(String.raw`^(?P<file>[^:\n]+?\.\w+):(?P<line>\d+)\s*[-:]\s*(?P<msg>.+)$`),
  re(String.raw`^(?P<file>[^\n]+?\.\w+)\s*-\s*line\s*(?P<line>\d+)\s*-\s*(?P<msg>.+)$`),
  re(String.raw`^(?P<file>[^,\n]+?\.\w+),\s*line\s*(?P<line>\d+),\s*(?P<msg>.+)$`),
  re(String.raw`^(?P<prefix>[^\s].*?)\s*-\s*(?P<file>[^\n]+?\.\w+)\s*-\s*(?P<msg>.+)$`),
];

/** BaseValidator._parse_result_location: message, file and line read out of a free-form result line. */
export function ortAus(text: string): { message: string; file: string; line: number } {
  for (const muster of ORTE) {
    const m = muster.match(text);
    if (m === null) continue;
    const zeile = m.group('line');
    const praefix = m.group('prefix');
    let message = m.group('msg') ?? '';
    if (praefix) message = message ? `${praefix}: ${message}` : praefix;
    return { message, file: m.group('file') ?? '', line: zeile ? pyInt(zeile) : 0 };
  }
  return { message: text, file: '', line: 0 };
}

/** _label_from_failmsg: the group label a `_report` call without category derives from its fail message. */
export const kategorieAus = (failMsg: string): string => strip(strip(failMsg).replace(/:+$/, '')) || 'OTHER';

/** A result as `_report` takes it: a free-form line or a (message, file, line) tuple. */
export type Ergebnis = string | readonly [message: string, file: string, line: number];

/** BaseValidator._report: findings for `ergebnisse`, grouped under `kategorie` or the label of `failMsg`. */
export function melde(
  ergebnisse: readonly Ergebnis[],
  failMsg: string,
  schwere: Schwere = 'error',
  kategorie = '',
): Befund[] {
  const gruppe = kategorie || kategorieAus(failMsg);
  return ergebnisse.map(e => {
    const { message, file, line } = typeof e === 'string' ? ortAus(e) : { message: e[0], file: e[1], line: e[2] };
    return { severity: schwere, category: gruppe, message, file: file.replaceAll('\\', '/'), line };
  });
}
