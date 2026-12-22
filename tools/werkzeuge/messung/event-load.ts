/**
 * Report how many events the yearly pulse schedules for one country, and when.
 *
 * A country that receives several events within a few days reads as spam even when the yearly total is modest, so the
 * useful figure is the busiest window inside each year. Walks the two dispatch points that schedule dated events —
 * `MD_event_on_startup_events` (year 2000) and `trigger_year_<year>_events` — and follows the scripted effects they
 * call. Only scheduled deliveries count; events fired from options, decisions or on_actions depend on play.
 *
 *     node tools/werkzeuge/messung/event-load.ts --tag USA
 *     node tools/werkzeuge/messung/event-load.ts --tag POL --window 45 --threshold 3
 */
import { join } from 'node:path';
import { glob } from '../../pruefer/quellen.ts';
import { pyInt, pyRound, re, vergleiche } from '../../pruefer/py.ts';
import { Kommandozeile } from './argumente.ts';
import { dumps, liesRoh, WURZEL } from './skript.ts';

const STARTUP_YEAR = '2000';

const EVENT_RE = re(String.raw`(?:country|news)_event = (?:\{ id = ([\w.]+)(?: days = (\d+))?|([A-Za-z][\w.]*))`);
const CALL_RE = re(String.raw`^\s*(\w+) = yes\s*$`, { multiline: true });
const DEF_RE = re(String.raw`^(\w+) = \{\n(.*?)^\}\n`, { dotall: true, multiline: true });
const YEAR_RE = re(String.raw`^trigger_year_(\d{4})_events = \{\n(.*?)^\}\n`, { dotall: true, multiline: true });
const STARTUP_RE = re(String.raw`^MD_event_on_startup_events = \{\n(.*?)^\}\n`, { dotall: true, multiline: true });
const TOP_CALL_RE = re(String.raw`^\t(\w+) = yes$`, { multiline: true });

type Lieferung = readonly [string, number];

function loadEffects(root: string): Map<string, string> {
  const bodies = new Map<string, string>();
  for (const pfad of glob(root, 'common/scripted_effects/*.txt').sort(vergleiche))
    for (const m of DEF_RE.finditer(liesRoh(pfad))) if (!bodies.has(m.g(1))) bodies.set(m.g(1), m.g(2));
  return bodies;
}

function scopeOf(tag: string, block: string): string {
  const parts: string[] = [];
  for (const m of re(String.raw`(?<![A-Za-z0-9_])${tag} = \{`).finditer(block)) {
    let tiefe = 1;
    let i = m.end();
    while (i < block.length && tiefe > 0) {
      if (block[i] === '{') tiefe++;
      else if (block[i] === '}') tiefe--;
      i++;
    }
    parts.push(block.slice(m.end(), i - 1));
  }
  return parts.join('\n');
}

function deliveries(
  body: string,
  bodies: ReadonlyMap<string, string>,
  depth = 0,
  seen = new Set<string>(),
): Lieferung[] {
  const found: Lieferung[] = [...EVENT_RE.finditer(body)].map(m => [m.group(1) ?? m.g(3), pyInt(m.group(2) ?? '0')]);
  if (depth < 4)
    for (const m of CALL_RE.finditer(body)) {
      const name = m.g(1);
      const rumpf = bodies.get(name);
      if (rumpf !== undefined && !seen.has(name)) {
        seen.add(name);
        found.push(...deliveries(rumpf, bodies, depth + 1, seen));
      }
    }
  return found;
}

