import { resolve } from 'node:path';
import { vergleiche } from '../../pruefer/py.ts';
import { SEITE } from './flamegraph-seite.ts';
import { dumps, schreibeAtomar, zeileVon } from './skript.ts';
import {
  CADENCES,
  type Cadence,
  countStatements,
  type EventInfo,
  extractDirectEventFires,
  extractRandomEvents,
  extractScriptedCalls,
  iterHookBlocks,
  rel,
} from './tick-index.ts';

/** One node of the recurring-tick call tree, sized by `ops` (script statements). */
export interface Knoten {
  name: string;
  scope?: string;
  kind: 'root' | 'cadence' | 'hook' | 'effect' | 'event' | 'random_event';
  file?: string | null;
  ops: number;
  children: Knoten[];
  recursive?: true;
  truncated?: true;
  total: number;
}

const MAX_DEPTH = 22;
const MAX_NODES = 9000;

const nachTotal = (kinder: Knoten[]): Knoten[] => kinder.sort((a, b) => b.total - a.total);

function eventLeaf(eid: string, info: EventInfo, random: boolean): Knoten {
  return {
    name: eid,
    kind: random ? 'random_event' : 'event',
    file: `${info.file}:${info.line.toString()}`,
    ops: 1,
    total: 1,
    children: [],
  };
}

function eventLeaves(body: string, events: ReadonlyMap<string, EventInfo>): Knoten[] {
  const leaves: Knoten[] = [];
  const seen = new Set<string>();
  const add = (eid: string, random: boolean): void => {
    const info = events.get(eid);
    if (info === undefined || seen.has(eid)) return;
    seen.add(eid);
    leaves.push(eventLeaf(eid, info, random));
  };
  for (const [eid] of extractDirectEventFires(body)) add(eid, false);
  for (const eid of extractRandomEvents(body)) add(eid, true);
  return leaves;
}

interface Umfeld {
  effects: ReadonlyMap<string, string>;
  events: ReadonlyMap<string, EventInfo>;
  loc: ReadonlyMap<string, string>;
  counter: number;
}

function effectSubtree(name: string, u: Umfeld, path: ReadonlySet<string>, depth: number): Knoten {
  const body = u.effects.get(name) ?? '';
  const ops = countStatements(body);
  const children: Knoten[] = [];
  u.counter++;
  const recursive = path.has(name);
  let truncated = false;
  if (!recursive && depth < MAX_DEPTH && u.counter < MAX_NODES) {
    const newPath = new Set([...path, name]);
    for (const callee of [...extractScriptedCalls(body, u.effects)].sort(vergleiche))
      children.push(effectSubtree(callee, u, newPath, depth + 1));
    children.push(...eventLeaves(body, u.events));
  } else if (!recursive && ops > 0) truncated = true;
  const total = ops + children.reduce((n, c) => n + c.total, 0);
  return {
    name,
    kind: 'effect',
    file: u.loc.get(name) ?? null,
    ops,
    children: nachTotal(children),
    ...(recursive ? { recursive: true } : {}),
    ...(truncated ? { truncated: true } : {}),
    total,
  };
}

/** Root → cadence → hook → scripted_effect/event: the static reconstruction of what each recurring tick runs. */
export function buildCallTree(
  effects: ReadonlyMap<string, string>,
  events: ReadonlyMap<string, EventInfo>,
  loc: ReadonlyMap<string, string>,
): Knoten {
  const cad = new Map<Cadence, Knoten[]>(CADENCES.map(c => [c, []]));
  for (const h of iterHookBlocks()) {
    const u: Umfeld = { effects, events, loc, counter: 0 };
    const children = [...extractScriptedCalls(h.body, effects)]
      .sort(vergleiche)
      .map(callee => effectSubtree(callee, u, new Set(), 1));
    children.push(...eventLeaves(h.body, events));
    const ops = countStatements(h.body);
    nachTotal(children);
    cad.get(h.cadence)?.push({
      name: `on_${h.cadence}${h.tag === null ? '' : `_${h.tag}`}`,
      scope: h.tag ?? 'GLOBAL',
      kind: 'hook',
      file: `${rel(h.path)}:${zeileVon(h.clean, h.start).toString()}`,
      ops,
      children,
      total: ops + children.reduce((n, c) => n + c.total, 0),
    });
  }
  const kinder: Knoten[] = CADENCES.map(c => {
    const hooks = nachTotal(cad.get(c) ?? []);
    return {
      name: c.toUpperCase(),
      kind: 'cadence',
      ops: 0,
      children: hooks,
      total: hooks.reduce((n, h) => n + h.total, 0),
    };
  });
  return {
    name: 'Millennium Dawn - recurring ticks',
    kind: 'root',
    children: kinder,
    total: kinder.reduce((n, c) => n + c.total, 0),
    ops: 0,
  };
}

/** Writes the self-contained interactive HTML flamegraph of `root`. */
export function writeFlamegraph(root: Knoten, outPath: string, repoRoot: string): void {
  const html = SEITE.replaceAll('/*DATA*/null', () => dumps(root))
    .replaceAll('__REPO__', () => resolve(repoRoot).replaceAll('\\', '/'))
    .replaceAll('__TOTAL__', () => root.total.toString());
  schreibeAtomar(outPath, html);
}
