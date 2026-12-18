import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAX_CONSECUTIVE_INFRA_FAILURES,
  DEFAULT_MAX_DURATION_MS,
  DEFAULT_MEMORY_PATH,
  buildPhageOmegaRuntime,
  detectRepoTestConfig,
  extractBaselineFromAuditEvents,
  runNightShift,
  type RunNightShiftOptions,
} from '../src/orchestrator.js';
import {
  createInitialShiftState,
  loadState,
  saveStateAtomic,
  type AuditEvent,
  type MutantItem,
  type ShiftState,
} from '../src/state/checkpoint.js';
import type { ScoutResult } from '../src/agents/scout.js';
import type { EngineerResult } from '../src/agents/engineer.js';
import type { GatekeeperResult } from '../src/agents/gatekeeper.js';
import type { GenerateMorningReportResult } from '../src/agents/reporter.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phage-orch-'));
  tempDirs.push(dir);
  return dir;
}

function makeMutant(id: string, overrides: Partial<MutantItem> = {}): MutantItem {
  return {
    id,
    file: 'src/math.ts',
    testFile: 'tests/math.test.ts',
    line: 4,
    column: 1,
    mutatorName: 'LogicalOperator',
    originalCode: 'a || b',
    mutatedCode: 'a && b',
    status: 'pending',
    attempts: 0,
    branch: 'nightshift/src-math',
    ...overrides,
  };
}

function readEvents(auditLogPath: string): AuditEvent[] {
  if (!fs.existsSync(auditLogPath)) return [];
  return fs
    .readFileSync(auditLogPath, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as AuditEvent);
}

function fakeReport(): GenerateMorningReportResult {
  return {
    data: {
      shiftId: 'shift-x',
      targetRepoDir: 'repo',
      startedAt: '2026-01-01T00:00:00.000Z',
      endedAt: '2026-01-01T01:00:00.000Z',
      durationFormatted: '1h 00m',
      initialMutationScore: 0,
      currentMutationScore: 0,
      scoreDelta: 0,
      mutantsKilled: 0,
      mutantsSkipped: 0,
      mutantsRemaining: 0,
      spend: { inputTokens: 0, outputTokens: 0, totalTokens: 0, usd: 0 },
      branchGroups: [],
      refusedMutants: [],
      timeline: [],
    },
    htmlPath: 'runs/morning-report.html',
    mdPath: 'runs/morning-report.md',
    html: '<html></html>',
    markdown: '# report',
  };
}

type Harness = {
  options: RunNightShiftOptions;
  dir: string;
  statePath: string;
  auditLogPath: string;
  runEngineerFn: ReturnType<typeof vi.fn>;
  runGatekeeperFn: ReturnType<typeof vi.fn>;
  runScoutFn: ReturnType<typeof vi.fn>;
};

