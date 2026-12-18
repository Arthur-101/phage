import fs from 'node:fs';
import path from 'node:path';
import type { FileMemoryStore } from '@future-agi/omega-memory/stores';
import {
  appendAuditEvent,
  isBudgetExceeded,
  recordSpend,
  saveStateAtomic,
  transitionMutantStatus,
  type MutantItem,
  type ShiftState,
} from '../state/checkpoint.js';
import { ensureModuleBranch } from '../tools/git.js';
import {
  buildTirionTestPrompt,
  runTirionWorker,
  type RunTirionWorkerOptions,
  type TirionWorkerResult,
} from '../tools/tirion.js';

export const DEFAULT_EXCERPT_RADIUS = 15;
export const DEFAULT_TEST_TAIL_LINES = 80;
export const DEFAULT_ENGINEER_TIMEOUT_MS = 300_000;

const UNAVAILABLE_SOURCE_EXCERPT = '// Source file unavailable';
const MISSING_TEST_FILE_SNIPPET = '(New test file to be created)';
const TEST_HEAD_LINES = 20;
const MAX_MEMORY_HINTS = 3;
const MAX_MEMORY_HINT_CHARS = 280;
const MAX_FEEDBACK_CHARS = 1_200;
const MAX_TEST_SNIPPET_CHARS = 4_000;
const MEMORY_SCOPE = 'workspace';

export type EngineerWorkerInvoker = (options: RunTirionWorkerOptions) => Promise<TirionWorkerResult>;

export type EngineerBranchEnsurer = (
  targetRepoDir: string,
  branchName: string,
) => Promise<{ branch: string; created: boolean }>;

export type EngineerOptions = {
  state: ShiftState;
  mutant: MutantItem;
  statePath: string;
  auditLogPath: string;
  previousFailureFeedback?: string;
  memoryStore?: FileMemoryStore;
  reasoningEffort?: 'low' | 'medium' | 'high' | 'max';
  workerTimeoutMs?: number;
  runWorker?: EngineerWorkerInvoker;
  ensureBranch?: EngineerBranchEnsurer;
  now?: Date;
};

export type EngineerResult = {
  state: ShiftState;
  mutant: MutantItem;
  budgetBlocked: boolean;
  prompt: string;
  workerResult?: TirionWorkerResult;
  memoryHints: string[];
};

