import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_AUDIT_LOG_PATH,
  DEFAULT_STATE_PATH,
  loadState,
  type AuditEvent,
  type MutantItem,
  type ShiftState,
  type SpendSnapshot,
} from '../state/checkpoint.js';

export const DEFAULT_HTML_REPORT_PATH = 'runs/morning-report.html';
export const DEFAULT_MD_REPORT_PATH = 'runs/morning-report.md';

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const PAD_WIDTH = 2;

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const TIMELINE_EVENTS: ReadonlySet<string> = new Set([
  'shift_started',
  'scout_completed',
  'mutant_killed',
  'mutant_retry',
  'mutant_skipped',
  'crash_recovered',
  'provider_key_rotated',
  'budget_stopped',
  'time_cutoff',
  'circuit_breaker_tripped',
  'shift_completed',
]);

export type KilledBranchGroup = {
  branch: string;
  mutants: Array<{
    id: string;
    file: string;
    line: number;
    mutatorName: string;
    originalCode: string;
    mutatedCode: string;
    attempts: number;
    commitHash?: string;
  }>;
};

export type RefusedMutantEntry = {
  id: string;
  file: string;
  line: number;
  mutatorName: string;
  attempts: number;
  status: MutantItem['status'];
  reason: string;
};

export type TimelineEntry = {
  ts: string;
  agent: AuditEvent['agent'];
  event: string;
  mutantId?: string;
  reason?: string;
};

export type MorningReportData = {
  shiftId: string;
  targetRepoDir: string;
  startedAt: string;
  endedAt: string;
  durationFormatted: string;
  initialMutationScore: number;
  currentMutationScore: number;
  scoreDelta: number;
  mutantsKilled: number;
  mutantsSkipped: number;
  mutantsRemaining: number;
  spend: SpendSnapshot;
  branchGroups: KilledBranchGroup[];
  refusedMutants: RefusedMutantEntry[];
  timeline: TimelineEntry[];
};

export type GenerateMorningReportOptions = {
  statePath?: string;
  auditLogPath?: string;
  htmlPath?: string;
  mdPath?: string;
  state?: ShiftState;
  auditEvents?: readonly AuditEvent[];
  now?: Date;
};

export type GenerateMorningReportResult = {
  data: MorningReportData;
  htmlPath: string;
  mdPath: string;
  html: string;
  markdown: string;
};

function pad2(value: number): string {
  return String(value).padStart(PAD_WIDTH, '0');
}

/**
 * Formats the elapsed shift runtime: `6h 04m`, `12m 30s`, or `42s`. Negative or unparseable
 * timestamps clamp to `0s` so a clock skew never produces a negative runtime.
 */
