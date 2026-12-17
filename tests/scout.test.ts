import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BRANCH_PREFIX,
  DEFAULT_MAX_MUTANTS_PER_FILE,
  DEFAULT_MAX_TOTAL_MUTANTS,
  DEFAULT_SCOUT_MAX_FILES,
  discoverLocalCandidateFiles,
  runScout,
  type ScoutOptions,
} from '../src/agents/scout.js';
import {
  createInitialShiftState,
  loadState,
  type AuditEvent,
  type ShiftState,
} from '../src/state/checkpoint.js';
import type { SonarConfig, WeakFileTarget } from '../src/tools/sonarqube.js';
import type { ParsedMutant, RunStrykerOptions, StrykerRunResult } from '../src/tools/stryker.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phage-scout-'));
  tempDirs.push(dir);
  return dir;
}

function writeFile(root: string, relative: string, content: string): void {
  const full = path.join(root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function makeMutant(overrides: Partial<ParsedMutant>): ParsedMutant {
  return {
    id: 'm-1',
    file: 'src/a.ts',
    mutatorName: 'LogicalOperator',
    replacement: '&&',
    status: 'Survived',
    line: 10,
    column: 5,
    endLine: 10,
    endColumn: 7,
    originalCode: '||',
    sourceLine: 'if (a || b) {',
    ...overrides,
  };
}

function makeStrykerResult(options: {
  killedCount?: number;
  timeoutCount?: number;
  survivedCount?: number;
  noCoverageCount?: number;
  undetectedMutants?: ParsedMutant[];
}): StrykerRunResult {
  const killedCount = options.killedCount ?? 0;
  const timeoutCount = options.timeoutCount ?? 0;
  const survivedCount = options.survivedCount ?? 0;
  const noCoverageCount = options.noCoverageCount ?? 0;
  const validMutants = killedCount + timeoutCount + survivedCount + noCoverageCount;
  return {
    summary: {
      mutationScore: validMutants === 0 ? 0 : Number((((killedCount + timeoutCount) / validMutants) * 100).toFixed(2)),
      totalMutants: validMutants,
      validMutants,
      killedCount,
      timeoutCount,
      survivedCount,
      noCoverageCount,
      compileErrorCount: 0,
      ignoredCount: 0,
      runtimeErrorCount: 0,
      undetectedMutants: options.undetectedMutants ?? [],
    },
    reportPath: 'reports/mutation.json',
    command: 'node',
    args: [],
    stdout: '',
    stderr: '',
  };
}

function makeState(targetRepoDir: string, overrides: Partial<ShiftState> = {}): ShiftState {
  return {
    ...createInitialShiftState({ shiftId: 'shift-scout', targetRepoDir }),
    ...overrides,
  };
}

function makeWeakFile(filePath: string, riskScore: number): WeakFileTarget {
  return {
    key: `proj:${filePath}`,
    path: filePath,
    ncloc: 100,
    coverage: 50,
    branchCoverage: 40,
    cognitiveComplexity: 10,
    riskScore,
  };
}

function readAuditEvents(auditLogPath: string): AuditEvent[] {
  const raw = fs.readFileSync(auditLogPath, 'utf8');
  return raw
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as AuditEvent);
}

function baseOptions(dir: string, state: ShiftState): ScoutOptions {
  return {
    state,
    statePath: path.join(dir, 'runs', 'shift-state.json'),
    auditLogPath: path.join(dir, 'runs', 'night-shift.jsonl'),
    now: new Date('2026-03-01T00:00:00.000Z'),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('scout constants', () => {
  it('exports expected defaults', () => {
    expect(DEFAULT_SCOUT_MAX_FILES).toBe(5);
    expect(DEFAULT_MAX_MUTANTS_PER_FILE).toBe(6);
    expect(DEFAULT_MAX_TOTAL_MUTANTS).toBe(25);
    expect(DEFAULT_BRANCH_PREFIX).toBe('nightshift');
  });
});

describe('discoverLocalCandidateFiles', () => {
  it('excludes tests, declarations, and index files and ranks branch-heavy files first', () => {
    const dir = makeTempDir();
    writeFile(dir, 'src/heavy.ts', 'export function f(a: boolean, b: boolean) {\n  if (a && b) { return 1; }\n  for (let i = 0; i < 3; i += 1) { if (a) return 2; }\n  return b ? 3 : 4;\n}\n');
    writeFile(dir, 'src/simple.ts', 'export const value = 1;\n');
    writeFile(dir, 'src/index.ts', 'export * from "./heavy.js";\n');
    writeFile(dir, 'src/types.d.ts', 'export declare const x: number;\n');
    writeFile(dir, 'src/heavy.test.ts', 'import { it } from "vitest";\n');
    writeFile(dir, 'tests/ignored.ts', 'if (a && b) { while (a) {} }\n');
    writeFile(dir, 'node_modules/pkg/bad.ts', 'if (a && b) {}\n');

    const candidates = discoverLocalCandidateFiles(dir, 10);
    expect(candidates.map((c) => c.path)).toEqual(['src/heavy.ts', 'src/simple.ts']);
    expect(candidates[0]?.riskScore).toBeGreaterThan(candidates[1]?.riskScore ?? 0);
  });
});

describe('runScout', () => {
  it('skips all external calls and writes when scoutCompleted is already true', async () => {
    const dir = makeTempDir();
    const state = makeState(dir, { scoutCompleted: true });
    const options = baseOptions(dir, state);
    const runStryker = vi.fn<(options: RunStrykerOptions) => Promise<StrykerRunResult>>();
    const fetchWeakFilesFn = vi.fn<NonNullable<ScoutOptions['fetchWeakFilesFn']>>();

    const result = await runScout({ ...options, runStryker, fetchWeakFilesFn });

    expect(result.skipped).toBe(true);
    expect(result.state).toBe(state);
    expect(result.candidateFiles).toEqual([]);
    expect(result.fileSummaries).toEqual([]);
    expect(result.baselineValidMutants).toBe(0);
    expect(result.baselineDetectedMutants).toBe(0);
    expect(runStryker).not.toHaveBeenCalled();
    expect(fetchWeakFilesFn).not.toHaveBeenCalled();
    expect(fs.existsSync(options.statePath)).toBe(false);
    expect(fs.existsSync(options.auditLogPath)).toBe(false);
  });

  it('discovers via SonarQube, queues prefixed unique mutants, saves state, and appends audit event', async () => {
    const dir = makeTempDir();
    writeFile(dir, 'src/math.ts', 'export const x = 1;\n');
    writeFile(dir, 'tests/math.test.ts', 'export const t = 1;\n');
    const state = makeState(dir);
    const options = baseOptions(dir, state);
    const sonarConfig: SonarConfig = { hostUrl: 'https://sonar.example', token: 'tok', projectKey: 'proj' };

    const fetchWeakFilesFn = vi.fn<NonNullable<ScoutOptions['fetchWeakFilesFn']>>(() =>
      Promise.resolve([makeWeakFile('src/math.ts', 100)]),
    );
    const runStryker = vi.fn<(options: RunStrykerOptions) => Promise<StrykerRunResult>>(() =>
      Promise.resolve(
        makeStrykerResult({
          killedCount: 2,
          timeoutCount: 1,
          survivedCount: 1,
          noCoverageCount: 1,
          undetectedMutants: [
            makeMutant({ id: 'm-1', file: 'src/math.ts', status: 'Survived', line: 3, column: 1 }),
            makeMutant({ id: 'm-1', file: 'src/math.ts', status: 'Survived', line: 4, column: 1 }),
          ],
        }),
      ),
    );

    const result = await runScout({ ...options, sonarConfig, sonarBranch: 'main', fetchWeakFilesFn, runStryker });

    expect(fetchWeakFilesFn).toHaveBeenCalledWith(sonarConfig, { branch: 'main', limit: DEFAULT_SCOUT_MAX_FILES });
    expect(runStryker).toHaveBeenCalledTimes(1);
    expect(runStryker).toHaveBeenCalledWith(expect.objectContaining({ targetRepoDir: dir, mutateTarget: 'src/math.ts' }));
    expect(result.skipped).toBe(false);
    expect(result.baselineValidMutants).toBe(5);
    expect(result.baselineDetectedMutants).toBe(3);
    expect(result.state.scoutCompleted).toBe(true);
    expect(result.state.metrics.initialMutationScore).toBe(60);
    expect(result.state.metrics.currentMutationScore).toBe(60);
    expect(result.state.queue).toHaveLength(2);
    const ids = result.state.queue.map((item) => item.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids[0]).toBe('src-math-m-1');
    expect(result.state.queue[0]).toMatchObject({
      file: 'src/math.ts',
      testFile: 'tests/math.test.ts',
      mutatedCode: '&&',
      status: 'pending',
      attempts: 0,
      branch: 'nightshift/src-math',
    });

    const saved = loadState(options.statePath);
    expect(saved).toEqual(result.state);
    expect(fs.existsSync(`${options.statePath}.tmp`)).toBe(false);

    const events = readAuditEvents(options.auditLogPath);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      agent: 'scout',
      event: 'scout_completed',
      ts: '2026-03-01T00:00:00.000Z',
      details: {
        filesScanned: 1,
        queuedMutants: 2,
        initialMutationScore: 60,
        baselineValidMutants: 5,
        baselineDetectedMutants: 3,
      },
    });
  });

  it('uses explicit targetFiles override with normalized deduped paths', async () => {
    const dir = makeTempDir();
    const state = makeState(dir);
    const options = baseOptions(dir, state);
    const runStryker = vi.fn<(options: RunStrykerOptions) => Promise<StrykerRunResult>>(() =>
      Promise.resolve(
        makeStrykerResult({ survivedCount: 1, undetectedMutants: [makeMutant({ file: 'src/a.ts' })] }),
      ),
    );

    const result = await runScout({
      ...options,
      targetFiles: ['src\\a.ts', './src/a.ts', 'src/b.ts'],
      maxFiles: 1,
      runStryker,
    });

    expect(result.candidateFiles.map((c) => c.path)).toEqual(['src/a.ts']);
    expect(runStryker).toHaveBeenCalledTimes(1);
  });

  it('falls back to local discovery when no sonarConfig or targetFiles provided', async () => {
    const dir = makeTempDir();
    writeFile(dir, 'src/branchy.ts', 'export function f(a: boolean, b: boolean) {\n  if (a && b) return 1;\n  return b ? 2 : 3;\n}\n');
    writeFile(dir, 'src/plain.ts', 'export const x = 1;\n');
    writeFile(dir, 'tests/ignored.ts', 'if (a && b) {}\n');
    const state = makeState(dir);
    const options = baseOptions(dir, state);
    const runStryker = vi.fn<(options: RunStrykerOptions) => Promise<StrykerRunResult>>(() =>
      Promise.resolve(makeStrykerResult({ killedCount: 1 })),
    );

    const result = await runScout({ ...options, runStryker });

    expect(result.candidateFiles.map((c) => c.path)).toEqual(['src/branchy.ts', 'src/plain.ts']);
    expect(runStryker).toHaveBeenCalledTimes(2);
    expect(result.state.metrics.initialMutationScore).toBe(100);
  });

  it('respects maxMutantsPerFile and maxTotalMutants caps', async () => {
    const dir = makeTempDir();
    const state = makeState(dir);
    const options = baseOptions(dir, state);
    const makeUndetected = (file: string, count: number): ParsedMutant[] =>
      Array.from({ length: count }, (_, index) =>
        makeMutant({ id: `${file}-${String(index)}`, file, line: index + 1 }),
      );
    const runStryker = vi.fn<(options: RunStrykerOptions) => Promise<StrykerRunResult>>((runOptions) => {
      const file = runOptions.mutateTarget;
      return Promise.resolve(
        makeStrykerResult({
          survivedCount: 5,
          undetectedMutants: makeUndetected(file, 5),
        }),
      );
    });

    const result = await runScout({
      ...options,
      targetFiles: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
      maxMutantsPerFile: 2,
      maxTotalMutants: 3,
      runStryker,
    });

    expect(result.state.queue).toHaveLength(3);
    expect(result.fileSummaries.map((s) => s.queuedMutants)).toEqual([2, 1]);
    expect(runStryker).toHaveBeenCalledTimes(2);
    expect(result.candidateFiles).toHaveLength(3);
  });
});