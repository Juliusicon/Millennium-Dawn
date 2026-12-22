import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { re, strip, vergleiche } from '../../pruefer/py.ts';
import { ohneKommentare } from '../../pruefer/quellen.ts';
import { block, liesRoh, WURZEL, zeileVon } from './skript.ts';
import { extractScriptedCalls, IDENT, rel } from './tick-index.ts';

const DEFAULT_PATHS = [
  'common/on_actions',
  'common/scripted_effects',
  'common/decisions',
  'common/scripted_guis',
  'common/national_focus',
  'events',
];
/** Spot-check severities, most severe first. */
export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type Severity = (typeof SEVERITIES)[number];
/** Rank of a severity; lower is more severe. */
export const rank = (s: Severity): number => SEVERITIES.indexOf(s);
const REFERENCES = ['.claude/docs/performance-patterns.md'];
const LOOP_OPS = ['every_country', 'every_state', 'random_country', 'while_loop_effect'];
const OPS = [...LOOP_OPS, 'force_update_dynamic_modifier', 'divide_variable', 'divide_temp_variable'];
const ASSUMPTIONS = [
  'Native profile supplies measured timings; static ops are a source-level proxy.',
  'on_startup and on_country_created are one-shot, not recurring tick hooks.',
  'Focus completion loops are one-shot and capped at Medium severity.',
  'can_staff_* trigger reads are O(1) and are not performance findings.',
  'Fixed-tag scope opens are not treated as unbounded country loops.',
  'Array equivalence and allow_branch replacement quality require manual review.',
];

interface Context {
  kind: string;
  name: string | null;
  cadence: string | null;
  scope: string | null;
  reachability: string;
}

/** One static performance finding. */
export interface Finding {
  rule: string;
  id: string;
  severity: Severity;
  confidence: string;
  file: string;
  line: number;
  context: Context;
  execution_context: Context;
  operation: string;
  evidence: string;
  suggestion: string;
  references: string[];
}

/** A note about the scan itself: a parse problem, a refused path, or a suppressed candidate. */
export interface Diagnostic {
  file: string;
  line: number;
  message: string;
  fatal?: true;
  suppressed?: true;
}

/** The `--spot-check` report as tick_audit writes it. */
export interface SpotReport {
  schema_version: 1;
  tool: 'tick_audit';
  mode: 'spot-check';
  filters: { paths: string[]; scope: string | null; severity: 'low' };
  assumptions: string[];
  summary: Record<string, number>;
  findings: Finding[];
  diagnostics: Diagnostic[];
}

const context = (kind = 'unknown', name: string | null = null, reachability = 'unknown'): Context => ({
  kind,
  name,
  cadence: null,
  scope: null,
  reachability,
});

function finding(
  rule: string,
  operation: string,
  severity: Severity,
  confidence: string,
  file: string,
  line: number,
  ctx: Context,
  evidence: string,
  suggestion: string,
): Finding {
  return {
    rule,
    id: rule,
    severity,
    confidence,
    file,
    line,
    context: ctx,
    execution_context: ctx,
    operation,
    evidence,
    suggestion,
    references: [...REFERENCES],
  };
}

const istLink = (pfad: string): boolean => {
  try {
    return lstatSync(pfad).isSymbolicLink();
  } catch {
    return false;
  }
};

const echterPfad = (pfad: string): string => {
  try {
    return realpathSync.native(pfad);
  } catch {
    return resolve(pfad);
  }
};

function walk(ordner: string, gefunden: string[]): void {
  const eintraege = readdirSync(ordner, { withFileTypes: true });
  for (const e of eintraege) {
    const pfad = join(ordner, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (!['resources', '.git', '.claude'].includes(e.name)) walk(pfad, gefunden);
    } else if (e.name.endsWith('.txt')) gefunden.push(pfad);
  }
}

function spotPaths(requested: readonly string[]): [string[], Diagnostic[]] {
  const explicit = requested.length > 0;
  const result: string[] = [];
  const errors: Diagnostic[] = [];
  for (const value of explicit ? requested : DEFAULT_PATHS) {
    const raw = isAbsolute(value) ? value : join(WURZEL, value);
    const candidate = echterPfad(raw);
    const innen = relative(WURZEL, candidate);
    const inside = !innen.startsWith('..') && !isAbsolute(innen);
    const relPfad = (innen || '.').replaceAll('\\', '/');
    if (
      !inside ||
      relPfad === '.' ||
      relPfad === 'resources' ||
      relPfad.startsWith('resources/') ||
      relPfad === '.claude/worktrees' ||
      relPfad.startsWith('.claude/worktrees/') ||
      istLink(raw)
    ) {
      errors.push({
        file: relPfad,
        line: 1,
        message: 'path is outside the supported repository scan scope',
        fatal: true,
      });
      continue;
    }
    const s = statSync(candidate, { throwIfNoEntry: false });
    const art = s?.isDirectory() ? 'ordner' : s?.isFile() ? 'datei' : null;
    if (art === 'ordner') walk(candidate, result);
    else if (art === 'datei' && candidate.endsWith('.txt')) result.push(candidate);
    else if (explicit) errors.push({ file: relPfad, line: 1, message: 'missing or unsupported path', fatal: true });
  }
  return [[...new Set(result)].sort(vergleiche), errors];
}