export function formatDuration(startedAt: string, endedAt: string): string {
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return '0s';
  }
  const totalSeconds = Math.floor(Math.max(0, end - start) / 1000);
  const hours = Math.floor(totalSeconds / SECONDS_PER_HOUR);
  const minutes = Math.floor((totalSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  if (hours > 0) {
    return `${String(hours)}h ${pad2(minutes)}m`;
  }
  if (minutes > 0) {
    return `${String(minutes)}m ${pad2(seconds)}s`;
  }
  return `${String(seconds)}s`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toAuditEvent(raw: unknown): AuditEvent | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const ts = raw['ts'];
  const agent = raw['agent'];
  const event = raw['event'];
  if (typeof ts !== 'string' || typeof agent !== 'string' || typeof event !== 'string') {
    return undefined;
  }
  const parsed: AuditEvent = { ts, agent: agent as AuditEvent['agent'], event };
  const mutantId = raw['mutantId'];
  if (typeof mutantId === 'string') {
    parsed.mutantId = mutantId;
  }
  const reason = raw['reason'];
  if (typeof reason === 'string') {
    parsed.reason = reason;
  }
  if (isRecord(raw['details'])) {
    parsed.details = raw['details'];
  }
  return parsed;
}

/**
 * Reads the night-shift JSONL audit log. A missing file is an empty history, but a malformed
 * line is a real corruption the report must not paper over.
 */
export function loadAuditEvents(auditLogPath: string): AuditEvent[] {
  if (!fs.existsSync(auditLogPath)) {
    return [];
  }
  const lines = fs.readFileSync(auditLogPath, 'utf8').split(/\r?\n/);
  const events: AuditEvent[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? '').trim();
    if (line.length === 0) {
      continue;
    }
    const lineNumber = index + 1;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid audit log line ${String(lineNumber)} in "${auditLogPath}": ${reason}`, {
        cause: error,
      });
    }
    const event = toAuditEvent(parsed);
    if (event === undefined) {
      throw new Error(
        `Invalid audit log line ${String(lineNumber)} in "${auditLogPath}": expected ts, agent, and event strings.`,
      );
    }
    events.push(event);
  }
  return events;
}

/** Escapes text so source snippets, comparisons and quotes stay inert inside the dashboard HTML. */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

function latestAuditTimestamp(events: readonly AuditEvent[]): string | undefined {
  let best: string | undefined;
  let bestValue = Number.NEGATIVE_INFINITY;
  for (const event of events) {
    const value = Date.parse(event.ts);
    const comparable = Number.isNaN(value) ? bestValue : value;
    if (best === undefined || comparable > bestValue) {
      best = event.ts;
      bestValue = comparable;
    }
  }
  return best;
}

function resolveEndedAt(
  state: ShiftState,
  events: readonly AuditEvent[],
  endedAt?: string,
): string {
  return endedAt ?? latestAuditTimestamp(events) ?? state.updatedAt;
}

function collectCommitHashes(events: readonly AuditEvent[]): Map<string, string> {
  const hashes = new Map<string, string>();
  for (const event of events) {
    if (event.event !== 'mutant_killed' || event.mutantId === undefined) {
      continue;
    }
    const commitHash = event.details?.['commitHash'];
    if (typeof commitHash === 'string' && commitHash.length > 0) {
      hashes.set(event.mutantId, commitHash);
    }
  }
  return hashes;
}

function toBranchGroupMutant(
  item: MutantItem,
  commitHashes: Map<string, string>,
): KilledBranchGroup['mutants'][number] {
  const grouped: KilledBranchGroup['mutants'][number] = {
    id: item.id,
    file: item.file,
    line: item.line,
    mutatorName: item.mutatorName,
    originalCode: item.originalCode,
    mutatedCode: item.mutatedCode,
    attempts: item.attempts,
  };
  const commitHash = commitHashes.get(item.id);
  if (commitHash !== undefined) {
    grouped.commitHash = commitHash;
  }
  return grouped;
}

function compareKilledMutants(
  a: KilledBranchGroup['mutants'][number],
  b: KilledBranchGroup['mutants'][number],
): number {
  if (a.file !== b.file) {
    return a.file.localeCompare(b.file);
  }
  if (a.line !== b.line) {
    return a.line - b.line;
  }
  return a.id.localeCompare(b.id);
}

function buildBranchGroups(
  queue: readonly MutantItem[],
  commitHashes: Map<string, string>,
): KilledBranchGroup[] {
  const byBranch = new Map<string, KilledBranchGroup['mutants']>();
  for (const item of queue) {
    if (item.status !== 'completed') {
      continue;
    }
    const existing = byBranch.get(item.branch);
    const grouped = toBranchGroupMutant(item, commitHashes);
    if (existing === undefined) {
      byBranch.set(item.branch, [grouped]);
    } else {
      existing.push(grouped);
    }
  }
  return [...byBranch.entries()]
    .map(([branch, mutants]) => ({ branch, mutants: [...mutants].sort(compareKilledMutants) }))
    .sort((a, b) => a.branch.localeCompare(b.branch));
}

function toSkippedEntry(item: MutantItem): RefusedMutantEntry {
  return {
    id: item.id,
    file: item.file,
    line: item.line,
    mutatorName: item.mutatorName,
    attempts: item.attempts,
    status: item.status,
    reason: item.skipReason ?? 'Skipped after failing verification',
  };
}

function toUnfinishedEntry(item: MutantItem): RefusedMutantEntry {
  return {
    id: item.id,
    file: item.file,
    line: item.line,
    mutatorName: item.mutatorName,
    attempts: item.attempts,
    status: item.status,
    reason: 'Stopped before completion (budget or shift time cutoff)',
  };
}

function compareRefusedEntries(a: RefusedMutantEntry, b: RefusedMutantEntry): number {
  if (a.file !== b.file) {
    return a.file.localeCompare(b.file);
  }
  return a.line - b.line;
}

function isUnfinished(status: MutantItem['status']): boolean {
  return status === 'pending' || status === 'in_progress' || status === 'verifying';
}

function buildRefusedMutants(queue: readonly MutantItem[]): RefusedMutantEntry[] {
  const skipped = queue.filter((item) => item.status === 'skipped').map(toSkippedEntry);
  const unfinished = queue.filter((item) => isUnfinished(item.status)).map(toUnfinishedEntry);
  return [...skipped.sort(compareRefusedEntries), ...unfinished.sort(compareRefusedEntries)];
}

function toTimelineEntry(event: AuditEvent): TimelineEntry {
  const entry: TimelineEntry = { ts: event.ts, agent: event.agent, event: event.event };
  if (event.mutantId !== undefined) {
    entry.mutantId = event.mutantId;
  }
  if (event.reason !== undefined) {
    entry.reason = event.reason;
  }
  return entry;
}

function buildTimeline(events: readonly AuditEvent[]): TimelineEntry[] {
  return events
    .filter((event) => TIMELINE_EVENTS.has(event.event))
    .map(toTimelineEntry)
    .sort((a, b) => a.ts.localeCompare(b.ts));
}

function countStatus(queue: readonly MutantItem[], status: MutantItem['status']): number {
  return queue.filter((item) => item.status === status).length;
}

export function buildMorningReportData(
  state: ShiftState,
  auditEvents: readonly AuditEvent[],
  endedAt?: string,
): MorningReportData {
  const resolvedEndedAt = resolveEndedAt(state, auditEvents, endedAt);
  const initialMutationScore = state.metrics.initialMutationScore;
  const currentMutationScore = state.metrics.currentMutationScore;
  return {
    shiftId: state.shiftId,
    targetRepoDir: state.targetRepoDir,
    startedAt: state.startedAt,
    endedAt: resolvedEndedAt,
    durationFormatted: formatDuration(state.startedAt, resolvedEndedAt),
    initialMutationScore,
    currentMutationScore,
    scoreDelta: Number((currentMutationScore - initialMutationScore).toFixed(2)),
    mutantsKilled: countStatus(state.queue, 'completed'),
    mutantsSkipped: countStatus(state.queue, 'skipped'),
    mutantsRemaining: state.queue.filter((item) => isUnfinished(item.status)).length,
    spend: { ...state.spend },
    branchGroups: buildBranchGroups(state.queue, collectCommitHashes(auditEvents)),
    refusedMutants: buildRefusedMutants(state.queue),
    timeline: buildTimeline(auditEvents),
  };
}

function formatBudget(spend: SpendSnapshot): string {
  const parts = [
    `${String(spend.totalTokens)} tokens`,
    `$${spend.usd.toFixed(4)}`,
  ];
  if (spend.maxRunTokens !== undefined) {
    parts.push(`budget ${String(spend.maxRunTokens)} tokens`);
  }
  if (spend.maxRunUsd !== undefined) {
    parts.push(`budget $${spend.maxRunUsd.toFixed(4)}`);
  }
  return parts.join(' · ');
}

function formatDelta(delta: number): string {
  const sign = delta >= 0 ? '+' : '';
  return `${sign}${String(delta)} pts`;
}

function markdownSummarySection(data: MorningReportData): string[] {
  return [
    '## 1. Executive Summary',
    '',
    `- Shift: \`${data.shiftId}\``,
    `- Target repo: \`${data.targetRepoDir}\``,
    `- Runtime: ${data.durationFormatted} (${data.startedAt} -> ${data.endedAt})`,
    `- Mutation score: ${String(data.initialMutationScore)}% -> ${String(data.currentMutationScore)}% (${formatDelta(data.scoreDelta)})`,
    `- Mutants killed: ${String(data.mutantsKilled)} · skipped: ${String(data.mutantsSkipped)} · remaining: ${String(data.mutantsRemaining)}`,
    `- Spend: ${formatBudget(data.spend)}`,
    '',
  ];
}

