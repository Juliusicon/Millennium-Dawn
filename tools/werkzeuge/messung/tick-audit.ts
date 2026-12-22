/**
 * Report how much recurring work Millennium Dawn does every in-game day, week and month.
 *
 * HOI4 fires on_daily/on_weekly/on_monthly (GLOBAL, every country) and their `_<TAG>` forms on its own; everything that
 * runs on a cadence hangs off one of them. A scripted_effect, event or decision counts only when it is reachable from
 * such a hook; `country_event = { id = X days = N }` is a one-shot delay unless X reschedules itself.
 *
 *     node tools/werkzeuge/messung/tick-audit.ts [--cadence daily|weekly|monthly] [--top N] [--tag TAG]
 *     node tools/werkzeuge/messung/tick-audit.ts --list all|hooks|events|decisions|loops [--limit N]
 *     node tools/werkzeuge/messung/tick-audit.ts --json PATH | --flamegraph PATH | --tree PATH
 *     node tools/werkzeuge/messung/tick-audit.ts --spot-check [PATH ...] [--format json] [--fail-on high]
 */
import { rstrip, vergleiche } from '../../pruefer/py.ts';
import { ohneKommentare } from '../../pruefer/quellen.ts';
import { Kommandozeile } from './argumente.ts';
import { dumps, schreibeAtomar, WURZEL, zeileVon } from './skript.ts';
import { buildCallTree, writeFlamegraph } from './tick-baum.ts';
import {
  alsInt,
  bucketForDays,
  CADENCES,
  type Cadence,
  callsOf,
  countStatements,
  type EffectCache,
  type EventInfo,
  expandEffect,
  extractDirectEventFires,
  extractPlainEventsBlock,
  extractRandomEvents,
  extractScriptedCalls,
  immediateBlock,
  indexEffectLocations,
  indexEvents,
  indexScriptedEffects,
  iterHookBlocks,
  iterTxt,
  rel,
  topLevelBlocks,
  depth0Assignments,
} from './tick-index.ts';
import { rank, renderSpotChecks, scanSpotChecks, SEVERITIES } from './tick-spot.ts';

const CADENCE_DAYS: Record<Cadence, number> = { daily: 1, weekly: 7, monthly: 30 };
const DECISION_TIMER_FIELDS = ['days_mission_timeout', 'days_remove', 'days_re_enable'];
const LIST_CHOICES = ['hooks', 'events', 'decisions', 'loops'];

const sortiert = (werte: Iterable<string>): string[] => [...werte].sort(vergleiche);

interface Hook {
  cadence: Cadence;
  scope: string;
  file: string;
  line: number;
  direct_effect_calls: string[];
  reached_effects: string[];
  call_edges: number;
  work_units: number;
  events_direct: string[];
  events_random: string[];
}

interface TimedDecision {
  name: string;
  timer_field: string;
  timer_value: string;
  days: number | null;
  bucket: string;
  recurring: boolean;
  file: string;
  line: number;
}

interface EventLoop {
  id: string;
  days: number | null;
  bucket: string;
  trigger: 'immediate' | 'option';
  type: string;
  file: string;
  line: number;
}

interface FiredBy {
  cadence: Cadence;
  scope: string;
  hook: string;
  kind: 'direct' | 'random';
}

interface EventFire {
  def: string;
  type: string;
  fired_by: FiredBy[];
}

interface CadenceReport {
  global_hooks: number;
  per_country_hooks: number;
  countries_with_own_hook: string[];
  global_work_units: number;
  events_direct: string[];
  events_random_pool: string[];
  timed_decisions: TimedDecision[];
  event_loops: EventLoop[];
}

interface CountryRow {
  tag: string;
  total_work_units: number;
  own_hooks: number;
  by_cadence: Record<Cadence, number>;
}

interface Report {
  totals: { scripted_effects_indexed: number; events_indexed: number };
  cadences: Record<Cadence, CadenceReport>;
  timed_decisions: TimedDecision[];
  event_loops: EventLoop[];
  event_fires: Map<string, EventFire>;
  hooks: Hook[];
  global_work_by_cadence: Record<Cadence, number>;
  per_country: CountryRow[];
  focus_tag?: string;
  focus_hooks?: Hook[];
}

