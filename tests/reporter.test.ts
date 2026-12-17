import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_HTML_REPORT_PATH,
  DEFAULT_MD_REPORT_PATH,
  buildMorningReportData,
  escapeHtml,
  formatDuration,
  generateMorningReport,
  loadAuditEvents,
} from '../src/agents/reporter.js';
import {
  createInitialShiftState,
  saveStateAtomic,
  type AuditEvent,
  type MutantItem,
  type ShiftState,
} from '../src/state/checkpoint.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phage-reporter-'));
  tempDirs.push(dir);
  return dir;
}

function makeMutant(overrides: Partial<MutantItem> & { id: string }): MutantItem {
  return {
    file: 'src/math.ts',
    testFile: 'tests/math.test.ts',
    line: 4,
    column: 5,
    mutatorName: 'LogicalOperator',
    originalCode: 'a || b',
    mutatedCode: 'a && b',
    status: 'pending',
    attempts: 0,
    branch: 'nightshift/src-math',
    ...overrides,
  };
}

function makeState(targetRepoDir: string): ShiftState {
  return {
    ...createInitialShiftState({
      shiftId: 'shift-report',
      targetRepoDir,
      initialMutationScore: 40,
    }),
    startedAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:42:30.000Z',
    metrics: {
      initialMutationScore: 40,
      currentMutationScore: 75,
      mutantsKilled: 3,
      mutantsSkipped: 1,
    },
  };
}

