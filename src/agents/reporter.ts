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
  ':root { color-scheme: dark; }',
  'body { margin: 0; padding: 32px; background: #0f172a; color: #e2e8f0;',
  "  font-family: 'Segoe UI', system-ui, sans-serif; line-height: 1.5; }",
  'h1, h2 { font-weight: 600; letter-spacing: -0.01em; }',
  'h1 { margin: 0 0 8px; font-size: 26px; color: #f8fafc; }',
  'h2 { margin: 32px 0 12px; font-size: 18px; color: #93c5fd; }',
  '.banner { display: flex; flex-wrap: wrap; gap: 16px; padding: 20px; border-radius: 12px;',
  '  background: #1e293b; border: 1px solid #334155; }',
  '.metric { min-width: 160px; }',
  '.metric span { display: block; font-size: 12px; text-transform: uppercase; color: #94a3b8; }',
  '.metric strong { font-size: 22px; color: #f1f5f9; }',
  'table { width: 100%; border-collapse: collapse; background: #1e293b; border-radius: 10px; overflow: hidden; }',
  'th, td { padding: 10px 12px; text-align: left; font-size: 13px; border-bottom: 1px solid #334155; }',
  'th { background: #273449; color: #cbd5f5; font-weight: 600; }',
  'code { font-family: ui-monospace, Consolas, monospace; color: #fca5a5; }',
  '.branch { margin-bottom: 20px; padding: 16px; border-radius: 10px; background: #1e293b;',
  '  border: 1px solid #334155; }',
  '.branch h3 { margin: 0 0 4px; font-size: 15px; color: #a7f3d0; }',
  '.review { margin: 0 0 12px; font-size: 13px; color: #94a3b8; }',
  '.timeline { list-style: none; padding: 0; }',
  '.timeline li { padding: 8px 0; border-bottom: 1px dashed #334155; font-size: 13px; }',
  '.ts { color: #94a3b8; margin-right: 8px; }',
  '.event { color: #fbbf24; font-weight: 600; }',
].join('\n');

function metricHtml(label: string, value: string): string {
  return `<div class="metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
}

function bannerHtml(data: MorningReportData): string {
  const score = `${String(data.initialMutationScore)}% -> ${String(data.currentMutationScore)}%`;
  return [
    '<div class="banner">',
    metricHtml('Runtime', data.durationFormatted),
    metricHtml('Mutation score', score),
    metricHtml('Score delta', formatDelta(data.scoreDelta)),
    metricHtml('Killed', String(data.mutantsKilled)),
    metricHtml('Skipped', String(data.mutantsSkipped)),
    metricHtml('Remaining', String(data.mutantsRemaining)),
    metricHtml('Spend', formatBudget(data.spend)),
    '</div>',
  ].join('\n');
}

function branchHtml(group: KilledBranchGroup): string {
  const rows = group.mutants
    .map((mutant) => {
      const commit = mutant.commitHash === undefined ? 'uncommitted' : mutant.commitHash;
      return [
        '<tr>',
        `<td><code>${escapeHtml(`${mutant.file}:${String(mutant.line)}`)}</code></td>`,
        `<td>${escapeHtml(mutant.mutatorName)}</td>`,
        `<td><code>${escapeHtml(mutant.originalCode)}</code> -&gt; <code>${escapeHtml(mutant.mutatedCode)}</code></td>`,
        `<td>${escapeHtml(String(mutant.attempts))}</td>`,
        `<td><code>${escapeHtml(commit)}</code></td>`,
        '</tr>',
      ].join('');
    })
    .join('\n');
  return [
    '<div class="branch">',
    `<h3>${escapeHtml(group.branch)} (${escapeHtml(String(group.mutants.length))} killed)</h3>`,
    `<p class="review">Review with: <code>${escapeHtml(`git diff ${group.branch}`)}</code></p>`,
    '<table>',
    '<thead><tr><th>Location</th><th>Mutator</th><th>Mutation</th><th>Attempts</th><th>Commit</th></tr></thead>',
    `<tbody>${rows}</tbody>`,
    '</table>',
    '</div>',
  ].join('\n');
}

function refusedTableHtml(data: MorningReportData): string {
  if (data.refusedMutants.length === 0) {
    return '<p>Nothing was refused or left untouched.</p>';
  }
  const rows = data.refusedMutants
    .map((entry) =>
      [
        '<tr>',
        `<td><code>${escapeHtml(entry.id)}</code></td>`,
        `<td><code>${escapeHtml(`${entry.file}:${String(entry.line)}`)}</code></td>`,
        `<td>${escapeHtml(entry.mutatorName)}</td>`,
        `<td>${escapeHtml(String(entry.attempts))}</td>`,
        `<td>${escapeHtml(entry.status)}</td>`,
        `<td>${escapeHtml(entry.reason)}</td>`,
        '</tr>',
      ].join(''),
    )
    .join('\n');
  return [
    '<table>',
    '<thead><tr><th>Mutant</th><th>Location</th><th>Mutator</th><th>Attempts</th><th>Status</th><th>Reason</th></tr></thead>',
    `<tbody>${rows}</tbody>`,
    '</table>',
  ].join('\n');
}

function timelineHtml(data: MorningReportData): string {
  if (data.timeline.length === 0) {
    return '<p>No lifecycle events were recorded.</p>';
  }
  const items = data.timeline
    .map((entry) => {
      const mutant = entry.mutantId === undefined ? '' : ` [${escapeHtml(entry.mutantId)}]`;
      const reason = entry.reason === undefined ? '' : ` &mdash; ${escapeHtml(entry.reason)}`;
      return `<li><span class="ts">${escapeHtml(entry.ts)}</span><span class="event">${escapeHtml(entry.event)}</span>${mutant} <span class="ts">(${escapeHtml(entry.agent)})</span>${reason}</li>`;
    })
    .join('\n');
  return `<ul class="timeline">${items}</ul>`;
}

export function renderMorningReportHtml(data: MorningReportData): string {
  const branchSections =
    data.branchGroups.length === 0
      ? '<p>No mutants were killed this shift.</p>'
      : data.branchGroups.map(branchHtml).join('\n');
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
    `<h1>Night Shift Morning Report — ${escapeHtml(data.shiftId)}</h1>`,
    `<p>Target repo: <code>${escapeHtml(data.targetRepoDir)}</code></p>`,
    '<h2>1. Executive Summary</h2>',
    bannerHtml(data),
    '<p>Window: <code>' +
      escapeHtml(data.startedAt) +
      '</code> to <code>' +
      escapeHtml(data.endedAt) +
      '</code></p>',
    '<h2>2. Ready-to-Review Branches &amp; Killed Mutants</h2>',
    branchSections,
    '<h2>3. What I Refused to Touch</h2>',
    refusedTableHtml(data),
    '<h2>4. Crash &amp; Recovery Timeline</h2>',
    timelineHtml(data),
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