function makeHarness(params: {
  dir: string;
  state: ShiftState;
  engineer?: (opts: unknown) => Promise<EngineerResult>;
  gatekeeper?: (opts: unknown) => Promise<GatekeeperResult>;
  extra?: Partial<RunNightShiftOptions>;
}): Harness {
  const { dir, state } = params;
  const statePath = path.join(dir, 'runs', 'shift-state.json');
  const auditLogPath = path.join(dir, 'runs', 'night-shift.jsonl');
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const scoutState: ShiftState = { ...state, scoutCompleted: true };
  saveStateAtomic(statePath, scoutState);

  const runScoutFn = vi.fn(() =>
    Promise.resolve({
      state: scoutState,
      skipped: false,
      candidateFiles: [],
      fileSummaries: [],
      baselineValidMutants: Math.max(1, state.queue.length * 2),
      baselineDetectedMutants: 0,
    } as ScoutResult),
  );
  const runEngineerFn = vi.fn(
    params.engineer ??
      ((opts: unknown) => {
        const engineerOptions = opts as { state: ShiftState; mutant: MutantItem };
        const state2 = {
          ...engineerOptions.state,
          queue: engineerOptions.state.queue.map((item) =>
            item.id === engineerOptions.mutant.id
              ? { ...item, status: 'verifying' as const, attempts: item.attempts + 1 }
              : item,
          ),
        };
        return Promise.resolve({
          state: state2,
          mutant: { ...engineerOptions.mutant, status: 'verifying', attempts: 1 },
          budgetBlocked: false,
          prompt: 'p',
          memoryHints: [],
          workerResult: {
            success: true,
            exitCode: 0,
            changedFiles: ['tests/math.test.ts'],
            unauthorizedFiles: [],
            rolledBack: false,
            stdout: '',
            stderr: '',
          },
        } as EngineerResult);
      }),
  );
  const runGatekeeperFn = vi.fn(
    params.gatekeeper ??
      ((opts: unknown) => {
        const gateOptions = opts as { state: ShiftState; mutant: MutantItem };
        const queue = gateOptions.state.queue.map((item) =>
          item.id === gateOptions.mutant.id ? { ...item, status: 'completed' as const } : item,
        );
        return Promise.resolve({
          state: { ...gateOptions.state, queue },
          mutant: { ...gateOptions.mutant, status: 'completed' },
          outcome: 'accepted',
          commitHash: 'abc',
        } as GatekeeperResult);
      }),
  );

  const options: RunNightShiftOptions = {
    mode: 'start',
    targetRepoDir: dir,
    statePath,
    auditLogPath,
    memoryStorePath: path.join(dir, 'runs', 'omega-memory.json'),
    htmlReportPath: path.join(dir, 'runs', 'morning-report.html'),
    mdReportPath: path.join(dir, 'runs', 'morning-report.md'),
    runScoutFn,
    runEngineerFn,
    runGatekeeperFn,
    generateReportFn: () => fakeReport(),
    rollbackTargetFn: () => Promise.resolve(),
    reconcileFn: ({ statePath: sp, auditLogPath: al }) => {
      const loaded = loadState(sp);
      if (loaded === undefined) return Promise.resolve({ state: undefined, recoveredMutantIds: [] });
      const interrupted = loaded.queue.filter(
        (item) => item.status === 'in_progress' || item.status === 'verifying',
      );
      const queue = loaded.queue.map((item) =>
        interrupted.some((i) => i.id === item.id) ? { ...item, status: 'pending' as const } : item,
      );
      const recovered = { ...loaded, queue };
      saveStateAtomic(sp, recovered);
      for (const item of interrupted) {
        fs.appendFileSync(
          al,
          `${JSON.stringify({ ts: new Date().toISOString(), agent: 'system', mutantId: item.id, event: 'crash_recovered' })}\n`,
        );
      }
      return Promise.resolve({ state: recovered, recoveredMutantIds: interrupted.map((i) => i.id) });
    },
    ...params.extra,
  };
  return { options, dir, statePath, auditLogPath, runEngineerFn, runGatekeeperFn, runScoutFn };
}

function scoutedState(dir: string, queue: MutantItem[]): ShiftState {
  return {
    ...createInitialShiftState({ shiftId: 'shift-1', targetRepoDir: dir, queue }),
    scoutCompleted: true,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('orchestrator constants', () => {
  it('exports documented defaults', () => {
    expect(DEFAULT_MAX_DURATION_MS).toBe(6 * 60 * 60 * 1000);
    expect(DEFAULT_MEMORY_PATH).toBe('runs/omega-memory.json');
    expect(DEFAULT_MAX_CONSECUTIVE_INFRA_FAILURES).toBe(3);
  });
});

describe('detectRepoTestConfig', () => {
  it('derives lint and typecheck commands from package scripts', () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ scripts: { lint: 'eslint .', typecheck: 'tsc' } }),
    );
    const config = detectRepoTestConfig(dir);
    expect(config.lintCommand?.args).toEqual(['run', 'lint']);
    expect(config.typecheckCommand?.args).toEqual(['run', 'typecheck']);
  });

  it('falls back to an empty config for missing or invalid package.json', () => {
    const dir = makeTempDir();
    expect(detectRepoTestConfig(dir)).toEqual({});
    fs.writeFileSync(path.join(dir, 'package.json'), '{ not json');
    expect(detectRepoTestConfig(dir)).toEqual({});
  });
});

