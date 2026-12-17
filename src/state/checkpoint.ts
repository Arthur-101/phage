import fs from 'node:fs';
import path from 'node:path';
import { readJsonFileSoft, type OmegaSpendBudgetPolicy } from '@future-agi/omega-core';

export const MAX_ATTEMPTS_PER_MUTANT = 2;
export const DEFAULT_STATE_PATH = 'runs/shift-state.json';
export const DEFAULT_AUDIT_LOG_PATH = 'runs/night-shift.jsonl';

export type MutantStatus = 'pending' | 'in_progress' | 'verifying' | 'completed' | 'skipped';

export interface MutantItem {
  id: string;
  file: string;
  testFile: string;
  line: number;
  column: number;
  mutatorName: string;
  originalCode: string;
  mutatedCode: string;
  status: MutantStatus;
  attempts: number;
  branch: string;
  skipReason?: string;
  completedAt?: string;
}

export interface ShiftMetrics {
  initialMutationScore: number;
  currentMutationScore: number;
  mutantsKilled: number;
  mutantsSkipped: number;
}

export interface SpendSnapshot {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usd: number;
  maxRunTokens?: number;
  maxRunUsd?: number;
}

export interface ShiftState {
  shiftId: string;
  targetRepoDir: string;
  startedAt: string;
  updatedAt: string;
  scoutCompleted: boolean;
  metrics: ShiftMetrics;
  spend: SpendSnapshot;
  queue: MutantItem[];
}

export type AuditAgent = 'scout' | 'engineer' | 'gatekeeper' | 'reporter' | 'system';

export interface AuditEvent {
  ts: string;
  agent: AuditAgent;
  mutantId?: string;
  event: string;
  reason?: string;
  details?: Record<string, unknown>;
}

const ALLOWED_TRANSITIONS: Readonly<Record<MutantStatus, readonly MutantStatus[]>> = {
  pending: ['in_progress'],
  in_progress: ['verifying', 'pending'],
  verifying: ['completed', 'skipped', 'pending'],
  completed: [],
  skipped: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isShiftState(value: unknown): value is ShiftState {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.shiftId === 'string' &&
    typeof value.targetRepoDir === 'string' &&
    typeof value.startedAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    typeof value.scoutCompleted === 'boolean' &&
    isRecord(value.metrics) &&
    isRecord(value.spend) &&
    Array.isArray(value.queue)
  );
}

export function saveStateAtomic(statePath: string, data: ShiftState): void {
  const tmpPath = `${statePath}.tmp`;
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, statePath);
}

export function loadState(statePath: string): ShiftState | undefined {
  const { value, corruption } = readJsonFileSoft(statePath);
  if (corruption !== undefined) {
    throw new Error(`Corrupt shift state file "${statePath}": ${corruption.message}`);
  }
  if (value === undefined) {
    return undefined;
  }
  if (!isShiftState(value)) {
    throw new Error(`Invalid shift state file "${statePath}": unexpected JSON shape.`);
  }
  return value;
}

export function appendAuditEvent(
  auditLogPath: string,
  event: Omit<AuditEvent, 'ts'> & { ts?: string },
): AuditEvent {
  const fullEvent: AuditEvent = {
    ...event,
    ts: event.ts ?? new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(auditLogPath), { recursive: true });
  fs.appendFileSync(auditLogPath, `${JSON.stringify(fullEvent)}\n`, 'utf8');
  return fullEvent;
}

export interface CreateInitialShiftStateParams {
  shiftId: string;
  targetRepoDir: string;
  initialMutationScore?: number;
  queue?: MutantItem[];
  budget?: Pick<OmegaSpendBudgetPolicy, 'maxRunTokens' | 'maxRunUsd'>;
  now?: Date;
}

export function createInitialShiftState(params: CreateInitialShiftStateParams): ShiftState {
  const timestamp = (params.now ?? new Date()).toISOString();
  const budget = params.budget ?? {};
  const state: ShiftState = {
    shiftId: params.shiftId,
    targetRepoDir: params.targetRepoDir,
    startedAt: timestamp,
    updatedAt: timestamp,
    scoutCompleted: false,
    metrics: {
      initialMutationScore: params.initialMutationScore ?? 0,
      currentMutationScore: params.initialMutationScore ?? 0,
      mutantsKilled: 0,
      mutantsSkipped: 0,
    },
    spend: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      usd: 0,
    },
    queue: params.queue ?? [],
  };
  if (budget.maxRunTokens !== undefined) {
    state.spend.maxRunTokens = budget.maxRunTokens;
  }
  if (budget.maxRunUsd !== undefined) {
    state.spend.maxRunUsd = budget.maxRunUsd;
  }
  return state;
}