function collect(tag: string, root: string): Map<string, Lieferung[]> {
  const bodies = loadEffects(root);
  const yearly = liesRoh(join(root, 'common', 'scripted_effects', '00_yearly_effects.txt'));
  const rows = new Map<string, Lieferung[]>();
  const blocks: [string, string][] = [...YEAR_RE.finditer(yearly)].map(m => [m.g(1), m.g(2)]);
  const startup = STARTUP_RE.search(yearly);
  if (startup !== null) blocks.push([STARTUP_YEAR, startup.g(1)]);
  for (const [year, block] of blocks) {
    const zeile = rows.get(year) ?? [];
    rows.set(year, zeile);
    zeile.push(...deliveries(scopeOf(tag, block), bodies));
    for (const name of TOP_CALL_RE.alle(block)) {
      const rumpf = bodies.get(name);
      if (rumpf !== undefined) zeile.push(...deliveries(scopeOf(tag, rumpf), bodies));
    }
  }
  return rows;
}

const busiest = (days: readonly number[], window: number): number =>
  Math.max(0, ...days.map(start => days.filter(d => start <= d && d < start + window).length));

interface Jahr {
  count: number;
  peak: number;
  days: number[];
  events: string[];
}

const zahl = (n: number, breite: number): string => String(n).padStart(breite);

function main(): number {
  const args = new Kommandozeile('Report the scheduled event load for one country, by year.', [
    { name: '--tag', art: 'wert', hilfe: 'country tag (default: USA)' },
    { name: '--path', art: 'wert', hilfe: 'mod root (default: repo root)' },
    { name: '--window', art: 'zahl', hilfe: 'clustering window in days (default: 30)' },
    { name: '--threshold', art: 'zahl', hilfe: 'flag years with this many inside the window (default: 4)' },
    { name: '--json', art: 'schalter', hilfe: 'emit JSON instead of a table' },
  ]).parse(process.argv.slice(2));
  const tag = (args.text('--tag') ?? 'USA').toUpperCase();
  const window = args.zahl('--window', 30);
  const threshold = args.zahl('--threshold', 4);

  const rows = [...collect(tag, args.text('--path') ?? WURZEL)].filter(([, v]) => v.length > 0);
  if (rows.length === 0) {
    console.log(`no scheduled deliveries found for ${tag}`);
    return 0;
  }
  const summary = new Map<string, Jahr>();
  for (const [year, lieferungen] of rows.sort((a, b) => vergleiche(a[0], b[0]))) {
    const days = lieferungen.map(([, d]) => d).sort((a, b) => a - b);
    summary.set(year, {
      count: days.length,
      peak: busiest(days, window),
      days,
      events: [...lieferungen].sort((a, b) => a[1] - b[1]).map(([e]) => e),
    });
  }

  if (args.schalter('--json')) {
    console.log(dumps({ tag, window, years: summary }, 2));
    return 0;
  }

  const total = [...summary.values()].reduce((n, s) => n + s.count, 0);
  const mean = pyRound(total / summary.size, 1).toFixed(1);
  console.log(`${tag} scheduled event load  (${total} deliveries across ${summary.size} years, mean ${mean}/yr)`);
  console.log();
  console.log(`year   n  peak/${window}d  day-of-year offsets`);
  for (const [year, s] of summary) {
    const flag = s.peak >= threshold ? '  <-- clustered' : '';
    console.log(`${year} ${zahl(s.count, 3)}  ${zahl(s.peak, 5)}     ${s.days.join(', ')}${flag}`);
  }
  const hot = [...summary].filter(([, s]) => s.peak >= threshold);
  if (hot.length > 0) {
    console.log();
    console.log(`years with ${threshold} or more inside a ${window}-day window:`);
    for (const [year, s] of hot) console.log(`   ${year}: ${s.peak} of ${s.count}`);
  }
  const namespaces = new Map<string, number>();
  for (const s of summary.values())
    for (const event of s.events) {
      const name = event.split('.')[0] ?? event;
      namespaces.set(name, (namespaces.get(name) ?? 0) + 1);
    }
  console.log();
  console.log('by namespace:');
  for (const [name, count] of [...namespaces].sort((a, b) => b[1] - a[1] || vergleiche(a[0], b[0])))
    console.log(`   ${name.padEnd(38)} ${count}`);
  return 0;
}

process.exitCode = main();
