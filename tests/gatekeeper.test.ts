import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileMemoryStore } from '@future-agi/omega-memory/stores';
import {
  DEFAULT_FLAKE_RUNS,
  DEFAULT_TEST_COMMAND_TIMEOUT_MS,
  resolveTestCommand,
  runGatekeeper,
  type GatekeeperCommandRunner,
  type GatekeeperKillVerifier,
  type GatekeeperOptions,
  type GatekeeperSonarVerifier,
} from '../src/agents/gatekeeper.js';
import {
  MAX_ATTEMPTS_PER_MUTANT,
  createInitialShiftState,
  loadState,
  type AuditEvent,
  type MutantItem,
  type ShiftState,
} from '../src/state/checkpoint.js';
import type { QualityGateVerificationResult } from '../src/tools/sonarqube.js';
import type { ParsedMutant, StrykerReportSummary } from '../src/tools/stryker.js';
import type { TirionWorkerResult } from '../src/tools/tirion.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phage-gatekeeper-'));
  tempDirs.push(dir);
  return dir;
}

function writeFile(root: string, relative: string, content: string): void {
  const full = path.join(root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function makeMutant(overrides: Partial<MutantItem> = {}): MutantItem {
  return {
    id: 'src-math-m-1',
    file: 'src/math.ts',
    testFile: 'tests/math.test.ts',
    line: 4,
    column: 5,
    mutatorName: 'LogicalOperator',
    originalCode: 'a || b',
    mutatedCode: 'a && b',
    status: 'verifying',
    attempts: 1,
    branch: 'nightshift/src-math',
    ...overrides,
  };
}

function makeState(targetRepoDir: string, queue: MutantItem[], overrides: Partial<ShiftState> = {}): ShiftState {
  return {
    ...createInitialShiftState({ shiftId: 'shift-gatekeeper', targetRepoDir, queue, initialMutationScore: 40 }),
    ...overrides,
  };
}

function makeWorkerResult(overrides: Partial<TirionWorkerResult> = {}): TirionWorkerResult {
  return {
    success: true,
    exitCode: 0,
    changedFiles: ['tests/math.test.ts'],
    unauthorizedFiles: [],
    rolledBack: false,
    stdout: '',
    stderr: '',
    ...overrides,
  };
}

function makeKillResult(killed: boolean): {
  killed: boolean;
  remainingMutants: ParsedMutant[];
  summary: StrykerReportSummary;
} {
  const remaining: ParsedMutant[] = killed
    ? []
    : [
        {
          id: 'm-1',
          file: 'src/math.ts',
          mutatorName: 'LogicalOperator',
          replacement: '&&',
          status: 'Survived',
          line: 4,
          column: 5,
          endLine: 4,
          endColumn: 7,
          originalCode: '||',
          sourceLine: 'a || b',
        },
      ];
  return {
    killed,
    remainingMutants: remaining,
    summary: {
      mutationScore: killed ? 100 : 0,
      totalMutants: 1,
      validMutants: 1,
      killedCount: killed ? 1 : 0,
      timeoutCount: 0,
      survivedCount: killed ? 0 : 1,
      noCoverageCount: 0,
      compileErrorCount: 0,
      ignoredCount: 0,
      runtimeErrorCount: 0,
      undetectedMutants: remaining,
    },
  };
}

function makeSonarResult(passed: boolean): QualityGateVerificationResult {
  return {
    passed,
    gateStatus: { status: passed ? 'OK' : 'ERROR', conditions: [], branchFallbackUsed: false },
    openIssuesCount: passed ? 0 : 3,
    issues: [],
    blockingReasons: passed ? [] : ['Quality gate status is ERROR, expected OK.'],
  };
}

function readAuditEvents(auditLogPath: string): AuditEvent[] {
  if (!fs.existsSync(auditLogPath)) {
    return [];
  }
  return fs
    .readFileSync(auditLogPath, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as AuditEvent);
}

type Harness = {
  options: GatekeeperOptions;
  runCommand: ReturnType<typeof vi.fn<GatekeeperCommandRunner>>;
  verifyMutantKilled: ReturnType<typeof vi.fn<GatekeeperKillVerifier>>;
  verifySonar: ReturnType<typeof vi.fn<GatekeeperSonarVerifier>>;
  commitChanges: ReturnType<typeof vi.fn>;
  resetWorkspace: ReturnType<typeof vi.fn>;
  getChanged: ReturnType<typeof vi.fn>;
};

function makeHarness(params: {
  dir: string;
  state: ShiftState;
  mutant: MutantItem;
  flakeFailuresAt?: number;
  killed?: boolean;
  sonarPassed?: boolean;
  liveChanges?: string[];
}): Harness {
  const { dir, state, mutant } = params;
  let runCount = 0;
  const runCommand = vi.fn<GatekeeperCommandRunner>((_command, _args, _options) => {
    runCount += 1;
    const shouldFail = params.flakeFailuresAt !== undefined && runCount >= params.flakeFailuresAt;
    return Promise.resolve(
      shouldFail
        ? { stdout: '', stderr: 'test failed', exitCode: 1 }
        : { stdout: 'ok', stderr: '', exitCode: 0 },
    );
  });
  const verifyMutantKilled = vi.fn<GatekeeperKillVerifier>(() =>
    Promise.resolve(makeKillResult(params.killed ?? true)),
  );
  const verifySonar = vi.fn<GatekeeperSonarVerifier>(() =>
    Promise.resolve(makeSonarResult(params.sonarPassed ?? true)),
  );
  const commitChanges = vi.fn(() => Promise.resolve({ commitHash: 'abc123', committedFiles: ['tests/math.test.ts'] }));
  const resetWorkspace = vi.fn(() => Promise.resolve());
  const getChanged = vi.fn(() => Promise.resolve(params.liveChanges ?? ['tests/math.test.ts']));
  const options: GatekeeperOptions = {
    state,
    mutant,
    workerResult: makeWorkerResult(),
    statePath: path.join(dir, 'runs', 'shift-state.json'),
    auditLogPath: path.join(dir, 'runs', 'night-shift.jsonl'),
    baselineValidMutants: 10,
    baselineDetectedMutants: 3,
    runCommand,
    verifyMutantKilled,
    verifySonar,
    commitChanges: commitChanges,
    resetWorkspace: resetWorkspace,
    getChanged: getChanged,
    now: new Date('2026-05-01T00:00:00.000Z'),
  };
  return { options, runCommand, verifyMutantKilled, verifySonar, commitChanges, resetWorkspace, getChanged };
}

function harnessOptions(h: Harness): Pick<GatekeeperOptions, 'runCommand' | 'verifyMutantKilled' | 'verifySonar' | 'commitChanges' | 'resetWorkspace' | 'getChanged'> {
  return {
    runCommand: h.runCommand,
    verifyMutantKilled: h.verifyMutantKilled,
    verifySonar: h.verifySonar,
    commitChanges: h.commitChanges as unknown as GatekeeperOptions['commitChanges'],
    resetWorkspace: h.resetWorkspace as unknown as GatekeeperOptions['resetWorkspace'],
    getChanged: h.getChanged as unknown as GatekeeperOptions['getChanged'],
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

describe('gatekeeper constants', () => {
  it('exports expected defaults', () => {
    expect(DEFAULT_FLAKE_RUNS).toBe(3);
    expect(DEFAULT_TEST_COMMAND_TIMEOUT_MS).toBe(120_000);
  });
});

describe('resolveTestCommand', () => {
  it('prefers an explicit override, then local Jest, then local Vitest, then npm', () => {
    const dir = makeTempDir();
    expect(resolveTestCommand(dir, 'tests/a.test.ts', { command: 'node', args: ['x'], shell: true })).toEqual({
      command: 'node',
      args: ['x'],
      shell: true,
    });
    expect(resolveTestCommand(dir, 'tests/a.test.ts', { command: 'node' })).toEqual({
      command: 'node',
      args: [],
    });

    writeFile(dir, 'node_modules/vitest/vitest.mjs', '');
    const vitest = resolveTestCommand(dir, 'tests/a.test.ts');
    expect(vitest.command).toBe(process.execPath);
    expect(vitest.args).toEqual([path.join(dir, 'node_modules', 'vitest', 'vitest.mjs'), 'run', 'tests/a.test.ts']);
    expect(vitest.shell).toBe(false);

    writeFile(dir, 'node_modules/jest/bin/jest.js', '');
    const jest = resolveTestCommand(dir, 'tests/a.test.ts');
    expect(jest.args).toEqual([path.join(dir, 'node_modules', 'jest', 'bin', 'jest.js'), '--runInBand', 'tests/a.test.ts']);

    const bare = makeTempDir();
    const fallback = resolveTestCommand(bare, 'tests/a.test.ts');
    expect(fallback.command).toBe(process.platform === 'win32' ? 'npm.cmd' : 'npm');
    expect(fallback.args).toEqual(['test']);
    expect(fallback.shell).toBe(process.platform === 'win32');
  });
});

describe('runGatekeeper', () => {
  it('accepts a killing mutant: runs tests, commits, updates metrics, logs and stores memory', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    const state = makeState(dir, [mutant]);
    const h = makeHarness({ dir, state, mutant });
    const memoryStore = new FileMemoryStore(path.join(dir, 'memory.json'), { encryption: false });
    const sonarConfig = { hostUrl: 'https://sonar.example', token: 'tok', projectKey: 'proj' };

    const result = await runGatekeeper({
      ...h.options,
      ...harnessOptions(h),
      memoryStore,
      sonarConfig,
      sonarBranch: 'main',
      baselineOpenIssues: 2,
      testConfig: {
        lintCommand: { command: 'node', args: ['lint'] },
        typecheckCommand: { command: 'node', args: ['tsc'] },
      },
    });

    expect(h.runCommand).toHaveBeenCalledTimes(5);
    expect(h.verifyMutantKilled).toHaveBeenCalledWith(
      expect.objectContaining({ file: 'src/math.ts', line: 4, mutantId: mutant.id, testFiles: ['tests/math.test.ts'] }),
    );
    expect(h.verifySonar).toHaveBeenCalledWith(sonarConfig, { branch: 'main', baselineOpenIssues: 2 });
    expect(h.commitChanges).toHaveBeenCalledWith(
      dir,
      `test(phage): kill ${mutant.id} (${mutant.mutatorName})`,
      ['tests/math.test.ts'],
    );
    expect(h.resetWorkspace).not.toHaveBeenCalled();
    expect(result.outcome).toBe('accepted');
    expect(result.commitHash).toBe('abc123');
    expect(result.mutant.status).toBe('completed');
    expect(result.state.metrics.mutantsKilled).toBe(1);
    expect(result.state.metrics.currentMutationScore).toBe(40);
    expect(loadState(h.options.statePath)).toEqual(result.state);

    const events = readAuditEvents(h.options.auditLogPath);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      agent: 'gatekeeper',
      mutantId: mutant.id,
      event: 'mutant_killed',
      details: { commitHash: 'abc123', branch: 'nightshift/src-math', file: 'src/math.ts', line: 4, mutatorName: 'LogicalOperator', attempt: 1 },
    });

    const stored = await memoryStore.list('workspace');
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ kind: 'procedural', importance: 0.7 });
    expect(stored[0]?.content).toContain('commit abc123');
  });

  it('rejects at gate 0 when the live workspace contains a non-test file and retries', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    const state = makeState(dir, [mutant]);
    const h = makeHarness({ dir, state, mutant, liveChanges: ['tests/math.test.ts', 'src/math.ts'] });

    const result = await runGatekeeper({ ...h.options, ...harnessOptions(h) });

    expect(result.outcome).toBe('retry');
    expect(result.gateFailed).toBe('scope');
    expect(result.failureReason).toContain('src/math.ts');
    expect(h.resetWorkspace).toHaveBeenCalledWith(dir);
    expect(h.runCommand).not.toHaveBeenCalled();
    expect(h.verifyMutantKilled).not.toHaveBeenCalled();
    expect(h.commitChanges).not.toHaveBeenCalled();
    expect(loadState(h.options.statePath)?.queue[0]?.status).toBe('pending');
    expect(readAuditEvents(h.options.auditLogPath).map((event) => event.event)).toEqual(['mutant_retry']);
  });

  it('rejects at gate 1 when the test run flakes, skipping the kill check and commit', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    const state = makeState(dir, [mutant]);
    const h = makeHarness({ dir, state, mutant, flakeFailuresAt: 3 });

    const result = await runGatekeeper({ ...h.options, ...harnessOptions(h) });

    expect(result.outcome).toBe('retry');
    expect(result.gateFailed).toBe('flake');
    expect(result.failureReason).toContain('3/3');
    expect(h.runCommand).toHaveBeenCalledTimes(3);
    expect(h.verifyMutantKilled).not.toHaveBeenCalled();
    expect(h.commitChanges).not.toHaveBeenCalled();
    expect(h.resetWorkspace).toHaveBeenCalledWith(dir);
  });

  it('skips the mutant when it survives and attempts are exhausted', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant({ attempts: MAX_ATTEMPTS_PER_MUTANT });
    const state = makeState(dir, [mutant]);
    const h = makeHarness({ dir, state, mutant, killed: false });

    const result = await runGatekeeper({ ...h.options, ...harnessOptions(h) });

    expect(result.outcome).toBe('skipped');
    expect(result.gateFailed).toBe('kill');
    expect(result.mutant.skipReason).toContain('survived');
    expect(result.state.metrics.mutantsSkipped).toBe(1);
    expect(h.resetWorkspace).toHaveBeenCalledWith(dir);
    expect(h.commitChanges).not.toHaveBeenCalled();
    const events = readAuditEvents(h.options.auditLogPath);
    expect(events.map((event) => event.event)).toEqual(['mutant_skipped']);
  });

  it('blocks on lint failure and skips when the budget is exhausted', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant({ attempts: 1 });
    const state = makeState(dir, [mutant], {
      spend: { inputTokens: 0, outputTokens: 0, totalTokens: 100, usd: 0, maxRunTokens: 10 },
    });
    const h = makeHarness({ dir, state, mutant });
    const runCommand = vi.fn<GatekeeperCommandRunner>((command, args) => {
      const isLint = command === 'node' && args[0] === 'lint';
      return Promise.resolve(
        isLint
          ? { stdout: '', stderr: 'lint rule violation', exitCode: 1 }
          : { stdout: 'ok', stderr: '', exitCode: 0 },
      );
    });

    const result = await runGatekeeper({
      ...h.options,
      runCommand,
      testConfig: { lintCommand: { command: 'node', args: ['lint'] } },
    });

    expect(result.outcome).toBe('skipped');
    expect(result.gateFailed).toBe('lint');
    expect(result.failureReason).toContain('lint rule violation');
    expect(result.state.metrics.mutantsSkipped).toBe(1);
    expect(h.verifySonar).not.toHaveBeenCalled();
    expect(h.commitChanges).not.toHaveBeenCalled();
  });

  it('blocks on the SonarQube gate and rolls back', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant({ attempts: 1 });
    const state = makeState(dir, [mutant]);
    const h = makeHarness({ dir, state, mutant, sonarPassed: false });

    const result = await runGatekeeper({
      ...h.options,
      ...harnessOptions(h),
      sonarConfig: { hostUrl: 'https://sonar.example', token: 'tok', projectKey: 'proj' },
    });

    expect(result.outcome).toBe('retry');
    expect(result.gateFailed).toBe('sonar');
    expect(result.failureReason).toBe('Quality gate status is ERROR, expected OK.');
    expect(h.resetWorkspace).toHaveBeenCalledWith(dir);
    expect(h.commitChanges).not.toHaveBeenCalled();
  });
});