function findMutantIndex(state: ShiftState, mutantId: string): number {
  const index = state.queue.findIndex((item) => item.id === mutantId);
  if (index === -1) {
    throw new Error(`Mutant "${mutantId}" not found in shift state "${state.shiftId}".`);
  }
  return index;
}

export function transitionMutantStatus(
  state: ShiftState,
  mutantId: string,
  nextStatus: MutantStatus,
  now: Date = new Date(),
): ShiftState {
  const index = findMutantIndex(state, mutantId);
  const current = state.queue[index];
  if (current === undefined) {
    throw new Error(`Mutant "${mutantId}" not found in shift state "${state.shiftId}".`);
  }
  const allowed = ALLOWED_TRANSITIONS[current.status];
  if (!allowed.includes(nextStatus)) {
    throw new Error(
      `Invalid transition for mutant "${mutantId}": ${current.status} -> ${nextStatus}.`,
    );
  }
  const updated: MutantItem = { ...current, status: nextStatus };
  if (nextStatus === 'in_progress') {
    updated.attempts = current.attempts + 1;
  }
  if (nextStatus === 'completed' || nextStatus === 'skipped') {
    updated.completedAt = now.toISOString();
  }
  const queue = state.queue.map((item, itemIndex) => (itemIndex === index ? updated : item));
  return { ...state, queue, updatedAt: now.toISOString() };
}

export interface SpendDelta {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  usd?: number;
}

export function recordSpend(state: ShiftState, delta: SpendDelta, now: Date = new Date()): ShiftState {
  const inputTokens = state.spend.inputTokens + (delta.inputTokens ?? 0);
  const outputTokens = state.spend.outputTokens + (delta.outputTokens ?? 0);
  const totalTokens = state.spend.totalTokens + (delta.totalTokens ?? (delta.inputTokens ?? 0) + (delta.outputTokens ?? 0));
  const usd = state.spend.usd + (delta.usd ?? 0);
  return {
    ...state,
    updatedAt: now.toISOString(),
    spend: {
      ...state.spend,
      inputTokens,
      outputTokens,
      totalTokens,
      usd,
    },
  };
}

export function isBudgetExceeded(state: ShiftState): boolean {
  const { totalTokens, usd, maxRunTokens, maxRunUsd } = state.spend;
  if (maxRunTokens !== undefined && totalTokens >= maxRunTokens) {
    return true;
  }
  if (maxRunUsd !== undefined && usd >= maxRunUsd) {
    return true;
  }
  return false;
}

export function getNextPendingMutant(state: ShiftState): MutantItem | undefined {
  return state.queue.find((item) => item.status === 'pending');
}

export interface ReconcileOnStartupParams {
  statePath: string;
  auditLogPath: string;
  rollbackTargetRepo: () => Promise<void> | void;
  now?: Date;
}

export interface ReconcileOnStartupResult {
  state: ShiftState | undefined;
  recoveredMutantIds: string[];
}

function isInterruptedStatus(status: MutantStatus): boolean {
  return status === 'in_progress' || status === 'verifying';
}

export async function reconcileOnStartup(
  params: ReconcileOnStartupParams,
): Promise<ReconcileOnStartupResult> {
  const state = loadState(params.statePath);
  if (state === undefined) {
    return { state: undefined, recoveredMutantIds: [] };
  }

  const interrupted = state.queue.filter((item) => isInterruptedStatus(item.status));
  if (interrupted.length === 0) {
    return { state, recoveredMutantIds: [] };
  }

  await params.rollbackTargetRepo();

  const now = params.now ?? new Date();
  const timestamp = now.toISOString();
  const recoveredIds = new Set(interrupted.map((item) => item.id));
  const recoveredQueue = state.queue.map((item) =>
    recoveredIds.has(item.id) ? { ...item, status: 'pending' as const } : item,
  );
  const recoveredState: ShiftState = { ...state, queue: recoveredQueue, updatedAt: timestamp };

  saveStateAtomic(params.statePath, recoveredState);

  for (const item of interrupted) {
    appendAuditEvent(params.auditLogPath, {
      agent: 'system',
      mutantId: item.id,
      event: 'crash_recovered',
      reason: `Recovered interrupted mutant in status "${item.status}"`,
      ts: timestamp,
    });
  }

  return { state: recoveredState, recoveredMutantIds: interrupted.map((item) => item.id) };
}