function readLinesIfExists(fullPath: string): string[] | undefined {
  if (!fs.existsSync(fullPath)) {
    return undefined;
  }
  const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function formatExcerptLine(offset: number, text: string): string {
  return `${String(offset)} | ${text}`;
}

/**
 * Renders a numbered window of the target source file around the mutant line, so the worker sees the
 * surrounding control flow without receiving the whole file.
 */
export function buildSourceExcerpt(
  repoDir: string,
  relativeFile: string,
  targetLine: number,
  radius: number = DEFAULT_EXCERPT_RADIUS,
): string {
  const lines = readLinesIfExists(path.join(repoDir, relativeFile));
  if (lines === undefined) {
    return UNAVAILABLE_SOURCE_EXCERPT;
  }
  const safeLine = Number.isFinite(targetLine) ? Math.max(1, Math.trunc(targetLine)) : 1;
  const start = Math.max(1, safeLine - Math.max(0, radius));
  const end = Math.min(lines.length, safeLine + Math.max(0, radius));
  const excerpt: string[] = [];
  for (let lineNumber = start; lineNumber <= end; lineNumber += 1) {
    excerpt.push(formatExcerptLine(lineNumber, lines[lineNumber - 1] ?? ''));
  }
  return excerpt.join('\n');
}

/**
 * Keeps the test-file context small: the whole file when short, otherwise its setup head plus its tail.
 */
export function readTestTailSnippet(
  repoDir: string,
  testFile: string,
  maxLines: number = DEFAULT_TEST_TAIL_LINES,
): string {
  const lines = readLinesIfExists(path.join(repoDir, testFile));
  if (lines === undefined) {
    return MISSING_TEST_FILE_SNIPPET;
  }
  const limit = Math.max(1, maxLines);
  if (lines.length <= limit) {
    return lines.join('\n');
  }
  const headCount = Math.min(TEST_HEAD_LINES, limit - 1);
  const tailCount = Math.max(0, limit - headCount);
  const head = lines.slice(0, headCount);
  const tail = tailCount === 0 ? [] : lines.slice(lines.length - tailCount);
  return [...head, '// ...', ...tail].join('\n');
}

/**
 * Recalls workspace memories relevant to the mutant, so prior fixes for similar mutants reach the worker.
 */
export async function queryMemoryHints(
  memoryStore: FileMemoryStore | undefined,
  targetRepoDir: string,
  mutant: MutantItem,
): Promise<string[]> {
  if (memoryStore === undefined) {
    return [];
  }
  try {
    const results = await memoryStore.search({
      text: `${mutant.file} ${mutant.mutatorName}`,
      scopes: [MEMORY_SCOPE],
      workspaceId: targetRepoDir,
      limit: MAX_MEMORY_HINTS,
    });
    return results.slice(0, MAX_MEMORY_HINTS).map((entry) => entry.record.content);
  } catch {
    return [];
  }
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function clampText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}... [truncated]`;
}

function buildExtraSections(testSnippet: string, memoryHints: readonly string[], feedback: string | undefined): string[] {
  const sections = ['', 'Existing test context:', '```', clampText(testSnippet, MAX_TEST_SNIPPET_CHARS), '```'];
  if (memoryHints.length > 0) {
    sections.push('', 'Memory hints from previous shifts:');
    for (const hint of memoryHints) {
      sections.push(`- ${clampText(hint, MAX_MEMORY_HINT_CHARS)}`);
    }
  }
  if (feedback !== undefined) {
    sections.push('', 'Previous attempt failed, address this feedback:', clampText(feedback, MAX_FEEDBACK_CHARS));
  }
  return sections;
}

function buildEngineerPrompt(params: {
  mutant: MutantItem;
  attemptNumber: number;
  targetRepoDir: string;
  sourceExcerpt: string;
  testSnippet: string;
  memoryHints: readonly string[];
  feedback: string | undefined;
}): string {
  const base = buildTirionTestPrompt({
    targetRepoDir: params.targetRepoDir,
    mutantId: params.mutant.id,
    sourceFile: params.mutant.file,
    testFile: params.mutant.testFile,
    line: params.mutant.line,
    mutatorName: params.mutant.mutatorName,
    originalCode: params.mutant.originalCode,
    mutatedCode: params.mutant.mutatedCode,
    sourceExcerpt: params.sourceExcerpt,
    attemptNumber: params.attemptNumber,
  });
  return [base, ...buildExtraSections(params.testSnippet, params.memoryHints, params.feedback)].join('\n');
}

function findMutant(state: ShiftState, mutantId: string): MutantItem {
  const found = state.queue.find((item) => item.id === mutantId);
  if (found === undefined) {
    throw new Error(`Mutant "${mutantId}" not found in shift state "${state.shiftId}".`);
  }
  return found;
}

type WorkerDispatch = {
  prompt: string;
  memoryHints: string[];
  workerResult: TirionWorkerResult;
};

async function dispatchWorker(
  options: EngineerOptions,
  startedState: ShiftState,
): Promise<WorkerDispatch> {
  const { mutant } = options;
  const memoryHints = await queryMemoryHints(options.memoryStore, startedState.targetRepoDir, mutant);
  const prompt = buildEngineerPrompt({
    mutant,
    attemptNumber: findMutant(startedState, mutant.id).attempts,
    targetRepoDir: startedState.targetRepoDir,
    sourceExcerpt: buildSourceExcerpt(startedState.targetRepoDir, mutant.file, mutant.line),
    testSnippet: readTestTailSnippet(startedState.targetRepoDir, mutant.testFile),
    memoryHints,
    feedback: nonEmpty(options.previousFailureFeedback),
  });
  const workerOptions: RunTirionWorkerOptions = {
    targetRepoDir: startedState.targetRepoDir,
    prompt,
    allowedTestFiles: [mutant.testFile],
  };
  if (options.reasoningEffort !== undefined) {
    workerOptions.reasoningEffort = options.reasoningEffort;
  }
  const timeoutMs = options.workerTimeoutMs ?? DEFAULT_ENGINEER_TIMEOUT_MS;
  workerOptions.timeoutMs = timeoutMs;
  const workerResult = await (options.runWorker ?? runTirionWorker)(workerOptions);
  return { prompt, memoryHints, workerResult };
}

function logSubmission(
  auditLogPath: string,
  mutantId: string,
  workerResult: TirionWorkerResult,
  timestamp: string,
): void {
  if (workerResult.success) {
    appendAuditEvent(auditLogPath, {
      agent: 'engineer',
      mutantId,
      event: 'engineer_submitted',
      ts: timestamp,
    });
    return;
  }
  appendAuditEvent(auditLogPath, {
    agent: 'engineer',
    mutantId,
    event: 'engineer_worker_failed',
    reason: workerResult.failureReason ?? 'Tirion worker reported failure',
    ts: timestamp,
  });
}

export async function runEngineer(options: EngineerOptions): Promise<EngineerResult> {
  if (isBudgetExceeded(options.state)) {
    return {
      state: options.state,
      mutant: options.mutant,
      budgetBlocked: true,
      prompt: '',
      memoryHints: [],
    };
  }

  const now = options.now ?? new Date();
  const timestamp = now.toISOString();
  const startedState = transitionMutantStatus(options.state, options.mutant.id, 'in_progress', now);
  const activeMutant = findMutant(startedState, options.mutant.id);

  saveStateAtomic(options.statePath, startedState);
  appendAuditEvent(options.auditLogPath, {
    agent: 'engineer',
    mutantId: options.mutant.id,
    event: 'mutant_started',
    details: {
      attempt: activeMutant.attempts,
      branch: options.mutant.branch,
      testFile: options.mutant.testFile,
    },
    ts: timestamp,
  });

  const ensureBranch = options.ensureBranch ?? ensureModuleBranch;
  await ensureBranch(startedState.targetRepoDir, options.mutant.branch);

  const { prompt, memoryHints, workerResult } = await dispatchWorker(options, startedState);
  const spentState = recordSpend(startedState, workerResult.usage ?? {}, now);
  const verifyingState = transitionMutantStatus(spentState, options.mutant.id, 'verifying', now);
  const verifyingMutant = findMutant(verifyingState, options.mutant.id);

  saveStateAtomic(options.statePath, verifyingState);
  logSubmission(options.auditLogPath, options.mutant.id, workerResult, timestamp);

  return {
    state: verifyingState,
    mutant: verifyingMutant,
    budgetBlocked: false,
    prompt,
    workerResult,
    memoryHints,
  };
}