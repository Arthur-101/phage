import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendAuditEvent,
  createInitialShiftState,
  getNextPendingMutant,
  isBudgetExceeded,
  loadState,
  reconcileOnStartup,
  recordSpend,
  saveStateAtomic,
  transitionMutantStatus,
  type AuditEvent,
  type MutantItem,
  type ShiftState,
} from '../src/state/checkpoint.js';

let tempDir: string | undefined;

function requireTempDir(): string {
  if (tempDir === undefined) {
    throw new Error('Temp directory was not initialized.');
  }
  return tempDir;
}

function makeMutant(overrides: Partial<MutantItem> & { id: string }): MutantItem {
  return {
    file: 'src/math.ts',
    testFile: 'tests/math.test.ts',
    line: 10,
    column: 5,
    mutatorName: 'ArithmeticOperator',
    originalCode: 'return a + b;',
    mutatedCode: 'return a - b;',
    status: 'pending',
    attempts: 0,
    branch: 'phage/mutant-1',
    ...overrides,
  };
}

function makeState(overrides: Partial<ShiftState> = {}): ShiftState {
  return {
    ...createInitialShiftState({
      shiftId: 'shift-1',
      targetRepoDir: '/tmp/target-repo',
      queue: [],
    }),
    ...overrides,
  };
}

function readAuditLines(auditLogPath: string): AuditEvent[] {
  const raw = fs.readFileSync(auditLogPath, 'utf8');
  return raw
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as AuditEvent);
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phage-checkpoint-'));
});

afterEach(() => {
  if (tempDir !== undefined) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  tempDir = undefined;
});

describe('saveStateAtomic and loadState', () => {
  it('creates parent directories and leaves no .tmp file behind', () => {
    const statePath = path.join(requireTempDir(), 'nested', 'runs', 'shift-state.json');
    const state = makeState({ queue: [makeMutant({ id: 'm-1' })] });

    saveStateAtomic(statePath, state);

    expect(fs.existsSync(statePath)).toBe(true);
    expect(fs.existsSync(`${statePath}.tmp`)).toBe(false);
    expect(loadState(statePath)).toEqual(state);
  });

  it('overwrites an existing state file cleanly', () => {
    const statePath = path.join(requireTempDir(), 'shift-state.json');
    const first = makeState({ shiftId: 'shift-first' });
    const second = makeState({ shiftId: 'shift-second', scoutCompleted: true });

    saveStateAtomic(statePath, first);
    saveStateAtomic(statePath, second);

    const loaded = loadState(statePath);
    expect(loaded?.shiftId).toBe('shift-second');
    expect(loaded?.scoutCompleted).toBe(true);
    expect(fs.existsSync(`${statePath}.tmp`)).toBe(false);
  });

  it('returns undefined when the state file does not exist', () => {
    const statePath = path.join(requireTempDir(), 'missing', 'shift-state.json');
    expect(loadState(statePath)).toBeUndefined();
  });

  it('throws a descriptive error for corrupt JSON', () => {
    const statePath = path.join(requireTempDir(), 'corrupt-state.json');
    fs.writeFileSync(statePath, '{not valid json', 'utf8');

    expect(() => loadState(statePath)).toThrow(`Corrupt shift state file "${statePath}"`);
  });
});