function makeEvents(): AuditEvent[] {
  return [
    { ts: '2026-06-01T00:00:00.000Z', agent: 'system', event: 'shift_started' },
    { ts: '2026-06-01T00:05:00.000Z', agent: 'scout', event: 'scout_completed' },
    {
      ts: '2026-06-01T00:20:00.000Z',
      agent: 'gatekeeper',
      mutantId: 'src-math-m-1',
      event: 'mutant_killed',
      details: { commitHash: 'deadbeef' },
    },
    { ts: '2026-06-01T00:42:30.000Z', agent: 'system', mutantId: 'src-math-m-9', event: 'crash_recovered', reason: 'Interrupted' },
    { ts: '2026-06-01T00:42:31.000Z', agent: 'reporter', event: 'shift_completed' },
  ];
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('reporter defaults', () => {
  it('exports default report paths', () => {
    expect(DEFAULT_HTML_REPORT_PATH).toBe('runs/morning-report.html');
    expect(DEFAULT_MD_REPORT_PATH).toBe('runs/morning-report.md');
  });
});

describe('formatDuration', () => {
  it('formats hours, minutes and seconds and clamps negatives', () => {
    expect(formatDuration('2026-06-01T00:00:00.000Z', '2026-06-01T06:04:10.000Z')).toBe('6h 04m');
    expect(formatDuration('2026-06-01T00:00:00.000Z', '2026-06-01T00:12:30.000Z')).toBe('12m 30s');
    expect(formatDuration('2026-06-01T00:00:00.000Z', '2026-06-01T00:00:42.000Z')).toBe('42s');
    expect(formatDuration('2026-06-01T06:00:00.000Z', '2026-06-01T00:00:00.000Z')).toBe('0s');
    expect(formatDuration('not-a-date', '2026-06-01T00:00:42.000Z')).toBe('0s');
  });
});

describe('loadAuditEvents', () => {
  it('returns [] for a missing file, parses JSONL, and rejects a bad line', () => {
    const dir = makeTempDir();
    expect(loadAuditEvents(path.join(dir, 'missing.jsonl'))).toEqual([]);

    const goodPath = path.join(dir, 'good.jsonl');
    fs.writeFileSync(
      goodPath,
      '{"ts":"2026-06-01T00:00:00.000Z","agent":"scout","event":"scout_completed"}\n\n   \n{"ts":"2026-06-01T00:01:00.000Z","agent":"system","event":"shift_completed"}\n',
      'utf8',
    );
    const events = loadAuditEvents(goodPath);
    expect(events).toHaveLength(2);
    expect(events[0]?.event).toBe('scout_completed');
    expect(events[1]?.agent).toBe('system');

    const badPath = path.join(dir, 'bad.jsonl');
    fs.writeFileSync(badPath, '{"ts":"2026-06-01T00:00:00.000Z"}\nnot json\n', 'utf8');
    expect(() => loadAuditEvents(badPath)).toThrow(/Invalid audit log line 1 in /);
  });
});

describe('escapeHtml', () => {
  it('escapes the five HTML-significant characters', () => {
    expect(escapeHtml('<a && b> "quoted" \'single\'')).toBe(
      '&lt;a &amp;&amp; b&gt; &quot;quoted&quot; &#39;single&#39;',
    );
    expect(escapeHtml('plain text')).toBe('plain text');
  });
});

describe('buildMorningReportData', () => {
  it('groups killed mutants by branch, matches commit hashes, and reports refusals', () => {
    const dir = makeTempDir();
    const state = makeState(dir);
    state.queue = [
      makeMutant({ id: 'src-math-m-1', status: 'completed', attempts: 1, branch: 'nightshift/src-math', line: 4 }),
      makeMutant({ id: 'src-util-m-2', status: 'completed', attempts: 2, branch: 'nightshift/src-util', file: 'src/util.ts', line: 9 }),
      makeMutant({ id: 'src-util-m-3', status: 'completed', attempts: 1, branch: 'nightshift/src-util', file: 'src/util.ts', line: 3 }),
      makeMutant({ id: 'src-math-m-4', status: 'skipped', skipReason: 'Mutant survived', line: 8 }),
      makeMutant({ id: 'src-math-m-5', status: 'verifying', attempts: 1, line: 12 }),
    ];

    const data = buildMorningReportData(state, makeEvents(), '2026-06-01T06:04:10.000Z');

    expect(data.endedAt).toBe('2026-06-01T06:04:10.000Z');
    expect(data.durationFormatted).toBe('6h 04m');
    expect(data.scoreDelta).toBe(35);
    expect(data.mutantsKilled).toBe(3);
    expect(data.mutantsSkipped).toBe(1);
    expect(data.mutantsRemaining).toBe(1);
    expect(data.branchGroups.map((group) => group.branch)).toEqual(['nightshift/src-math', 'nightshift/src-util']);
    expect(data.branchGroups[0]?.mutants[0]?.commitHash).toBe('deadbeef');
    expect(data.branchGroups[1]?.mutants.map((mutant) => mutant.line)).toEqual([3, 9]);
    expect(data.refusedMutants.map((entry) => entry.id)).toEqual(['src-math-m-4', 'src-math-m-5']);
    expect(data.refusedMutants[0]?.reason).toBe('Mutant survived');
    expect(data.refusedMutants[1]?.reason).toBe('Stopped before completion (budget or shift time cutoff)');
    expect(data.timeline.map((entry) => entry.event)).toEqual([
      'shift_started',
      'scout_completed',
      'mutant_killed',
      'crash_recovered',
      'shift_completed',
    ]);
  });

  it('falls back to the latest audit timestamp when no endedAt is supplied', () => {
    const dir = makeTempDir();
    const data = buildMorningReportData(makeState(dir), makeEvents());
    expect(data.endedAt).toBe('2026-06-01T00:42:31.000Z');
  });
});

describe('generateMorningReport', () => {
  it('writes self-contained html and markdown with all four sections and escaped source', () => {
    const dir = makeTempDir();
    const statePath = path.join(dir, 'runs', 'shift-state.json');
    const auditLogPath = path.join(dir, 'runs', 'night-shift.jsonl');
    const htmlPath = path.join(dir, 'out', 'morning-report.html');
    const mdPath = path.join(dir, 'out', 'morning-report.md');
    const state = makeState(dir);
    state.queue = [
      makeMutant({
        id: 'src-math-m-1',
        status: 'completed',
        attempts: 1,
        originalCode: 'a < b && c > d',
        mutatedCode: 'a <= b && c >= d',
      }),
      makeMutant({ id: 'src-math-m-2', status: 'skipped', skipReason: 'Gate "kill" <rejected> & retried', line: 8 }),
      makeMutant({ id: 'src-math-m-3', status: 'pending', line: 12 }),
    ];
    saveStateAtomic(statePath, state);
    fs.mkdirSync(path.dirname(auditLogPath), { recursive: true });
    fs.writeFileSync(auditLogPath, `${makeEvents().map((event) => JSON.stringify(event)).join('\n')}\n`, 'utf8');

    const result = generateMorningReport({ statePath, auditLogPath, htmlPath, mdPath });

    expect(result.htmlPath).toBe(htmlPath);
    expect(result.mdPath).toBe(mdPath);
    expect(fs.existsSync(`${htmlPath}.tmp`)).toBe(false);
    const html = fs.readFileSync(htmlPath, 'utf8');
    const md = fs.readFileSync(mdPath, 'utf8');
    expect(html).toBe(result.html);
    expect(md).toBe(result.markdown);

    for (const section of [
      '1. Executive Summary',
      '2. Ready-to-Review Branches &amp; Killed Mutants',
      '3. What I Refused to Touch',
      '4. Crash &amp; Recovery Timeline',
    ]) {
      expect(html).toContain(section);
    }
    for (const section of [
      '1. Executive Summary',
      '2. Ready-to-Review Branches & Killed Mutants',
      '3. What I Refused to Touch',
      '4. Crash & Recovery Timeline',
    ]) {
      expect(md).toContain(section);
    }

    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<style>');
    expect(html).not.toContain('<link rel="stylesheet"');
    expect(html).not.toContain('<script src');
    expect(html).not.toMatch(/https?:\/\//);

    expect(html).toContain('a &lt; b &amp;&amp; c &gt; d');
    expect(html).not.toContain('a < b && c > d');
    expect(html).toContain('Gate &quot;kill&quot; &lt;rejected&gt; &amp; retried');
    expect(html).toContain('deadbeef');
    expect(html).toContain('git diff nightshift/src-math');
    expect(html).toContain('crash_recovered');
    expect(html).toContain('src-math-m-9');
    expect(html).toContain('Stopped before completion (budget or shift time cutoff)');
    expect(md).toContain('git diff nightshift/src-math');
    expect(md).toContain('deadbeef');
    expect(md).toContain('crash_recovered');
  });

  it('throws a clear error when the state file is missing', () => {
    const dir = makeTempDir();
    const missing = path.join(dir, 'runs', 'shift-state.json');
    expect(() => generateMorningReport({ statePath: missing, auditLogPath: path.join(dir, 'a.jsonl') })).toThrow(
      /does not exist; cannot generate a morning report/,
    );
  });

  it('accepts an in-memory state and audit events without touching disk inputs', () => {
    const dir = makeTempDir();
    const result = generateMorningReport({
      state: makeState(dir),
      auditEvents: makeEvents(),
      htmlPath: path.join(dir, 'r.html'),
      mdPath: path.join(dir, 'r.md'),
      now: new Date('2026-06-01T00:42:30.000Z'),
    });
    expect(result.data.endedAt).toBe('2026-06-01T00:42:30.000Z');
    expect(result.data.durationFormatted).toBe('42m 30s');
    expect(result.html).toContain('42m 30s');
  });
});