function collectHooks(effects: ReadonlyMap<string, string>, events: ReadonlyMap<string, EventInfo>): Hook[] {
  const calls = callsOf(effects);
  const cache: EffectCache = new Map();
  const hooks: Hook[] = [];
  for (const h of iterHookBlocks()) {
    const directCalls = extractScriptedCalls(h.body, effects);
    const reached = new Set<string>();
    let edges = 0;
    for (const name of directCalls) {
      reached.add(name);
      const [sub, subEdges] = expandEffect(name, effects, calls, cache);
      for (const s of sub) reached.add(s);
      edges += 1 + subEdges;
    }
    const work =
      countStatements(h.body) + [...reached].reduce((n, name) => n + countStatements(effects.get(name) ?? ''), 0);
    const direct = new Set(
      [...extractDirectEventFires(h.body).map(([eid]) => eid), ...extractPlainEventsBlock(h.body)].filter(eid =>
        events.has(eid),
      ),
    );
    hooks.push({
      cadence: h.cadence,
      scope: h.tag ?? 'GLOBAL',
      file: rel(h.path),
      line: zeileVon(h.clean, h.start),
      direct_effect_calls: sortiert(directCalls),
      reached_effects: sortiert(reached),
      call_edges: edges,
      work_units: work,
      events_direct: sortiert(direct),
      events_random: sortiert(new Set(extractRandomEvents(h.body).filter(eid => events.has(eid)))),
    });
  }
  return hooks;
}

function collectTimedDecisions(): TimedDecision[] {
  const timed: TimedDecision[] = [];
  for (const [path, text] of iterTxt('common/decisions')) {
    const clean = ohneKommentare(text);
    for (const [, catBody, catStart] of topLevelBlocks(clean, true)) {
      const catBodyStart = clean.indexOf('{', catStart) + 1;
      for (const [dname, dbody, doff] of topLevelBlocks(catBody, true)) {
        const fields = depth0Assignments(dbody);
        const timers = DECISION_TIMER_FIELDS.flatMap(f => {
          const v = fields.get(f);
          return v === undefined ? [] : [[f, v] as const];
        });
        const first = timers[0];
        if (first === undefined) continue;
        let field = first[0];
        let value = first[1];
        let days: number | null = null;
        for (const [f, v] of timers) {
          const n = alsInt(v);
          if (n !== null && (days === null || n < days)) [field, value, days] = [f, v, n];
        }
        timed.push({
          name: dname,
          timer_field: field,
          timer_value: value,
          days,
          bucket: days === null ? 'variable' : bucketForDays(days),
          recurring: (fields.get('fire_only_once') ?? 'yes') === 'no',
          file: rel(path),
          line: zeileVon(clean, catBodyStart + doff),
        });
      }
    }
  }
  return timed;
}

function collectEventLoops(events: ReadonlyMap<string, EventInfo>): EventLoop[] {
  const loops: EventLoop[] = [];
  for (const [eid, info] of events) {
    let trigger: EventLoop['trigger'] = 'immediate';
    let fire = extractDirectEventFires(immediateBlock(info.body)).find(([id]) => id === eid);
    if (fire === undefined) {
      trigger = 'option';
      fire = extractDirectEventFires(info.body).find(([id]) => id === eid);
    }
    if (fire === undefined) continue;
    const days = fire[1];
    loops.push({
      id: eid,
      days,
      bucket: trigger === 'immediate' ? bucketForDays(days) : 'player',
      trigger,
      type: info.type,
      file: info.file,
      line: info.line,
    });
  }
  return loops;
}

const proCadence = <T>(f: (c: Cadence) => T): Record<Cadence, T> => ({
  daily: f('daily'),
  weekly: f('weekly'),
  monthly: f('monthly'),
});