const pyEscape = (s: string): string => s.replace(/[()[\]{}?*+\-|^$\\.&~# \t\n\r\v\f]/g, c => `\\${c}`);

/** Comments and quoted text blanked, offsets unchanged. */
function mask(source: string): string {
  const masked = source.split('');
  let inQuote = false;
  let inComment = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\n') {
      inComment = false;
      continue;
    }
    if (inComment) {
      masked[i] = ' ';
      continue;
    }
    if (c === '#' && !inQuote) {
      inComment = true;
      masked[i] = ' ';
      continue;
    }
    if (c === '"' && (i === 0 || source[i - 1] !== '\\')) {
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) masked[i] = ' ';
  }
  return masked.join('');
}

type Benannt = [name: string, body: string, start: number, bodyStart: number];

const NAMED_RE = re(String.raw`(?<![A-Za-z0-9_.@])(${IDENT})\s*=\s*\{`, { multiline: true });

class Scan {
  readonly findings: Finding[] = [];
  readonly diagnostics: Diagnostic[] = [];

  named(source: string, base = 0, file = '?', fullSource = source, melden = true): Benannt[] {
    const clean = mask(source);
    const blocks: Benannt[] = [];
    let cursor = 0;
    for (;;) {
      const m = NAMED_RE.search(clean, cursor);
      if (m === null) break;
      const [, end] = block(clean, m.end() - 1);
      if (end === -1) {
        if (melden)
          this.diagnostics.push({
            file,
            line: zeileVon(fullSource, base + m.start()),
            message: 'malformed unclosed block',
          });
        break;
      }
      const open = clean.indexOf('{', m.start());
      blocks.push([m.g(1), source.slice(open + 1, end - 1), base + m.start(), base + open + 1]);
      cursor = end;
    }
    return blocks;
  }

  scanBody(fullSource: string, body: string, file: string, bodyAbs: number, ctx: Context): void {
    const clean = mask(body);
    const loops: [string, number, Context][] = [];
    for (const op of OPS) {
      for (const m of re(String.raw`\b${pyEscape(op)}\s*=`).finditer(clean)) {
        const line = zeileVon(fullSource, bodyAbs + m.start());
        if (LOOP_OPS.includes(op)) {
          let severity: Severity;
          if (ctx.reachability === 'recurring')
            severity =
              op === 'while_loop_effect'
                ? 'medium'
                : ctx.scope === 'GLOBAL' && ctx.cadence === 'daily'
                  ? 'critical'
                  : 'high';
          else if (ctx.kind === 'focus_completion') severity = 'medium';
          else if (ctx.kind === 'decision_visible' || ctx.kind === 'decision_available') severity = 'high';
          else if (ctx.kind === 'decision_ai_will_do') severity = 'medium';
          else if (ctx.reachability === 'one-shot' && (ctx.kind === 'on_action' || ctx.kind === 'scripted_effect')) {
            this.diagnostics.push({ file, line, message: 'suppressed loop in one-shot on_action', suppressed: true });
            continue;
          } else severity = 'medium';
          this.findings.push(
            finding(
              'unbounded-scope-loop',
              op,
              severity,
              'high',
              file,
              line,
              { ...ctx },
              `${op} in ${ctx.name ?? 'unknown'}`,
              'Use a maintained engine array or move the work off the hot path.',
            ),
          );
          const [loopBody, loopEnd] = block(body, m.end() - 1);
          if (loopEnd !== -1) {
            const loopOpen = clean.indexOf('{', m.start());
            loops.push([loopBody, bodyAbs + loopOpen + 1, ctx]);
          }
        } else if (op === 'force_update_dynamic_modifier') {
          const severity: Severity =
            ctx.reachability === 'recurring'
              ? 'high'
              : ctx.kind.startsWith('decision_') || ctx.kind === 'scripted_gui'
                ? 'medium'
                : 'low';
          this.findings.push(
            finding(
              'force-update-dynamic-modifier',
              op,
              severity,
              'high',
              file,
              line,
              { ...ctx },
              'dynamic modifier is forcibly refreshed',
              'Refresh when backing data changes instead of polling.',
            ),
          );
        } else this.division(clean, m.start(), m.end(), op, file, line, ctx);
      }
    }
    for (const [loopBody, loopAbs, loopCtx] of loops)
      for (const [name, secondStart] of this.repeatedForeignScopes(loopBody))
        this.findings.push(
          finding(
            'repeated-invariant-scope',
            name,
            loopCtx.reachability === 'recurring' ? 'high' : 'medium',
            'medium',
            file,
            zeileVon(fullSource, loopAbs + secondStart),
            { ...loopCtx },
            `identical ${name} scope read repeats inside one loop`,
            'Hoist the invariant lookup before the loop.',
          ),
        );
    for (const m of CAN_STAFF_RE.finditer(clean)) {
      const [trigger, end] = block(clean, m.end() - 1);
      if (end !== -1 && CHECK_VARIABLE_RE.test(trigger) && !SCOPE_LOOP_RE.test(trigger))
        this.diagnostics.push({
          file,
          line: zeileVon(fullSource, bodyAbs + m.start()),
          message: 'suppressed O(1) can_staff trigger',
          suppressed: true,
        });
    }
  }