describe('appendAuditEvent', () => {
  it('creates parent directories and appends valid JSONL lines', () => {
    const auditLogPath = path.join(requireTempDir(), 'logs', 'night-shift.jsonl');

    const first = appendAuditEvent(auditLogPath, {
      agent: 'scout',
      event: 'scout_completed',
      reason: 'baseline captured',
    });
    const second = appendAuditEvent(auditLogPath, {
      agent: 'engineer',
      mutantId: 'm-1',
      event: 'mutant_started',
      details: { attempt: 1 },
      ts: '2026-01-01T00:00:00.000Z',
    });

    const raw = fs.readFileSync(auditLogPath, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    expect(raw.trimEnd().split('\n')).toHaveLength(2);

    const parsed = readAuditLines(auditLogPath);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.event).toBe('scout_completed');
    expect(parsed[0]?.agent).toBe('scout');
    expect(parsed[0]?.ts).toBe(first.ts);
    expect(parsed[1]).toEqual(second);
    expect(second.ts).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('transitionMutantStatus', () => {
  it('allows the happy path and increments attempts', () => {
    let state = makeState({
      queue: [makeMutant({ id: 'm-1' }), makeMutant({ id: 'm-2' })],
    });

    state = transitionMutantStatus(state, 'm-1', 'in_progress');
    expect(state.queue[0]?.status).toBe('in_progress');
    expect(state.queue[0]?.attempts).toBe(1);

    state = transitionMutantStatus(state, 'm-1', 'verifying');
    state = transitionMutantStatus(state, 'm-1', 'completed');
    expect(state.queue[0]?.status).toBe('completed');
    expect(state.queue[0]?.completedAt).toBeDefined();
    expect(state.queue[1]?.status).toBe('pending');
  });

  it('allows skipping from verifying and retries back to pending', () => {
    const state = makeState({
      queue: [
        makeMutant({ id: 'm-1', status: 'in_progress' }),
        makeMutant({ id: 'm-2', status: 'verifying' }),
        makeMutant({ id: 'm-3', status: 'verifying' }),
      ],
    });

    const retried = transitionMutantStatus(state, 'm-1', 'pending');
    expect(retried.queue[0]?.status).toBe('pending');

    const reset = transitionMutantStatus(state, 'm-2', 'pending');
    expect(reset.queue[1]?.status).toBe('pending');

    const skipped = transitionMutantStatus(state, 'm-3', 'skipped');
    expect(skipped.queue[2]?.status).toBe('skipped');
    expect(skipped.queue[2]?.completedAt).toBeDefined();
  });

  it('throws on invalid transitions', () => {
    const state = makeState({
      queue: [
        makeMutant({ id: 'm-1', status: 'pending' }),
        makeMutant({ id: 'm-2', status: 'completed' }),
      ],
    });

    expect(() => transitionMutantStatus(state, 'm-1', 'completed')).toThrow('Invalid transition');
    expect(() => transitionMutantStatus(state, 'm-2', 'in_progress')).toThrow('Invalid transition');
  });

  it('throws when the mutant ID is missing', () => {
    const state = makeState({ queue: [makeMutant({ id: 'm-1' })] });
    expect(() => transitionMutantStatus(state, 'missing-id', 'in_progress')).toThrow(
      'not found in shift state',
    );
  });
});

describe('budget checks and queue navigation', () => {
  it('detects USD budget exhaustion', () => {
    const state = createInitialShiftState({
      shiftId: 'shift-1',
      targetRepoDir: '/tmp/target-repo',
      budget: { maxRunUsd: 5 },
    });
    expect(isBudgetExceeded(state)).toBe(false);

    const under = recordSpend(state, { inputTokens: 100, outputTokens: 50, usd: 4.99 });
    expect(isBudgetExceeded(under)).toBe(false);

    const over = recordSpend(under, { usd: 0.02 });
    expect(over.spend.usd).toBeCloseTo(5.01);
    expect(over.spend.totalTokens).toBe(150);
    expect(isBudgetExceeded(over)).toBe(true);
  });

  it('detects token budget exhaustion', () => {
    const state = createInitialShiftState({
      shiftId: 'shift-1',
      targetRepoDir: '/tmp/target-repo',
      budget: { maxRunTokens: 1000 },
    });
    expect(state.spend.maxRunTokens).toBe(1000);
    expect(isBudgetExceeded(state)).toBe(false);

    const within = recordSpend(state, { totalTokens: 999 });
    expect(isBudgetExceeded(within)).toBe(false);

    const exceeded = recordSpend(within, { totalTokens: 1 });
    expect(exceeded.spend.totalTokens).toBe(1000);
    expect(isBudgetExceeded(exceeded)).toBe(true);
  });

  it('returns the next pending mutant in queue order', () => {
    const state = makeState({
      queue: [
        makeMutant({ id: 'm-1', status: 'completed' }),
        makeMutant({ id: 'm-2', status: 'pending' }),
        makeMutant({ id: 'm-3', status: 'pending' }),
      ],
    });

    expect(getNextPendingMutant(state)?.id).toBe('m-2');
    expect(getNextPendingMutant(makeState({ queue: [] }))).toBeUndefined();
  });
});

describe('reconcileOnStartup', () => {
  it('returns empty result when no state file exists', async () => {
    const rollback = vi.fn();
    const result = await reconcileOnStartup({
      statePath: path.join(requireTempDir(), 'missing.json'),
      auditLogPath: path.join(requireTempDir(), 'audit.jsonl'),
      rollbackTargetRepo: rollback,
    });

    expect(result).toEqual({ state: undefined, recoveredMutantIds: [] });
    expect(rollback).not.toHaveBeenCalled();
  });

  it('resets interrupted mutants, preserves terminal ones, rolls back once, and audits recovery', async () => {
    const statePath = path.join(requireTempDir(), 'shift-state.json');
    const auditLogPath = path.join(requireTempDir(), 'night-shift.jsonl');
    const initialState = makeState({
      queue: [
        makeMutant({ id: 'm-pending', status: 'pending' }),
        makeMutant({ id: 'm-active', status: 'in_progress', attempts: 1 }),
        makeMutant({ id: 'm-verify', status: 'verifying', attempts: 1 }),
        makeMutant({ id: 'm-done', status: 'completed', attempts: 1 }),
        makeMutant({ id: 'm-skip', status: 'skipped', skipReason: 'equivalent' }),
      ],
    });
    saveStateAtomic(statePath, initialState);

    const rollback = vi.fn(() => Promise.resolve());
    const now = new Date('2026-05-05T12:00:00.000Z');
    const result = await reconcileOnStartup({
      statePath,
      auditLogPath,
      rollbackTargetRepo: rollback,
      now,
    });

    expect(rollback).toHaveBeenCalledTimes(1);
    expect(result.recoveredMutantIds).toEqual(['m-active', 'm-verify']);

    const statusById = new Map(result.state?.queue.map((item) => [item.id, item.status]) ?? []);
    expect(statusById.get('m-pending')).toBe('pending');
    expect(statusById.get('m-active')).toBe('pending');
    expect(statusById.get('m-verify')).toBe('pending');
    expect(statusById.get('m-done')).toBe('completed');
    expect(statusById.get('m-skip')).toBe('skipped');

    const persisted = loadState(statePath);
    expect(persisted?.updatedAt).toBe(now.toISOString());
    expect(persisted?.queue.find((item) => item.id === 'm-done')?.status).toBe('completed');
    expect(persisted?.queue.find((item) => item.id === 'm-skip')?.status).toBe('skipped');
    expect(persisted?.queue.find((item) => item.id === 'm-active')?.status).toBe('pending');
    expect(persisted?.queue.find((item) => item.id === 'm-verify')?.status).toBe('pending');

    const events = readAuditLines(auditLogPath);
    expect(events).toHaveLength(2);
    expect(events.map((event) => event.mutantId)).toEqual(['m-active', 'm-verify']);
    for (const event of events) {
      expect(event.agent).toBe('system');
      expect(event.event).toBe('crash_recovered');
      expect(event.ts).toBe(now.toISOString());
    }
  });

  it('does not invoke rollback when nothing was interrupted', async () => {
    const statePath = path.join(requireTempDir(), 'shift-state.json');
    const auditLogPath = path.join(requireTempDir(), 'night-shift.jsonl');
    saveStateAtomic(
      statePath,
      makeState({
        queue: [
          makeMutant({ id: 'm-done', status: 'completed' }),
          makeMutant({ id: 'm-skip', status: 'skipped' }),
        ],
      }),
    );

    const rollback = vi.fn();
    const result = await reconcileOnStartup({
      statePath,
      auditLogPath,
      rollbackTargetRepo: rollback,
    });

    expect(rollback).not.toHaveBeenCalled();
    expect(result.recoveredMutantIds).toEqual([]);
    expect(result.state?.queue.map((item) => item.status)).toEqual(['completed', 'skipped']);
    expect(fs.existsSync(auditLogPath)).toBe(false);
  });
});