function markdownBranchSection(data: MorningReportData): string[] {
  const lines = ['## 2. Ready-to-Review Branches & Killed Mutants', ''];
  if (data.branchGroups.length === 0) {
    lines.push('_No mutants were killed this shift._', '');
    return lines;
  }
  for (const group of data.branchGroups) {
    lines.push(`### \`${group.branch}\` (${String(group.mutants.length)} killed)`, '');
    lines.push(`Review with: \`git diff ${group.branch}\``, '');
    for (const mutant of group.mutants) {
      const commit = mutant.commitHash === undefined ? 'uncommitted' : mutant.commitHash;
      lines.push(
        `- \`${mutant.file}:${String(mutant.line)}\` ${mutant.mutatorName} — \`${mutant.originalCode}\` -> \`${mutant.mutatedCode}\` (attempts ${String(mutant.attempts)}, commit ${commit})`,
      );
    }
    lines.push('');
  }
  return lines;
}

function markdownRefusedSection(data: MorningReportData): string[] {
  const lines = ['## 3. What I Refused to Touch', ''];
  if (data.refusedMutants.length === 0) {
    lines.push('_Nothing was refused or left untouched._', '');
    return lines;
  }
  lines.push('| Mutant | Location | Mutator | Attempts | Status | Reason |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const entry of data.refusedMutants) {
    lines.push(
      `| \`${entry.id}\` | \`${entry.file}:${String(entry.line)}\` | ${entry.mutatorName} | ${String(entry.attempts)} | ${entry.status} | ${entry.reason} |`,
    );
  }
  lines.push('');
  return lines;
}