  division(clean: string, start: number, end: number, op: string, file: string, line: number, ctx: Context): void {
    const [divisionBody, divisionEnd] = block(clean, end - 1);
    if (divisionEnd === -1) {
      this.diagnostics.push({ file, line, message: 'malformed division block' });
      return;
    }
    const assignment = ASSIGNMENT_RE.search(divisionBody);
    if (assignment === null) return;
    const denominator = assignment.g(2);
    if (/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(denominator)) return;
    const clamp = re(String.raw`\bclamp_(?:temp_)?variable\s*=\s*\{[^}]*\bvar\s*=\s*${pyEscape(denominator)}\b`).search(
      clean.slice(0, start),
    );
    if (clamp !== null) return;
    this.findings.push(
      finding(
        'unclamped-division',
        op,
        ctx.reachability === 'recurring' ? 'high' : 'medium',
        'medium',
        file,
        line,
        { ...ctx },
        'variable denominator has no preceding clamp in the same context',
        'Clamp the denominator to a safe minimum before division.',
      ),
    );
  }

  repeatedForeignScopes(loopBody: string): [string, number][] {
    const repeated = new Map<string, [string, number[]]>();
    for (const [name, child, start] of this.named(loopBody, 0, '?', loopBody, false)) {
      if (!/^[A-Z0-9]{2,4}$/.test(name) || ['ROOT', 'PREV', 'FROM', 'THIS'].includes(name)) continue;
      const normalized = strip(WHITESPACE_RE.sub(' ', ohneKommentare(child)));
      const key = `${name}\0${normalized}`;
      const eintrag = repeated.get(key) ?? [name, []];
      eintrag[1].push(start);
      repeated.set(key, eintrag);
    }
    return [...repeated.values()].flatMap(([name, starts]) => {
      const second = starts[1];
      return second === undefined ? [] : [[name, second]];
    });
  }
}

const CAN_STAFF_RE = re(String.raw`\bcan_staff_[A-Za-z0-9_]+\s*=\s*\{`);
const CHECK_VARIABLE_RE = re(String.raw`\bcheck_variable\s*=`);
const SCOPE_LOOP_RE = re(String.raw`\b(?:every_|random_|any_)`);
const ASSIGNMENT_RE = re(String.raw`^\s*([A-Za-z_][A-Za-z0-9_.@^]*)\s*=\s*([^\s}]+)`);
const WHITESPACE_RE = re(String.raw`\s+`);
const ID_LINE_RE = re(String.raw`^\s*id\s*=\s*(${IDENT})`, { multiline: true });
const DIRTY_DATE_RE = re(String.raw`\bdirty\s*=\s*(global\.(?:date|num_days)\b)`);
const CONTEXT_TYPE_RE = re(String.raw`^\s*context_type\s*=\s*(${IDENT})`, { multiline: true });
const STATEFUL_RE = re(String.raw`\b(?:effects|triggers|properties|dynamic_lists)\s*=\s*\{`);
const DIRTY_RE = re(String.raw`^\s*dirty\s*=`, { multiline: true });
const HOOK_NAME_RE = /^on_(daily|weekly|monthly)(?:_([A-Z0-9]{2,4}))?$/;