function buildReport(tagFilter: string | undefined): Report {
  const effects = indexScriptedEffects();
  const events = indexEvents();
  const hooks = collectHooks(effects, events);
  const timedDecisions = collectTimedDecisions();
  const eventLoops = collectEventLoops(events);

  const eventFires = new Map<string, EventFire>();
  for (const h of hooks)
    for (const [kind, ids] of [
      ['direct', h.events_direct],
      ['random', h.events_random],
    ] as const)
      for (const eid of ids) {
        const loc = events.get(eid);
        let rec = eventFires.get(eid);
        if (rec === undefined) {
          rec = {
            def: `${loc?.file ?? '?'}:${loc?.line.toString() ?? '?'}`,
            type: loc?.type ?? '?',
            fired_by: [],
          };
          eventFires.set(eid, rec);
        }
        rec.fired_by.push({ cadence: h.cadence, scope: h.scope, hook: `${h.file}:${h.line.toString()}`, kind });
      }

  const globalWork = proCadence(c =>
    hooks.filter(h => h.cadence === c && h.scope === 'GLOBAL').reduce((n, h) => n + h.work_units, 0),
  );
  const cadences = proCadence((cadence): CadenceReport => {
    const ch = hooks.filter(h => h.cadence === cadence);
    const perTag = ch.filter(h => h.scope !== 'GLOBAL');
    return {
      global_hooks: ch.length - perTag.length,
      per_country_hooks: perTag.length,
      countries_with_own_hook: sortiert(new Set(perTag.map(h => h.scope))),
      global_work_units: globalWork[cadence],
      events_direct: sortiert(new Set(ch.flatMap(h => h.events_direct))),
      events_random_pool: sortiert(new Set(ch.flatMap(h => h.events_random))),
      timed_decisions: timedDecisions.filter(d => d.bucket === cadence),
      event_loops: eventLoops.filter(e => e.bucket === cadence),
    };
  });

  const perCountry = new Map<string, Record<Cadence, { work: number; own: number }>>();
  for (const h of hooks) {
    if (h.scope === 'GLOBAL') continue;
    const pc = perCountry.get(h.scope) ?? proCadence(() => ({ work: 0, own: 0 }));
    perCountry.set(h.scope, pc);
    pc[h.cadence].work += h.work_units;
    pc[h.cadence].own++;
  }
  const countryRows = [...perCountry]
    .map(([tag, data]): CountryRow => {
      const byCadence = proCadence(c => data[c].work + globalWork[c]);
      return {
        tag,
        total_work_units: CADENCES.reduce((n, c) => n + byCadence[c], 0),
        own_hooks: CADENCES.reduce((n, c) => n + data[c].own, 0),
        by_cadence: byCadence,
      };
    })
    .sort((a, b) => b.total_work_units - a.total_work_units);

  const report: Report = {
    totals: { scripted_effects_indexed: effects.size, events_indexed: events.size },
    cadences,
    timed_decisions: timedDecisions,
    event_loops: eventLoops,
    event_fires: eventFires,
    hooks,
    global_work_by_cadence: globalWork,
    per_country: countryRows,
  };
  if (tagFilter !== undefined && tagFilter !== '') {
    report.focus_tag = tagFilter;
    report.focus_hooks = hooks.filter(h => h.scope === tagFilter || h.scope === 'GLOBAL');
  }
  return report;
}

const BOLD = '\x1b[1m';
const CYAN = '\x1b[96m';
const GREEN = '\x1b[92m';
const YELLOW = '\x1b[93m';
const GRAY = '\x1b[90m';
const ENDC = '\x1b[0m';

const faerber =
  (an: boolean) =>
  (farbe: string, text: string | number): string =>
    an ? `${farbe}${text.toString()}${ENDC}` : text.toString();

const zaehlen = (werte: readonly string[]): Map<string, number> => {
  const n = new Map<string, number>();
  for (const w of werte) n.set(w, (n.get(w) ?? 0) + 1);
  return n;
};