function markdownTimelineSection(data: MorningReportData): string[] {
  const lines = ['## 4. Crash & Recovery Timeline', ''];
  if (data.timeline.length === 0) {
    lines.push('_No lifecycle events were recorded._', '');
    return lines;
  }
  for (const entry of data.timeline) {
    const mutant = entry.mutantId === undefined ? '' : ` [${entry.mutantId}]`;
    const reason = entry.reason === undefined ? '' : ` — ${entry.reason}`;
    lines.push(`- \`${entry.ts}\` **${entry.event}**${mutant} (${entry.agent})${reason}`);
  }
  lines.push('');
  return lines;
}

export function renderMorningReportMarkdown(data: MorningReportData): string {
  return [
    `# Night Shift Morning Report — ${data.shiftId}`,
    '',
    ...markdownSummarySection(data),
    ...markdownBranchSection(data),
    ...markdownRefusedSection(data),
    ...markdownTimelineSection(data),
  ].join('\n');
}

const REPORT_STYLE = [
  ':root { color-scheme: dark; --bg: #0b1120; --surface: #131c31; --surface-2: #1b2640;',
  '  --border: #283552; --text: #e2e8f0; --muted: #94a3b8; --accent: #38bdf8;',
  '  --green: #34d399; --amber: #fbbf24; --red: #f87171; --violet: #c084fc; }',
  '* { box-sizing: border-box; }',
  'body { margin: 0; padding: 28px 20px 64px; background: radial-gradient(circle at top right, #172554 0%, var(--bg) 42%);',
  "  color: var(--text); font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; line-height: 1.5; }",
  '.wrap { max-width: 1180px; margin: 0 auto; }',
  '.header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px;',
  '  padding-bottom: 20px; border-bottom: 1px solid var(--border); margin-bottom: 24px; }',
  '.eyebrow { font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; color: var(--accent); font-weight: 600; margin-bottom: 6px; }',
  'h1 { margin: 0 0 8px; font-size: 26px; font-weight: 700; letter-spacing: -0.02em; color: #f8fafc; }',
  '.meta { margin: 0; font-size: 13px; color: var(--muted); }',
  '.controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }',
  '.search { background: var(--surface); border: 1px solid var(--border); color: var(--text); border-radius: 8px;',
  '  padding: 8px 12px; font-size: 13px; min-width: 220px; outline: none; }',
  '.search:focus { border-color: var(--accent); }',
  '.btn { background: var(--surface-2); border: 1px solid var(--border); color: var(--text); border-radius: 8px;',
  '  padding: 8px 12px; font-size: 12px; font-weight: 600; cursor: pointer; transition: border-color 0.15s, background 0.15s; }',
  '.btn:hover { border-color: var(--accent); background: #233152; }',
  'details.section { margin-bottom: 18px; border: 1px solid var(--border); border-radius: 14px; background: rgba(19, 28, 49, 0.92); overflow: hidden; }',
  'details.section > summary { list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 12px;',
  '  padding: 16px 20px; cursor: pointer; user-select: none; background: rgba(27, 38, 64, 0.65); transition: background 0.15s; }',
  'details.section > summary:hover { background: rgba(35, 49, 82, 0.85); }',
  'details.section > summary::-webkit-details-marker { display: none; }',
  '.sec-title { display: flex; align-items: center; gap: 10px; }',
  '.sec-title h2 { margin: 0; font-size: 16px; font-weight: 600; color: #f1f5f9; letter-spacing: -0.01em; }',
  '.chev { display: inline-block; width: 10px; height: 10px; border-right: 2px solid var(--accent); border-bottom: 2px solid var(--accent);',
  '  transform: rotate(-45deg); transition: transform 0.2s ease; flex-shrink: 0; margin-right: 4px; }',
  'details[open] > summary .chev { transform: rotate(45deg); }',
  '.section-body { padding: 18px 20px; border-top: 1px solid var(--border); }',
  '.banner { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }',
  '.metric { padding: 14px 16px; border-radius: 10px; background: var(--surface-2); border: 1px solid var(--border); }',
  '.metric span { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 4px; }',
  '.metric strong { font-size: 20px; font-weight: 700; color: #f8fafc; }',
  '.metric.accent strong { color: var(--green); }',
  '.progress-wrap { margin-top: 16px; padding: 12px 16px; border-radius: 10px; background: var(--surface-2); border: 1px solid var(--border); }',
  '.progress-head { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); margin-bottom: 8px; }',
  '.progress-track { position: relative; height: 10px; border-radius: 999px; background: #0f172a; overflow: hidden; }',
  '.progress-base { position: absolute; left: 0; top: 0; bottom: 0; background: #475569; }',
  '.progress-fill { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, #0ea5e9, #34d399); border-radius: 999px; }',
  '.window { margin: 14px 0 0; font-size: 12px; color: var(--muted); }',
  '.badge { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 11px;',
  '  font-weight: 600; background: rgba(56, 189, 248, 0.14); color: var(--accent); border: 1px solid rgba(56, 189, 248, 0.3); }',
  '.badge.green { background: rgba(52, 211, 153, 0.14); color: var(--green); border-color: rgba(52, 211, 153, 0.3); }',
  '.badge.amber { background: rgba(251, 191, 36, 0.14); color: var(--amber); border-color: rgba(251, 191, 36, 0.3); }',
  '.badge.slate { background: rgba(148, 163, 184, 0.14); color: #cbd5e1; border-color: rgba(148, 163, 184, 0.3); }',
  '.badge.violet { background: rgba(192, 132, 252, 0.14); color: var(--violet); border-color: rgba(192, 132, 252, 0.3); }',
  '.badge.red { background: rgba(248, 113, 113, 0.14); color: var(--red); border-color: rgba(248, 113, 113, 0.3); }',
  'details.branch { margin-bottom: 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); overflow: hidden; }',
  'details.branch:last-child { margin-bottom: 0; }',
  'details.branch > summary { list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 12px;',
  '  padding: 12px 16px; cursor: pointer; user-select: none; }',
  'details.branch > summary:hover { background: #233152; }',
  'details.branch > summary::-webkit-details-marker { display: none; }',
  '.branch-head { display: flex; align-items: center; gap: 10px; min-width: 0; }',
  '.branch h3 { margin: 0; font-size: 14px; font-weight: 600; color: #a7f3d0; font-family: ui-monospace, Consolas, monospace; word-break: break-all; }',
  '.branch-body { padding: 12px 16px 16px; border-top: 1px solid var(--border); background: #10182b; }',
  '.review-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }',
  '.review { margin: 0; font-size: 12px; color: var(--muted); }',
  '.copy-btn { background: transparent; border: 1px solid var(--border); color: var(--muted); border-radius: 6px;',
  '  padding: 4px 10px; font-size: 11px; cursor: pointer; }',
  '.copy-btn:hover { color: #fff; border-color: var(--accent); }',
  '.table-wrap { overflow-x: auto; border-radius: 8px; border: 1px solid var(--border); }',
  'table { width: 100%; border-collapse: collapse; background: var(--surface); }',
  'th, td { padding: 9px 12px; text-align: left; font-size: 12.5px; border-bottom: 1px solid var(--border); vertical-align: top; }',
  'tr:last-child td { border-bottom: none; }',
  'tbody tr:hover { background: rgba(56, 189, 248, 0.05); }',
  'th { background: #18233c; color: #cbd5f5; font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; white-space: nowrap; }',
  'code { font-family: ui-monospace, Consolas, monospace; color: #fda4af; font-size: 12px; }',
  '.commit { color: #93c5fd; word-break: break-all; }',
  '.timeline { list-style: none; padding: 0; margin: 0; max-height: 520px; overflow-y: auto; }',
  '.timeline li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 9px 4px; border-bottom: 1px dashed var(--border); font-size: 12.5px; }',
  '.timeline li:last-child { border-bottom: none; }',
  '.ts { color: var(--muted); font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; }',
  '.reason { color: #cbd5e1; width: 100%; padding-left: 8px; border-left: 2px solid var(--border); margin-top: 2px; word-break: break-word; }',
  '.hidden { display: none !important; }',
  '.empty { margin: 0; color: var(--muted); font-size: 13px; }',
].join('\n');