function contextAt(name: string, parent: Context): Context {
  const ctx = { ...parent };
  if (!name.startsWith('on_')) return ctx;
  const m = HOOK_NAME_RE.exec(name);
  if (m !== null) {
    ctx.kind = 'on_action';
    ctx.name = name;
    ctx.cadence = m[1] ?? null;
    ctx.scope = m[2] ?? 'GLOBAL';
    ctx.reachability = 'recurring';
  } else if (name === 'on_startup' || name === 'on_country_created') {
    ctx.kind = 'on_action';
    ctx.name = name;
    ctx.reachability = 'one-shot';
  }
  return ctx;
}

const kontextSchluessel = (c: Context): string => JSON.stringify([c.cadence, c.kind, c.name, c.reachability, c.scope]);

/** Deterministic static performance findings for the given paths (default: the hot-path folders). */
export function scanSpotChecks(paths: readonly string[], scope: string | null): SpotReport {
  const [files, pfadFehler] = spotPaths(paths);
  const scan = new Scan();
  scan.diagnostics.push(...pfadFehler);
  const texts = new Map<string, string>();
  for (const filename of files) {
    try {
      texts.set(filename, liesRoh(filename));
    } catch (e) {
      scan.diagnostics.push({
        file: rel(filename),
        line: 1,
        message: `unreadable file: ${e instanceof Error ? e.message : String(e)}`,
        fatal: true,
      });
    }
  }

  const effects = new Map<string, [string, string, number]>();
  const hookRecords: [string, Context][] = [];
  const unter = (source: string, relPfad: string, blocks: Benannt[], huelle: string): Benannt[] =>
    blocks.flatMap(b => (b[0] === huelle ? scan.named(b[1], b[3], relPfad, source) : [b]));

  for (const [filename, source] of [...texts].sort((a, b) => vergleiche(a[0], b[0]))) {
    const relPfad = rel(filename);
    const blocks = scan.named(source, 0, relPfad, source);
    if (relPfad.startsWith('common/scripted_effects/')) {
      for (const [name, body, , bodyAbs] of blocks)
        if (!effects.has(name)) effects.set(name, [filename, body, bodyAbs]);
    } else if (relPfad.startsWith('common/on_actions/')) {
      for (const [name, body, , bodyAbs] of unter(source, relPfad, blocks, 'on_actions')) {
        const ctx = contextAt(name, context());
        if (ctx.reachability !== 'recurring' && ctx.reachability !== 'one-shot') continue;
        hookRecords.push([body, ctx]);
        scan.scanBody(source, body, relPfad, bodyAbs, ctx);
      }
    } else if (relPfad.startsWith('common/national_focus/')) {
      for (const [blockName, focusBody, , focusAbs] of unter(source, relPfad, blocks, 'focus_tree')) {
        const focusName = ID_LINE_RE.search(focusBody)?.g(1) ?? blockName;
        for (const [child, body, , childAbs] of scan.named(focusBody, focusAbs, relPfad, source))
          if (child === 'completion_reward')
            scan.scanBody(source, body, relPfad, childAbs, context('focus_completion', focusName, 'one-shot'));
      }
    } else if (relPfad.startsWith('common/decisions/')) {
      for (const [, categoryBody, , categoryAbs] of unter(source, relPfad, blocks, 'decisions'))
        for (const [decision, decisionBody, , decisionAbs] of scan.named(categoryBody, categoryAbs, relPfad, source))
          for (const [key, body, , keyAbs] of scan.named(decisionBody, decisionAbs, relPfad, source)) {
            if (key !== 'visible' && key !== 'available' && key !== 'ai_will_do') continue;
            const ctx = context(`decision_${key}`, decision, key === 'ai_will_do' ? 'ai' : 'ui');
            scan.scanBody(source, body, relPfad, keyAbs, ctx);
          }
    } else if (relPfad.startsWith('common/scripted_guis/')) {
      for (const [gui, body, guiStart, bodyAbs] of unter(source, relPfad, blocks, 'scripted_gui')) {
        const ctx = context('scripted_gui', gui, 'redraw');
        const cleanBody = mask(body);
        const dirty = DIRTY_DATE_RE.search(cleanBody);
        if (dirty !== null)
          scan.findings.push(
            finding(
              'gui-date-dirty',
              'dirty',
              'critical',
              'high',
              relPfad,
              zeileVon(source, bodyAbs + dirty.start()),
              ctx,
              `dirty is bound to ${dirty.g(1)}`,
              'Use a mutation counter that changes only when backing data changes.',
            ),
          );
        else if (
          CONTEXT_TYPE_RE.search(cleanBody)?.g(1) === 'decision_category' &&
          STATEFUL_RE.test(cleanBody) &&
          !DIRTY_RE.test(cleanBody)
        )
          scan.findings.push(
            finding(
              'gui-missing-dirty',
              'dirty',
              'high',
              'medium',
              relPfad,
              zeileVon(source, guiStart),
              ctx,
              'stateful decision-category GUI has no dirty binding',
              'Bind dirty to a mutation counter for the GUI backing data.',
            ),
          );
        scan.scanBody(source, body, relPfad, bodyAbs, ctx);
      }
    } else if (relPfad.startsWith('events/')) {
      for (const [eventType, eventBody, , eventAbs] of blocks) {
        const eventName = ID_LINE_RE.search(eventBody)?.g(1) ?? eventType;
        for (const [child, body, , childAbs] of scan.named(eventBody, eventAbs, relPfad, source))
          if (child === 'immediate' || child === 'option')
            scan.scanBody(source, body, relPfad, childAbs, context(`event_${child}`, eventName, 'event-driven'));
      }
    }
  }

  const queue: [string, Context][] = hookRecords.flatMap(([body, ctx]) =>
    [...extractScriptedCalls(body, effects)].map((callee): [string, Context] => [callee, ctx]),
  );
  const seenContexts = new Set<string>();
  for (let i = 0; i < queue.length; i++) {
    const [name, ctx] = queue[i] ?? ['', context()];
    const key = JSON.stringify([name, ctx.cadence, ctx.scope, ctx.reachability]);
    const effect = effects.get(name);
    if (seenContexts.has(key) || effect === undefined) continue;
    seenContexts.add(key);
    const [filename, body, bodyAbs] = effect;
    scan.scanBody(texts.get(filename) ?? '', body, rel(filename), bodyAbs, { ...ctx, kind: 'scripted_effect', name });
    for (const callee of extractScriptedCalls(body, effects)) queue.push([callee, ctx]);
  }

  const unique = new Map<string, Finding>();
  for (const f of scan.findings)
    if (scope === null || f.context.cadence === scope)
      unique.set(JSON.stringify([f.file, f.line, f.rule, f.operation, kontextSchluessel(f.context)]), f);
  const findings = [...unique.values()].sort(
    (a, b) =>
      rank(a.severity) - rank(b.severity) ||
      vergleiche(a.file, b.file) ||
      a.line - b.line ||
      vergleiche(a.rule, b.rule) ||
      vergleiche(a.operation, b.operation),
  );

  const uniqueDiagnostics = new Map<string, Diagnostic>();
  for (const d of scan.diagnostics)
    uniqueDiagnostics.set(JSON.stringify([d.file, d.line, d.message, d.suppressed === true]), d);
  const diagnostics = [...uniqueDiagnostics.values()].sort(
    (a, b) => vergleiche(a.file, b.file) || a.line - b.line || vergleiche(a.message, b.message),
  );

  const summary: Record<string, number> = {};
  for (const s of SEVERITIES) summary[s] = findings.filter(f => f.severity === s).length;
  summary['suppressed'] = diagnostics.filter(d => d.suppressed === true).length;
  summary['parse_errors'] = diagnostics.filter(d => d.message.includes('malformed')).length;
  return {
    schema_version: 1,
    tool: 'tick_audit',
    mode: 'spot-check',
    filters: {
      paths: (paths.length > 0 ? paths : DEFAULT_PATHS).map(p => p.replaceAll('\\', '/')),
      scope,
      severity: 'low',
    },
    assumptions: [...ASSUMPTIONS],
    summary,
    findings,
    diagnostics,
  };
}

/** The text form of a spot-check report, at most `limit` findings. */
export function renderSpotChecks(report: SpotReport, limit: number): string {
  const out = [
    '== STATIC PERFORMANCE SPOT CHECKS ==',
    'Reachability is proven only through known recurring hooks. Ops are not milliseconds; use native profile for bounded measured spot tests.',
    '',
  ];
  for (const f of report.findings.slice(0, limit)) {
    const c = f.context;
    const label = [c.kind, c.name, c.cadence, c.scope].filter(b => b !== null && b !== '').join(', ');
    out.push(
      `${f.severity.toUpperCase()} ${f.file}:${f.line.toString()}`,
      `  ${f.rule}: ${f.operation} (${c.reachability})`,
      `  context: ${label}`,
      `  impact: ${f.evidence}`,
      `  fix: ${f.suggestion}`,
      '',
    );
  }
  out.push(`Summary: ${SEVERITIES.map(s => `${s}=${(report.summary[s] ?? 0).toString()}`).join(', ')}`);
  return out.join('\n');
}