function renderText(report: Report, top: number, cadenceFilter: Cadence | undefined, farbig: boolean): string {
  const c = faerber(farbig);
  const out: string[] = [];
  const t = report.totals;
  out.push(c(BOLD, 'MILLENNIUM DAWN - RECURRING TICK AUDIT'));
  out.push(
    `Indexed ${t.scripted_effects_indexed.toString()} scripted_effects, ${t.events_indexed.toString()} events.  ` +
      c(GRAY, '(only work reachable from real hooks is counted)'),
  );
  out.push('');
  for (const cadence of cadenceFilter === undefined ? CADENCES : [cadenceFilter]) {
    const cd = report.cadences[cadence];
    out.push(c(BOLD + CYAN, `== ${cadence.toUpperCase()} ${'='.repeat(60 - cadence.length)}`));
    out.push(
      `  Hooks: ${c(GREEN, cd.global_hooks)} global  +  ${c(GREEN, cd.per_country_hooks)} per-country across ${cd.countries_with_own_hook.length.toString()} countries`,
    );
    out.push(
      `  Per-tick script ops in GLOBAL hooks (effects + checks, paid by every country): ${c(YELLOW, cd.global_work_units)}`,
    );
    out.push(
      `  Events fired directly by these hooks: ${c(YELLOW, cd.events_direct.length)} via country_event/news_event, ` +
        `${c(YELLOW, cd.events_random_pool.length)} in random_events pools ${c(GRAY, '(~1 fires per tick, weighted)')}`,
    );
    if (cd.timed_decisions.length > 0)
      out.push(`  Timed decisions (days~${CADENCE_DAYS[cadence].toString()}): ${c(YELLOW, cd.timed_decisions.length)}`);
    if (cd.event_loops.length > 0) out.push(`  Self-rescheduling event loops: ${c(YELLOW, cd.event_loops.length)}`);
    out.push('');
  }
  if (cadenceFilter === undefined) {
    out.push(c(BOLD + CYAN, `== HEAVIEST COUNTRIES (by per-tick script ops) ${'='.repeat(14)}`));
    out.push(c(GRAY, '  ops = effects + limit/trigger checks; total = own hooks + all GLOBAL hooks it also runs'));
    out.push(
      `  ${'TAG'.padEnd(6)}${'total'.padStart(8)}${'daily'.padStart(8)}${'weekly'.padStart(8)}${'monthly'.padStart(9)}${'own'.padStart(6)}`,
    );
    for (const row of report.per_country.slice(0, top)) {
      const bc = row.by_cadence;
      out.push(
        `  ${row.tag.padEnd(6)}${String(row.total_work_units).padStart(8)}${String(bc.daily).padStart(8)}` +
          `${String(bc.weekly).padStart(8)}${String(bc.monthly).padStart(9)}${String(row.own_hooks).padStart(6)}`,
      );
    }
    out.push('');
  }
  const td = report.timed_decisions;
  const el = report.event_loops;
  out.push(c(BOLD + CYAN, `== TIMERS (B) ${'='.repeat(47)}`));
  const byBucket = zaehlen(td.map(d => d.bucket));
  out.push(
    `  Timed decisions: ${['daily', 'weekly', 'monthly', 'variable', 'other'].map(b => `${(byBucket.get(b) ?? 0).toString()} ${b}`).join(', ')}` +
      `  (total ${td.length.toString()}; ${td.filter(d => d.recurring).length.toString()} recurring / fire_only_once=no)`,
  );
  const loopBucket = zaehlen(el.map(e => e.bucket));
  out.push(
    `  Self-rescheduling event loops (immediate=auto): ${['daily', 'weekly', 'monthly', 'other', 'player'].map(b => `${(loopBucket.get(b) ?? 0).toString()} ${b}`).join(', ')}` +
      `  (total ${el.length.toString()}; ${el.filter(e => e.trigger === 'immediate').length.toString()} auto)`,
  );
  out.push('');
  out.push(
    c(
      GRAY,
      'Notes: GLOBAL hooks fire once per country per period, all in the same game hour (on_monthly at 1:00 on the 1st), ' +
        "so a period's work lands in one tick. 'ops' counts `key = ...` statements (effects + limit/trigger checks) in " +
        'each hook plus every scripted_effect it reaches - a work proxy, not CPU time. `country_event ... days=N` is a ' +
        'one-shot delay unless the event reschedules itself (counted under loops).',
    ),
  );
  return out.join('\n');
}