const REPORT_SCRIPT = [
  '(() => {',
  '  const expandBtn = document.getElementById("expand-all");',
  '  const collapseBtn = document.getElementById("collapse-all");',
  '  const searchInput = document.getElementById("filter-input");',
  '  const allDetails = () => Array.from(document.querySelectorAll("details"));',
  '  if (expandBtn) expandBtn.addEventListener("click", () => { for (const d of allDetails()) d.open = true; });',
  '  if (collapseBtn) collapseBtn.addEventListener("click", () => { for (const d of allDetails()) d.open = false; });',
  '  for (const btn of document.querySelectorAll(".copy-btn")) {',
  '    btn.addEventListener("click", () => {',
  '      const cmd = btn.getAttribute("data-copy") || "";',
  '      if (navigator.clipboard && navigator.clipboard.writeText) {',
  '        navigator.clipboard.writeText(cmd).then(() => {',
  '          const orig = btn.textContent;',
  '          btn.textContent = "Copied!";',
  '          setTimeout(() => { btn.textContent = orig; }, 1200);',
  '        }).catch(() => {});',
  '      }',
  '    });',
  '  }',
  '  if (searchInput) {',
  '    searchInput.addEventListener("input", () => {',
  '      const q = searchInput.value.trim().toLowerCase();',
  '      for (const row of document.querySelectorAll("[data-filterable]")) {',
  '        const match = !q || (row.textContent || "").toLowerCase().includes(q);',
  '        row.classList.toggle("hidden", !match);',
  '      }',
  '      for (const br of document.querySelectorAll("details.branch")) {',
  '        const rows = br.querySelectorAll("tbody tr");',
  '        const anyVisible = Array.from(rows).some((r) => !r.classList.contains("hidden"));',
  '        br.classList.toggle("hidden", Boolean(q) && !anyVisible);',
  '        if (q && anyVisible) br.open = true;',
  '      }',
  '      if (q) {',
  '        for (const sec of document.querySelectorAll("details.section")) {',
  '          if (sec.querySelector("[data-filterable]:not(.hidden)")) sec.open = true;',
  '        }',
  '      }',
  '    });',
  '  }',
  '})();',
].join('\n');