describe('extractBaselineFromAuditEvents', () => {
  it('reads baselines from the scout_completed event', () => {
    const events: AuditEvent[] = [
      {
        ts: '2026-01-01T00:00:00.000Z',
        agent: 'scout',
        event: 'scout_completed',
        details: { baselineValidMutants: 12, baselineDetectedMutants: 5 },
      },
    ];
    expect(extractBaselineFromAuditEvents(events)).toEqual({
      baselineValidMutants: 12,
      baselineDetectedMutants: 5,
    });
    expect(extractBaselineFromAuditEvents([])).toEqual({});
  });
});

describe('buildPhageOmegaRuntime', () => {
  it('registers the three workflows over the four stage tools', () => {
    const dir = makeTempDir();
    const runtime = buildPhageOmegaRuntime({
      targetRepoDir: dir,
      memoryStorePath: path.join(dir, 'omega-memory.json'),
    });
    expect(Object.keys(runtime.workflows).sort()).toEqual(['mutantCycle', 'reporter', 'scout']);
    expect(runtime.workflows.mutantCycle.workflow.nodes.length).toBeGreaterThan(3);
  });
});

describe('runNightShift', () => {
  it('runs a full happy cycle and emits a report', async () => {
    const dir = makeTempDir();
    const state = scoutedState(dir, [makeMutant('m-1'), makeMutant('m-2', { line: 9 })]);
    const h = makeHarness({ dir, state });

    const result = await runNightShift(h.options);

    expect(result.stopReason).toBe('empty_queue');
    expect(result.processedCycles).toBe(2);
    expect(result.workflowTraceIds.length).toBeGreaterThanOrEqual(4);
    expect(h.runEngineerFn).toHaveBeenCalledTimes(2);
    expect(h.runGatekeeperFn).toHaveBeenCalledTimes(2);
    expect(result.state.queue.every((item) => item.status === 'completed')).toBe(true);
    const firstEngCall = h.runEngineerFn.mock.calls[0]?.[0] as { memoryStore?: unknown };
    expect(firstEngCall.memoryStore).toBeDefined();
    const events = readEvents(h.auditLogPath).map((event) => event.event);
    expect(events).toContain('shift_started');
    expect(events).toContain('shift_completed');
  });

  it('forwards gatekeeper failure feedback into the engineer retry', async () => {
    const dir = makeTempDir();
    const state = scoutedState(dir, [makeMutant('m-1')]);
    let gatekeeperCalls = 0;
    const h = makeHarness({
      dir,
      state,
      gatekeeper: (opts) => {
        const gateOptions = opts as { state: ShiftState; mutant: MutantItem };
        gatekeeperCalls += 1;
        if (gatekeeperCalls === 1) {
          const queue = gateOptions.state.queue.map((item) =>
            item.id === gateOptions.mutant.id ? { ...item, status: 'pending' as const } : item,
          );
          return Promise.resolve({
            state: { ...gateOptions.state, queue },
            mutant: { ...gateOptions.mutant, status: 'pending' },
            outcome: 'retry',
            failureReason: 'Mutant survived the new tests.',
          } as GatekeeperResult);
        }
        const queue = gateOptions.state.queue.map((item) =>
          item.id === gateOptions.mutant.id ? { ...item, status: 'completed' as const } : item,
        );
        return Promise.resolve({
          state: { ...gateOptions.state, queue },
          mutant: { ...gateOptions.mutant, status: 'completed' },
          outcome: 'accepted',
        } as GatekeeperResult);
      },
    });

    const result = await runNightShift({ ...h.options, maxMutantsToProcess: 3 });

    expect(h.runEngineerFn).toHaveBeenCalledTimes(2);
    const secondCall = h.runEngineerFn.mock.calls[1]?.[0] as { previousFailureFeedback?: string };
    expect(secondCall.previousFailureFeedback).toBe('Mutant survived the new tests.');
    expect(result.state.queue[0]?.status).toBe('completed');
  });

  it('resumes an interrupted shift, replaying only the interrupted mutant', async () => {
    const dir = makeTempDir();
    const state = scoutedState(dir, [
      makeMutant('m-done', { status: 'completed', attempts: 1 }),
      makeMutant('m-crash', { status: 'in_progress', attempts: 1, line: 9 }),
    ]);
    const h = makeHarness({ dir, state, extra: { mode: 'resume' } });

    const result = await runNightShift(h.options);

    expect(result.recoveredMutantIds).toEqual(['m-crash']);
    expect(h.runScoutFn).not.toHaveBeenCalled();
    expect(h.runEngineerFn).toHaveBeenCalledTimes(1);
    const engineered = h.runEngineerFn.mock.calls[0]?.[0] as { mutant: MutantItem };
    expect(engineered.mutant.id).toBe('m-crash');
    expect(readEvents(h.auditLogPath).some((e) => e.event === 'crash_recovered')).toBe(true);
    expect(result.report.htmlPath).toBeDefined();
  });

  it('stops at maxMutantsToProcess', async () => {
    const dir = makeTempDir();
    const state = scoutedState(dir, [makeMutant('m-1'), makeMutant('m-2'), makeMutant('m-3')]);
    const h = makeHarness({ dir, state, extra: { maxMutantsToProcess: 1 } });
    const result = await runNightShift(h.options);
    expect(result.stopReason).toBe('max_mutants');
    expect(result.processedCycles).toBe(1);
  });

  it('stops on time cutoff and on budget exhaustion, still reporting', async () => {
    const dir = makeTempDir();
    const state = scoutedState(dir, [makeMutant('m-1'), makeMutant('m-2', { line: 9 })]);
    let tick = 0;
    const h = makeHarness({
      dir,
      state,
      extra: { maxDurationMs: 10, now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick)) },
    });
    tick = 1_000;
    const result = await runNightShift({
      ...h.options,
      now: () => {
        const current = tick;
        tick += 60_000;
        return new Date(Date.UTC(2026, 0, 1, 0, 0, current / 1000));
      },
    });
    expect(result.stopReason).toBe('time_cutoff');

    const dir2 = makeTempDir();
    const brokeState: ShiftState = {
      ...scoutedState(dir2, [makeMutant('m-1')]),
      spend: { inputTokens: 0, outputTokens: 0, totalTokens: 99, usd: 0, maxRunTokens: 10 },
    };
    const h2 = makeHarness({ dir: dir2, state: brokeState });
    const result2 = await runNightShift(h2.options);
    expect(result2.stopReason).toBe('budget_exceeded');
    expect(result2.report.htmlPath).toBeDefined();
  });

  it('trips the circuit breaker after repeated engineer failures', async () => {
    const dir = makeTempDir();
    const state = scoutedState(dir, [makeMutant('m-1'), makeMutant('m-2', { line: 9 })]);
    const h = makeHarness({
      dir,
      state,
      engineer: () => Promise.reject(new Error('tirion exploded')),
      extra: { maxConsecutiveInfraFailures: 2 },
    });

    const result = await runNightShift(h.options);

    expect(result.stopReason).toBe('circuit_breaker');
    expect(readEvents(h.auditLogPath).some((e) => e.event === 'circuit_breaker_tripped')).toBe(true);
    expect(result.state.queue.every((item) => item.status === 'pending')).toBe(true);
  });

  it('supports report-only mode and aborts cleanly via signal', async () => {
    const dir = makeTempDir();
    const state = scoutedState(dir, [makeMutant('m-1')]);
    const h = makeHarness({ dir, state });
    const reportResult = await runNightShift({ ...h.options, mode: 'report' });
    expect(reportResult.stopReason).toBe('report_only');
    expect(h.runEngineerFn).not.toHaveBeenCalled();

    const missing = makeTempDir();
    await expect(
      runNightShift({ ...h.options, mode: 'report', statePath: path.join(missing, 'none.json') }),
    ).rejects.toThrow(/shift:start/);

    const controller = new AbortController();
    controller.abort();
    const aborted = await runNightShift({ ...h.options, signal: controller.signal });
    expect(aborted.stopReason).toBe('aborted');
    expect(readEvents(h.auditLogPath).some((e) => e.event === 'shift_aborted')).toBe(true);
  });

  it('throws cleanly when scout workflow fails instead of reporting empty_queue', async () => {
    const dir = makeTempDir();
    const initial = createInitialShiftState({ shiftId: 'shift-fail', targetRepoDir: dir });
    const h = makeHarness({ dir, state: initial });
    const failingScout = vi.fn(() => Promise.reject(new Error('Stryker exited with code 1')));

    await expect(
      runNightShift({ ...h.options, runScoutFn: failingScout }),
    ).rejects.toThrow(/Stryker exited with code 1|Scout workflow finished/i);
  });

  it('rotates configured Tirion API keys on rate-limit errors without leaking secrets or tripping breaker', async () => {
    const dir = makeTempDir();
    const state = scoutedState(dir, [makeMutant('m-1')]);
    const rotatedCalls: Array<{ apiKey: string; providerProfile?: string }> = [];
    let engCalls = 0;

    const h = makeHarness({
      dir,
      state,
      engineer: (opts) => {
        const engOpts = opts as { state: ShiftState; mutant: MutantItem };
        engCalls += 1;
        const queue = engOpts.state.queue.map((item) =>
          item.id === engOpts.mutant.id
            ? { ...item, status: 'verifying' as const, attempts: item.attempts + 1 }
            : item,
        );
        const updatedState = { ...engOpts.state, queue };
        const updatedMutant = queue[0] ?? engOpts.mutant;
        if (engCalls === 1) {
          return Promise.resolve({
            state: updatedState,
            mutant: updatedMutant,
            prompt: 'test prompt',
            memoryHints: [],
            budgetBlocked: false,
            workerResult: {
              success: false,
              exitCode: 1,
              changedFiles: ['tests/a.test.ts'],
              unauthorizedFiles: [],
              rolledBack: true,
              stdout: '',
              stderr: '',
              failureReason: 'rejected request (rate_limit_error): free_tier_limit_reached',
            },
          });
        }
        return Promise.resolve({
          state: updatedState,
          mutant: updatedMutant,
          prompt: 'test prompt',
          memoryHints: [],
          budgetBlocked: false,
          workerResult: {
            success: true,
            exitCode: 0,
            changedFiles: ['tests/a.test.ts'],
            unauthorizedFiles: [],
            rolledBack: false,
            stdout: '',
            stderr: '',
          },
        });
      },
      extra: {
        tirionApiKeys: ['secret-key-one', 'secret-key-two'],
        tirionProviderProfile: 'tokenharbor',
        rotateTirionKeyFn: (opts) => {
          rotatedCalls.push(opts);
          return Promise.resolve();
        },
      },
    });

    const result = await runNightShift(h.options);

    expect(result.stopReason).toBe('empty_queue');
    expect(result.processedCycles).toBe(1);
    expect(engCalls).toBe(2);
    expect(h.runGatekeeperFn).toHaveBeenCalledTimes(1);
    expect(rotatedCalls).toEqual([
      { apiKey: 'secret-key-one', providerProfile: 'tokenharbor' },
      { apiKey: 'secret-key-two', providerProfile: 'tokenharbor' },
    ]);
    const events = readEvents(h.auditLogPath);
    const rotEvent = events.find((e) => e.event === 'provider_key_rotated');
    expect(rotEvent?.details).toEqual({ keySlot: 2, totalKeys: 2 });
    expect(JSON.stringify(events)).not.toContain('secret-key-one');
    expect(JSON.stringify(events)).not.toContain('secret-key-two');
    expect(result.state.queue[0]?.attempts).toBe(1);
  });
});