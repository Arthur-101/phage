import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileMemoryStore } from '@future-agi/omega-memory/stores';
import {
  DEFAULT_ENGINEER_TIMEOUT_MS,
  DEFAULT_EXCERPT_RADIUS,
  DEFAULT_TEST_TAIL_LINES,
  buildSourceExcerpt,
  queryMemoryHints,
  readTestTailSnippet,
  runEngineer,
  type EngineerBranchEnsurer,
  type EngineerOptions,
  type EngineerWorkerInvoker,
} from '../src/agents/engineer.js';
import {
  createInitialShiftState,
  loadState,
  type AuditEvent,
  type MutantItem,
  type ShiftState,
} from '../src/state/checkpoint.js';
import type { RunTirionWorkerOptions, TirionWorkerResult } from '../src/tools/tirion.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phage-engineer-'));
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
    line: 3,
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

function makeState(targetRepoDir: string, queue: MutantItem[], overrides: Partial<ShiftState> = {}): ShiftState {
  return {
    ...createInitialShiftState({ shiftId: 'shift-engineer', targetRepoDir, queue }),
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

function baseOptions(dir: string, state: ShiftState, mutant: MutantItem): EngineerOptions {
  return {
    state,
    mutant,
    statePath: path.join(dir, 'runs', 'shift-state.json'),
    auditLogPath: path.join(dir, 'runs', 'night-shift.jsonl'),
    now: new Date('2026-04-01T00:00:00.000Z'),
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

describe('engineer constants', () => {
  it('exports expected defaults', () => {
    expect(DEFAULT_EXCERPT_RADIUS).toBe(15);
    expect(DEFAULT_TEST_TAIL_LINES).toBe(80);
    expect(DEFAULT_ENGINEER_TIMEOUT_MS).toBe(300_000);
  });
});

describe('buildSourceExcerpt', () => {
  it('numbers the clamped window around the target line', () => {
    const dir = makeTempDir();
    writeFile(dir, 'src/math.ts', 'one\ntwo\nthree\nfour\nfive\n');
    expect(buildSourceExcerpt(dir, 'src/math.ts', 2, 1)).toBe('1 | one\n2 | two\n3 | three');
    expect(buildSourceExcerpt(dir, 'src/math.ts', 1, 1)).toBe('1 | one\n2 | two');
    expect(buildSourceExcerpt(dir, 'src/math.ts', 5, 1)).toBe('4 | four\n5 | five');
  });

  it('reports an unavailable source file', () => {
    const dir = makeTempDir();
    expect(buildSourceExcerpt(dir, 'src/missing.ts', 1)).toBe('// Source file unavailable');
  });
});

describe('readTestTailSnippet', () => {
  it('returns the whole file when short and a head/tail window when long', () => {
    const dir = makeTempDir();
    writeFile(dir, 'tests/short.test.ts', 'a\nb\n');
    expect(readTestTailSnippet(dir, 'tests/short.test.ts')).toBe('a\nb');

    const longLines = Array.from({ length: 30 }, (_, index) => `line-${String(index + 1)}`);
    writeFile(dir, 'tests/long.test.ts', `${longLines.join('\n')}\n`);
    const snippet = readTestTailSnippet(dir, 'tests/long.test.ts', 25);
    const snippetLines = snippet.split('\n');
    expect(snippetLines.slice(0, 20)).toEqual(longLines.slice(0, 20));
    expect(snippetLines[20]).toBe('// ...');
    expect(snippetLines.slice(21)).toEqual(longLines.slice(25));
  });

  it('notes a test file that does not exist yet', () => {
    const dir = makeTempDir();
    expect(readTestTailSnippet(dir, 'tests/new.test.ts')).toBe('(New test file to be created)');
  });
});

describe('queryMemoryHints', () => {
  it('returns [] without a store and recalls seeded workspace hints otherwise', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    expect(await queryMemoryHints(undefined, dir, mutant)).toEqual([]);

    const store = new FileMemoryStore(path.join(dir, 'memory.json'), { encryption: false });
    await store.put({
      scope: 'workspace',
      workspaceId: dir,
      content: 'Prefer exact deep-equality assertions when killing LogicalOperator mutants.',
      tags: [],
      importance: 0.9,
    });

    const hints = await queryMemoryHints(store, dir, mutant);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('LogicalOperator');
  });

  it('swallows store errors', async () => {
    const dir = makeTempDir();
    const store = new FileMemoryStore(path.join(dir, 'memory.json'), { encryption: false });
    const search = vi.spyOn(store, 'search').mockRejectedValue(new Error('boom'));
    expect(await queryMemoryHints(store, dir, makeMutant())).toEqual([]);
    expect(search).toHaveBeenCalledTimes(1);
  });
});

describe('runEngineer', () => {
  it('returns early when the budget is exceeded, writing nothing', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    const state = makeState(dir, [mutant], {
      spend: { inputTokens: 0, outputTokens: 0, totalTokens: 100, usd: 0, maxRunTokens: 10 },
    });
    const options = baseOptions(dir, state, mutant);
    const runWorker = vi.fn<EngineerWorkerInvoker>();
    const ensureBranch = vi.fn<EngineerBranchEnsurer>();

    const result = await runEngineer({ ...options, runWorker, ensureBranch });

    expect(result.budgetBlocked).toBe(true);
    expect(result.state).toBe(state);
    expect(result.prompt).toBe('');
    expect(result.memoryHints).toEqual([]);
    expect(runWorker).not.toHaveBeenCalled();
    expect(ensureBranch).not.toHaveBeenCalled();
    expect(fs.existsSync(options.statePath)).toBe(false);
    expect(fs.existsSync(options.auditLogPath)).toBe(false);
  });

  it('persists in_progress before dispatch and transitions to verifying on success', async () => {
    const dir = makeTempDir();
    writeFile(dir, 'src/math.ts', 'export function add(a: number, b: number) {\n  return a + b;\n}\nexport const flag = (a: boolean, b: boolean) => a || b;\n');
    writeFile(dir, 'tests/math.test.ts', "import { describe, it } from 'vitest';\n");
    const mutant = makeMutant({ line: 4 });
    const state = makeState(dir, [mutant]);
    const options = baseOptions(dir, state, mutant);
    const ensureBranch = vi.fn<EngineerBranchEnsurer>(() => Promise.resolve({ branch: mutant.branch, created: true }));
    let observedStatus: string | undefined;
    let observedAttempts: number | undefined;
    const runWorker = vi.fn<EngineerWorkerInvoker>((workerOptions: RunTirionWorkerOptions) => {
      const persisted = loadState(options.statePath);
      observedStatus = persisted?.queue[0]?.status;
      observedAttempts = persisted?.queue[0]?.attempts;
      expect(workerOptions.allowedTestFiles).toEqual(['tests/math.test.ts']);
      return Promise.resolve(makeWorkerResult({ usage: { inputTokens: 11, outputTokens: 7, usd: 0.5 } }));
    });

    const result = await runEngineer({ ...options, runWorker, ensureBranch });

    expect(ensureBranch).toHaveBeenCalledWith(dir, 'nightshift/src-math');
    expect(observedStatus).toBe('in_progress');
    expect(observedAttempts).toBe(1);
    expect(result.budgetBlocked).toBe(false);
    expect(result.mutant.status).toBe('verifying');
    expect(result.mutant.attempts).toBe(1);
    expect(result.state.spend).toMatchObject({ inputTokens: 11, outputTokens: 7, totalTokens: 18, usd: 0.5 });
    expect(result.prompt).toContain('Mutant ID: src-math-m-1');
    expect(result.prompt).toContain('Existing test context:');
    expect(result.prompt).toContain('4 | export const flag = (a: boolean, b: boolean) => a || b;');
    expect(loadState(options.statePath)).toEqual(result.state);

    const events = readAuditEvents(options.auditLogPath);
    expect(events.map((event) => event.event)).toEqual(['mutant_started', 'engineer_submitted']);
    expect(events[0]).toMatchObject({
      agent: 'engineer',
      mutantId: mutant.id,
      details: { attempt: 1, branch: 'nightshift/src-math', testFile: 'tests/math.test.ts' },
    });
  });

  it('still persists in_progress when branch checkout fails', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    const state = makeState(dir, [mutant]);
    const options = baseOptions(dir, state, mutant);
    const ensureBranch = vi.fn<EngineerBranchEnsurer>(() => Promise.reject(new Error('checkout failed')));
    const runWorker = vi.fn<EngineerWorkerInvoker>();

    await expect(runEngineer({ ...options, runWorker, ensureBranch })).rejects.toThrow('checkout failed');

    const persisted = loadState(options.statePath);
    expect(persisted?.queue[0]).toMatchObject({ status: 'in_progress', attempts: 1 });
    expect(runWorker).not.toHaveBeenCalled();
    expect(readAuditEvents(options.auditLogPath).map((event) => event.event)).toEqual(['mutant_started']);
  });

  it('includes retry feedback and memory hints in the prompt', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    const state = makeState(dir, [mutant]);
    const options = baseOptions(dir, state, mutant);
    const store = new FileMemoryStore(path.join(dir, 'memory.json'), { encryption: false });
    await store.put({
      scope: 'workspace',
      workspaceId: dir,
      content: 'LogicalOperator mutants in src/math.ts need a bounded loop assertion.',
      tags: [],
      importance: 0.8,
    });
    const ensureBranch = vi.fn<EngineerBranchEnsurer>(() => Promise.resolve({ branch: mutant.branch, created: false }));
    const runWorker = vi.fn<EngineerWorkerInvoker>(() => Promise.resolve(makeWorkerResult()));

    const result = await runEngineer({
      ...options,
      previousFailureFeedback: 'Assertion did not fail on the mutated code.',
      memoryStore: store,
      reasoningEffort: 'high',
      workerTimeoutMs: 1234,
      runWorker,
      ensureBranch,
    });

    expect(result.memoryHints).toHaveLength(1);
    expect(result.prompt).toContain('LogicalOperator mutants in src/math.ts need a bounded loop assertion.');
    expect(result.prompt).toContain('Assertion did not fail on the mutated code.');
    expect(runWorker).toHaveBeenCalledWith(
      expect.objectContaining({ reasoningEffort: 'high', timeoutMs: 1234 }),
    );
  });

  it('records engineer_worker_failed and still moves to verifying', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    const state = makeState(dir, [mutant]);
    const options = baseOptions(dir, state, mutant);
    const ensureBranch = vi.fn<EngineerBranchEnsurer>(() => Promise.resolve({ branch: mutant.branch, created: false }));
    const runWorker = vi.fn<EngineerWorkerInvoker>(() =>
      Promise.resolve(
        makeWorkerResult({
          success: false,
          exitCode: 1,
          changedFiles: [],
          failureReason: 'Tirion exited with code 1: boom',
        }),
      ),
    );

    const result = await runEngineer({ ...options, runWorker, ensureBranch });

    expect(result.mutant.status).toBe('verifying');
    expect(result.workerResult?.success).toBe(false);
    const events = readAuditEvents(options.auditLogPath);
    expect(events.map((event) => event.event)).toEqual(['mutant_started', 'engineer_worker_failed']);
    expect(events[1]?.reason).toBe('Tirion exited with code 1: boom');
    expect(loadState(options.statePath)?.queue[0]?.status).toBe('verifying');
  });

  it('bounds oversized retry feedback so Windows CreateProcess arguments stay compact', async () => {
    const dir = makeTempDir();
    const mutant = makeMutant();
    const state = makeState(dir, [mutant]);
    const options = baseOptions(dir, state, mutant);
    const ensureBranch = vi.fn<EngineerBranchEnsurer>(() => Promise.resolve({ branch: mutant.branch, created: false }));
    const runWorker = vi.fn<EngineerWorkerInvoker>(() => Promise.resolve(makeWorkerResult()));

    const result = await runEngineer({
      ...options,
      previousFailureFeedback: 'Z'.repeat(5_000),
      runWorker,
      ensureBranch,
    });

    expect(result.prompt.length).toBeLessThan(3_500);
    expect(result.prompt).toContain('... [truncated]');
  });
});