function metricHtml(label: string, value: string, tone: 'default' | 'accent' = 'default'): string {
  const cls = tone === 'accent' ? 'metric accent' : 'metric';
  return `<div class="${cls}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function bannerHtml(data: MorningReportData): string {
  const score = `${String(data.initialMutationScore)}% -> ${String(data.currentMutationScore)}%`;
  const basePct = clampPct(data.initialMutationScore);
  const currentPct = clampPct(data.currentMutationScore);
  return [
    '<div class="banner">',
    metricHtml('Runtime', data.durationFormatted),
    metricHtml('Mutation score', score, 'accent'),
    metricHtml('Score delta', formatDelta(data.scoreDelta), data.scoreDelta > 0 ? 'accent' : 'default'),
    metricHtml('Killed', String(data.mutantsKilled), 'accent'),
    metricHtml('Skipped', String(data.mutantsSkipped)),
    metricHtml('Remaining', String(data.mutantsRemaining)),
    metricHtml('Spend', formatBudget(data.spend)),
    '</div>',
    '<div class="progress-wrap">',
    `<div class="progress-head"><span>Baseline ${escapeHtml(String(data.initialMutationScore))}%</span><span>Current ${escapeHtml(String(data.currentMutationScore))}% (${escapeHtml(formatDelta(data.scoreDelta))})</span></div>`,
    '<div class="progress-track">',
    `<div class="progress-fill" style="width:${escapeHtml(String(currentPct))}%"></div>`,
    `<div class="progress-base" style="width:${escapeHtml(String(basePct))}%"></div>`,
    '</div>',
    '</div>',
  ].join('\n');
}

function branchHtml(group: KilledBranchGroup): string {
  const diffCmd = `git diff ${group.branch}`;
  const rows = group.mutants
    .map((mutant) => {
      const commit = mutant.commitHash === undefined ? 'uncommitted' : mutant.commitHash;
      return [
        '<tr data-filterable>',
        `<td><code>${escapeHtml(`${mutant.file}:${String(mutant.line)}`)}</code></td>`,
        `<td>${escapeHtml(mutant.mutatorName)}</td>`,
        `<td><code>${escapeHtml(mutant.originalCode)}</code> -&gt; <code>${escapeHtml(mutant.mutatedCode)}</code></td>`,
        `<td>${escapeHtml(String(mutant.attempts))}</td>`,
        `<td><code class="commit">${escapeHtml(commit)}</code></td>`,
        '</tr>',
      ].join('');
    })
    .join('\n');
  return [
    '<details class="branch">',
    `<summary><div class="branch-head"><span class="chev"></span><h3>${escapeHtml(group.branch)}</h3></div><span class="badge green">${escapeHtml(String(group.mutants.length))} killed</span></summary>`,
    '<div class="branch-body">',
    '<div class="review-row">',
    `<p class="review">Review with: <code>${escapeHtml(diffCmd)}</code></p>`,
    `<button type="button" class="copy-btn" data-copy="${escapeHtml(diffCmd)}">Copy git diff</button>`,
    '</div>',
    '<div class="table-wrap">',
    '<table>',
    '<thead><tr><th>Location</th><th>Mutator</th><th>Mutation</th><th>Attempts</th><th>Commit</th></tr></thead>',
    `<tbody>${rows}</tbody>`,
    '</table>',
    '</div>',
    '</div>',
    '</details>',
  ].join('\n');
}

function refusedTableHtml(data: MorningReportData): string {
  if (data.refusedMutants.length === 0) {
    return '<p class="empty">Nothing was refused or left untouched.</p>';
  }
  const rows = data.refusedMutants
    .map((entry) => {
      const badgeCls = entry.status === 'skipped' ? 'badge amber' : 'badge slate';
      return [
        '<tr data-filterable>',
        `<td><code>${escapeHtml(entry.id)}</code></td>`,
        `<td><code>${escapeHtml(`${entry.file}:${String(entry.line)}`)}</code></td>`,
        `<td>${escapeHtml(entry.mutatorName)}</td>`,
        `<td>${escapeHtml(String(entry.attempts))}</td>`,
        `<td><span class="${badgeCls}">${escapeHtml(entry.status)}</span></td>`,
        `<td>${escapeHtml(entry.reason)}</td>`,
        '</tr>',
      ].join('');
    })
    .join('\n');
  return [
    '<div class="table-wrap">',
    '<table>',
    '<thead><tr><th>Mutant</th><th>Location</th><th>Mutator</th><th>Attempts</th><th>Status</th><th>Reason</th></tr></thead>',
    `<tbody>${rows}</tbody>`,
    '</table>',
    '</div>',
  ].join('\n');
}

function eventBadgeClass(eventName: string): string {
  if (eventName === 'mutant_killed') return 'badge green';
  if (eventName === 'mutant_retry' || eventName === 'time_cutoff' || eventName === 'budget_stopped') return 'badge amber';
  if (eventName === 'provider_key_rotated') return 'badge';
  if (eventName === 'crash_recovered') return 'badge violet';
  if (eventName === 'circuit_breaker_tripped') return 'badge red';
  return 'badge slate';
}

function timelineHtml(data: MorningReportData): string {
  if (data.timeline.length === 0) {
    return '<p class="empty">No lifecycle events were recorded.</p>';
  }
  const items = data.timeline
    .map((entry) => {
      const mutant = entry.mutantId === undefined ? '' : `<code>${escapeHtml(entry.mutantId)}</code>`;
      const reason = entry.reason === undefined ? '' : `<div class="reason">${escapeHtml(entry.reason)}</div>`;
      return `<li data-filterable><span class="ts">${escapeHtml(entry.ts)}</span><span class="${eventBadgeClass(entry.event)}">${escapeHtml(entry.event)}</span>${mutant}<span class="ts">(${escapeHtml(entry.agent)})</span>${reason}</li>`;
    })
    .join('\n');
  return `<ul class="timeline">${items}</ul>`;
}

function sectionHtml(title: string, badge: string, body: string, openByDefault: boolean): string {
  const openAttr = openByDefault ? ' open' : '';
  return [
    `<details class="section"${openAttr}>`,
    `<summary><div class="sec-title"><span class="chev"></span><h2>${title}</h2></div>${badge}</summary>`,
    `<div class="section-body">${body}</div>`,
    '</details>',
  ].join('\n');
}

export function renderMorningReportHtml(data: MorningReportData): string {
  const branchSections =
    data.branchGroups.length === 0
      ? '<p class="empty">No mutants were killed this shift.</p>'
      : data.branchGroups.map(branchHtml).join('\n');
  const summaryBody = [
    bannerHtml(data),
    '<p class="window">Window: <code>' +
      escapeHtml(data.startedAt) +
      '</code> to <code>' +
      escapeHtml(data.endedAt) +
      '</code></p>',
  ].join('\n');
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Night Shift Morning Report — ${escapeHtml(data.shiftId)}</title>`,
    '<style>',
    REPORT_STYLE,
    '</style>',
    '</head>',
    '<body>',
    '<div class="wrap">',
    '<header class="header">',
    '<div>',
    '<div class="eyebrow">Phage Autonomous Night Shift</div>',
    `<h1>Night Shift Morning Report — ${escapeHtml(data.shiftId)}</h1>`,
    `<p class="meta">Target repo: <code>${escapeHtml(data.targetRepoDir)}</code></p>`,
    '</div>',
    '<div class="controls">',
    '<input type="search" id="filter-input" class="search" placeholder="Filter mutant, branch, event...">',
    '<button type="button" id="expand-all" class="btn">Expand all</button>',
    '<button type="button" id="collapse-all" class="btn">Collapse all</button>',
    '</div>',
    '</header>',
    sectionHtml(
      '1. Executive Summary',
      `<span class="badge green">${escapeHtml(formatDelta(data.scoreDelta))}</span>`,
      summaryBody,
      true,
    ),
    sectionHtml(
      '2. Ready-to-Review Branches &amp; Killed Mutants',
      `<span class="badge green">${escapeHtml(String(data.branchGroups.length))} branches &middot; ${escapeHtml(String(data.mutantsKilled))} killed</span>`,
      branchSections,
      true,
    ),
    sectionHtml(
      '3. What I Refused to Touch',
      `<span class="badge amber">${escapeHtml(String(data.refusedMutants.length))} items</span>`,
      refusedTableHtml(data),
      false,
    ),
    sectionHtml(
      '4. Crash &amp; Recovery Timeline',
      `<span class="badge">${escapeHtml(String(data.timeline.length))} events</span>`,
      timelineHtml(data),
      false,
    ),
    '</div>',
    '<script>',
    REPORT_SCRIPT,
    '</script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function writeFileAtomic(targetPath: string, content: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const temporaryPath = `${targetPath}.tmp`;
  fs.writeFileSync(temporaryPath, content, 'utf8');
  fs.renameSync(temporaryPath, targetPath);
}

function resolveState(options: GenerateMorningReportOptions): ShiftState {
  if (options.state !== undefined) {
    return options.state;
  }
  const statePath = options.statePath ?? DEFAULT_STATE_PATH;
  const state = loadState(statePath);
  if (state === undefined) {
    throw new Error(`Shift state file "${statePath}" does not exist; cannot generate a morning report.`);
  }
  return state;
}

export function generateMorningReport(
  options: GenerateMorningReportOptions = {},
): GenerateMorningReportResult {
  const state = resolveState(options);
  const auditEvents =
    options.auditEvents ?? loadAuditEvents(options.auditLogPath ?? DEFAULT_AUDIT_LOG_PATH);
  const data = buildMorningReportData(
    state,
    auditEvents,
    options.now === undefined ? undefined : options.now.toISOString(),
  );
  const html = renderMorningReportHtml(data);
  const markdown = renderMorningReportMarkdown(data);
  const htmlPath = options.htmlPath ?? DEFAULT_HTML_REPORT_PATH;
  const mdPath = options.mdPath ?? DEFAULT_MD_REPORT_PATH;
  writeFileAtomic(htmlPath, html);
  writeFileAtomic(mdPath, markdown);
  return { data, htmlPath, mdPath, html, markdown };
}