function renderList(
  report: Report,
  what: readonly string[],
  cadenceFilter: Cadence | undefined,
  tagFilter: string | undefined,
  limit: number,
  farbig: boolean,
): string {
  const c = faerber(farbig);
  const want = new Set(what.includes('all') ? LIST_CHOICES : what);
  const cadences: readonly Cadence[] = cadenceFilter === undefined ? CADENCES : [cadenceFilter];
  const out: string[] = [];
  const section = (title: string): void => {
    out.push(c(BOLD + CYAN, `== ${title} ${'='.repeat(Math.max(0, 58 - title.length))}`));
  };
  const emit = (rows: string[]): void => {
    out.push(...(limit === 0 ? rows : rows.slice(0, limit)));
    if (limit !== 0 && rows.length > limit)
      out.push(c(GRAY, `  ... ${(rows.length - limit).toString()} more (raise --limit)`));
    if (rows.length === 0) out.push(c(GRAY, '  (none)'));
    out.push('');
  };
  const tagOk = (scope: string): boolean => tagFilter === undefined || scope === tagFilter || scope === 'GLOBAL';

  if (want.has('hooks')) {
    section('HOOKS (recurring on_action blocks)');
    const hooks = [...report.hooks].sort(
      (a, b) => b.work_units - a.work_units || vergleiche(a.cadence, b.cadence) || vergleiche(a.scope, b.scope),
    );
    emit(
      hooks
        .filter(h => cadences.includes(h.cadence) && tagOk(h.scope))
        .map(
          h =>
            `  [${h.cadence.padEnd(7)}] ${h.scope.padEnd(7)} ${c(YELLOW, `${h.work_units.toString()} ops`)}, ` +
            `${h.call_edges.toString()} calls, ${(h.events_direct.length + h.events_random.length).toString()} event-fires  ` +
            c(GRAY, `${h.file}:${h.line.toString()}`),
        ),
    );
  }
  if (want.has('events')) {
    section('EVENTS fired directly by recurring hooks');
    const rows: string[] = [];
    for (const [eid, rec] of [...report.event_fires].sort((a, b) => vergleiche(a[0], b[0]))) {
      const fb = rec.fired_by.filter(f => cadences.includes(f.cadence) && tagOk(f.scope));
      if (fb.length === 0) continue;
      const liste = (werte: string[]): string => sortiert(new Set(werte)).join(',');
      rows.push(
        `  ${c(YELLOW, eid)} [${liste(fb.map(f => f.cadence))}] by ${liste(fb.map(f => f.scope))} (${liste(fb.map(f => f.kind))})  ` +
          c(GRAY, `def ${rec.def}`),
      );
    }
    emit(rows);
  }
  if (want.has('decisions')) {
    section('TIMED DECISIONS (real timer fields)');
    emit(
      [...report.timed_decisions]
        .sort((a, b) => vergleiche(a.bucket, b.bucket) || vergleiche(a.name, b.name))
        .filter(d => cadenceFilter === undefined || d.bucket === cadenceFilter)
        .map(
          d =>
            `  ${c(YELLOW, d.name)}  ${d.timer_field}=${d.timer_value} [${d.bucket}]${d.recurring ? ' recurring' : ''}  ` +
            c(GRAY, `${d.file}:${d.line.toString()}`),
        ),
    );
  }
  if (want.has('loops')) {
    section('SELF-RESCHEDULING EVENT LOOPS');
    emit(
      [...report.event_loops]
        .sort((a, b) => vergleiche(a.trigger, b.trigger) || vergleiche(a.id, b.id))
        .filter(e => cadenceFilter === undefined || e.bucket === cadenceFilter)
        .map(
          e =>
            `  ${c(YELLOW, e.id)}  ${e.trigger} days=${e.days?.toString() ?? 'None'} [${e.bucket}]  ` +
            c(GRAY, `${e.file}:${e.line.toString()}`),
        ),
    );
  }
  return rstrip(out.join('\n'));
}

const schreibeJson = (pfad: string, wert: unknown): void => {
  schreibeAtomar(pfad, `${dumps(wert, 2)}\n`);
};

const istCadence = (s: string | undefined): s is Cadence => CADENCES.some(c => c === s);

function main(): number {
  const args = new Kommandozeile("Audit Millennium Dawn's daily/weekly/monthly recurring workload.", [
    { name: '--cadence', art: 'wert', auswahl: CADENCES, hilfe: 'Restrict the report to one cadence.' },
    { name: '--top', art: 'zahl', hilfe: 'How many countries to list in the heaviest-country table.' },
    { name: '--tag', art: 'wert', hilfe: 'Focus a single country tag (filters --list hooks/events).' },
    {
      name: '--list',
      art: 'liste+',
      auswahl: [...LIST_CHOICES, 'all'],
      metavar: '{hooks,events,decisions,loops,all}',
      hilfe:
        'Itemize exactly what is flagged, with file:line, instead of the summary. Combine with --cadence / --tag / --limit.',
    },
    { name: '--limit', art: 'zahl', hilfe: 'Max items per --list section (0 = unlimited). Default 50.' },
    { name: '--json', art: 'wert', metavar: 'PATH', hilfe: 'Write the full report as JSON.' },
    {
      name: '--spot-check',
      art: 'liste*',
      metavar: 'PATH',
      hilfe: 'Run deterministic static performance findings on selected paths.',
    },
    { name: '--format', art: 'wert', auswahl: ['text', 'json'], hilfe: 'Spot-check output format.' },
    {
      name: '--fail-on',
      art: 'wert',
      auswahl: [...SEVERITIES, 'none'],
      hilfe: 'Fail when spot-check findings meet this severity.',
    },
    {
      name: '--flamegraph',
      art: 'wert',
      metavar: 'PATH',
      hilfe:
        'Write a self-contained interactive HTML call-tree (profiler-style view of what each tick runs). Open it in a browser.',
    },
    { name: '--tree', art: 'wert', metavar: 'PATH', hilfe: 'Write the raw call tree as JSON.' },
    { name: '--no-color', art: 'schalter', hilfe: 'Disable ANSI colors.' },
  ]).parse(process.argv.slice(2));
  const cadenceText = args.text('--cadence');
  const cadence = istCadence(cadenceText) ? cadenceText : undefined;
  const limit = args.zahl('--limit', 50);
  const json = args.text('--json');
  const list = args.liste('--list');
  const tag = args.text('--tag');

  const spot = args.liste('--spot-check');
  if (spot !== undefined) {
    const report = scanSpotChecks(spot, cadence ?? null);
    if (json !== undefined && json !== '') {
      schreibeJson(json, report);
      console.log(`Wrote ${json}`);
    }
    console.log(args.text('--format') === 'json' ? dumps(report, 2) : renderSpotChecks(report, limit));
    if (
      report.diagnostics.some(
        d => d.fatal === true || /^(?:path is outside|missing or unsupported|unsupported file)/.test(d.message),
      )
    )
      return 2;
    const failOn = args.text('--fail-on') ?? 'none';
    const grenze = SEVERITIES.find(s => s === failOn);
    if (grenze !== undefined && report.findings.some(f => rank(f.severity) <= rank(grenze))) return 1;
    return 0;
  }

  const flamegraph = args.text('--flamegraph');
  const tree = args.text('--tree');
  const gesetzt = (w: string | undefined): w is string => w !== undefined && w !== '';
  if (gesetzt(flamegraph) || gesetzt(tree)) {
    const root = buildCallTree(indexScriptedEffects(), indexEvents(), indexEffectLocations());
    if (gesetzt(tree)) {
      schreibeJson(tree, root);
      console.log(`Wrote ${tree}`);
    }
    if (gesetzt(flamegraph)) {
      writeFlamegraph(root, flamegraph, WURZEL);
      console.log(`Wrote ${flamegraph}  (${root.total.toLocaleString('en-US')} total ops)`);
    }
    if (!gesetzt(json) && list === undefined) return 0;
  }

  const report = buildReport(tag);
  if (gesetzt(json)) {
    schreibeJson(json, report);
    console.log(`Wrote ${json}`);
  }
  const farbig = !args.schalter('--no-color') && process.stdout.isTTY;
  console.log(
    list === undefined
      ? renderText(report, args.zahl('--top', 20), cadence, farbig)
      : renderList(report, list, cadence, tag, limit, farbig),
  );
  return 0;
}

process.exitCode = main();
