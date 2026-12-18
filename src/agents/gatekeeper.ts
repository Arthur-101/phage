import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { FileMemoryStore } from '@future-agi/omega-memory/stores';
import {
  MAX_ATTEMPTS_PER_MUTANT,
  appendAuditEvent,
  isBudgetExceeded,
  saveStateAtomic,
  transitionMutantStatus,
  type MutantItem,
  type ShiftState,
} from '../state/checkpoint.js';
import { commitTestChanges, getChangedFiles, resetTargetWorkspace } from '../tools/git.js';
import {
  verifySonarQualityGate,
  type QualityGateVerificationResult,
  type SonarConfig,
  type VerifyQualityGateOptions,
} from '../tools/sonarqube.js';
import {
  verifySingleMutantKilled,
  type ParsedMutant,
  type StrykerReportSummary,
} from '../tools/stryker.js';
import { isAllowedTestFile, type TirionWorkerResult } from '../tools/tirion.js';

export const DEFAULT_FLAKE_RUNS = 3;
export const DEFAULT_TEST_COMMAND_TIMEOUT_MS = 120_000;

const JEST_BIN_RELATIVE = path.join('node_modules', 'jest', 'bin', 'jest.js');
const VITEST_BIN_RELATIVE = path.join('node_modules', 'vitest', 'vitest.mjs');
const COMMAND_MAX_BUFFER_BYTES = 20 * 1024 * 1024;
const DETAIL_OUTPUT_LIMIT = 400;
const MAX_MUTATION_SCORE = 100;

export type GatekeeperCommandRunner = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string | undefined>; shell: boolean; timeoutMs: number },
) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export type CommandSpec = { command: string; args: readonly string[]; shell?: boolean };

export type GatekeeperTestConfig = {
  command?: string;
  args?: readonly string[];
  shell?: boolean;
  lintCommand?: CommandSpec;
  typecheckCommand?: CommandSpec;
  flakeRuns?: number;
  timeoutMs?: number;
  scopeStrykerToTestFile?: boolean;
};

export type GatekeeperFailureStage = 'scope' | 'flake' | 'kill' | 'lint' | 'sonar';

export type GatekeeperOutcome = 'accepted' | 'retry' | 'skipped';

export type GatekeeperKillVerifier = (
  options: Parameters<typeof verifySingleMutantKilled>[0],
) => Promise<{ killed: boolean; remainingMutants: ParsedMutant[]; summary: StrykerReportSummary }>;

export type GatekeeperSonarVerifier = (
  config: SonarConfig,
  options?: VerifyQualityGateOptions,
) => Promise<QualityGateVerificationResult>;

export type GatekeeperOptions = {
  state: ShiftState;
  mutant: MutantItem;
  workerResult: TirionWorkerResult;
  statePath: string;
  auditLogPath: string;
  baselineValidMutants?: number;
  baselineDetectedMutants?: number;
  sonarConfig?: SonarConfig;
  sonarBranch?: string;
  baselineOpenIssues?: number;
  testConfig?: GatekeeperTestConfig;
  memoryStore?: FileMemoryStore;
  runCommand?: GatekeeperCommandRunner;
  verifyMutantKilled?: GatekeeperKillVerifier;
  verifySonar?: GatekeeperSonarVerifier;
  commitChanges?: typeof commitTestChanges;
  resetWorkspace?: typeof resetTargetWorkspace;
  getChanged?: typeof getChangedFiles;
  now?: Date;
};

export type GatekeeperResult = {
  state: ShiftState;
  mutant: MutantItem;
  outcome: GatekeeperOutcome;
  gateFailed?: GatekeeperFailureStage;
  failureReason?: string;
  commitHash?: string;
};

type GateCheck = { failed: false } | { failed: true; stage: GatekeeperFailureStage; reason: string };

const PASSED: GateCheck = { failed: false };

function failed(stage: GatekeeperFailureStage, reason: string): GateCheck {
  return { failed: true, stage, reason };
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Picks the test runner to use for the target repository: an explicit override first, then a
 * repo-local Jest or Vitest binary, and finally `npm test`.
 */
export function resolveTestCommand(
  targetRepoDir: string,
  testFile: string,
  testConfig?: GatekeeperTestConfig,
): CommandSpec {
  if (testConfig?.command !== undefined) {
    const spec: CommandSpec = { command: testConfig.command, args: testConfig.args ?? [] };
    if (testConfig.shell !== undefined) {
      spec.shell = testConfig.shell;
    }
    return spec;
  }
  const jestBin = path.join(targetRepoDir, JEST_BIN_RELATIVE);
  if (fs.existsSync(jestBin)) {
    return { command: process.execPath, args: [jestBin, '--runInBand', testFile], shell: false };
  }
  const vitestBin = path.join(targetRepoDir, VITEST_BIN_RELATIVE);
  if (fs.existsSync(vitestBin)) {
    return { command: process.execPath, args: [vitestBin, 'run', testFile], shell: false };
  }
  const windows = process.platform === 'win32';
  return { command: windows ? 'npm.cmd' : 'npm', args: ['test'], shell: windows };
}

const execFileRunner: GatekeeperCommandRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      {
        cwd: options.cwd,
        env: options.env,
        shell: options.shell,
        timeout: options.timeoutMs,
        maxBuffer: COMMAND_MAX_BUFFER_BYTES,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout, stderr, exitCode: 0 });
          return;
        }
        const code = (error as { code?: number | string }).code;
        if (typeof code === 'number') {
          resolve({ stdout, stderr, exitCode: code });
          return;
        }
        reject(error instanceof Error ? error : new Error('Command failed'));
      },
    );
  });

type CommandOutcome = { ok: true } | { ok: false; detail: string };

function trimDetail(value: string): string {
  const collapsed = value.replace(/\s+/g, ' ').trim();
  return collapsed.length > DETAIL_OUTPUT_LIMIT
    ? `${collapsed.slice(0, DETAIL_OUTPUT_LIMIT)}...`
    : collapsed;
}

async function runCommandOnce(
  spec: CommandSpec,
  targetRepoDir: string,
  timeoutMs: number,
  runner: GatekeeperCommandRunner,
): Promise<CommandOutcome> {
  try {
    const result = await runner(spec.command, spec.args, {
      cwd: targetRepoDir,
      env: { ...process.env, TZ: 'UTC' },
      shell: spec.shell ?? false,
      timeoutMs,
    });
    if (result.exitCode !== 0) {
      const detail = trimDetail([result.stderr, result.stdout].filter(Boolean).join(' '));
      return { ok: false, detail: `exit code ${String(result.exitCode)}: ${detail}` };
    }
    return { ok: true };
  } catch (error: unknown) {
    return { ok: false, detail: errorMessageOf(error) };
  }
}

async function checkScope(options: GatekeeperOptions, targetRepoDir: string): Promise<GateCheck> {
  const { workerResult, mutant } = options;
  if (!workerResult.success) {
    const reason = workerResult.failureReason ?? 'unknown reason';
    return failed('scope', `Tirion worker did not succeed: ${reason}`);
  }
  if (workerResult.unauthorizedFiles.length > 0) {
    return failed('scope', `Tirion worker touched unauthorized files: ${workerResult.unauthorizedFiles.join(', ')}`);
  }
  if (workerResult.changedFiles.length === 0) {
    return failed('scope', 'Tirion worker reported no changed files.');
  }
  const getChanged = options.getChanged ?? getChangedFiles;
  let liveChanges: string[];
  try {
    liveChanges = await getChanged(targetRepoDir);
  } catch (error: unknown) {
    return failed('scope', `Failed to inspect workspace changes: ${errorMessageOf(error)}`);
  }
  if (liveChanges.length === 0) {
    return failed('scope', 'No uncommitted changes found in the target workspace.');
  }
  const stray = liveChanges.filter((file) => !isAllowedTestFile(file, [mutant.testFile]));
  if (stray.length > 0) {
    return failed('scope', `Unauthorized files changed in the workspace: ${stray.join(', ')}`);
  }
  return PASSED;
}

async function checkFlake(options: GatekeeperOptions, targetRepoDir: string): Promise<GateCheck> {
  const config = options.testConfig;
  const flakeRuns = Math.max(1, config?.flakeRuns ?? DEFAULT_FLAKE_RUNS);
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TEST_COMMAND_TIMEOUT_MS;
  const spec = resolveTestCommand(targetRepoDir, options.mutant.testFile, config);
  const runner = options.runCommand ?? execFileRunner;
  for (let runIndex = 1; runIndex <= flakeRuns; runIndex += 1) {
    const outcome = await runCommandOnce(spec, targetRepoDir, timeoutMs, runner);
    if (!outcome.ok) {
      return failed('flake', `Test run ${String(runIndex)}/${String(flakeRuns)} failed with ${outcome.detail}`);
    }
  }
  return PASSED;
}

async function checkKill(options: GatekeeperOptions, targetRepoDir: string): Promise<GateCheck> {
  const { mutant } = options;
  const verify = options.verifyMutantKilled ?? verifySingleMutantKilled;
  try {
    const result = await verify({
      targetRepoDir,
      file: mutant.file,
      line: mutant.line,
      mutantId: mutant.id,
      mutatorName: mutant.mutatorName,
      ...(options.testConfig?.scopeStrykerToTestFile === true ? { testFiles: [mutant.testFile] } : {}),
    });
    if (!result.killed) {
      return failed(
        'kill',
        `Mutant ${mutant.id} survived the new tests (${String(result.remainingMutants.length)} remaining).`,
      );
    }
    return PASSED;
  } catch (error: unknown) {
    return failed('kill', `Mutation verification failed: ${errorMessageOf(error)}`);
  }
}

async function checkCommand(
  label: string,
  spec: CommandSpec | undefined,
  timeoutMs: number,
  targetRepoDir: string,
  runner: GatekeeperCommandRunner,
): Promise<GateCheck> {
  if (spec === undefined) {
    return PASSED;
  }
  const outcome = await runCommandOnce(spec, targetRepoDir, timeoutMs, runner);
  if (!outcome.ok) {
    return failed('lint', `${label} failed with ${outcome.detail}`);
  }
  return PASSED;
}

async function checkStatic(
  options: GatekeeperOptions,
  targetRepoDir: string,
): Promise<GateCheck> {
  const config = options.testConfig;
  const timeoutMs = config?.timeoutMs ?? DEFAULT_TEST_COMMAND_TIMEOUT_MS;
  const runner = options.runCommand ?? execFileRunner;
  const lintCheck = await checkCommand('Lint', config?.lintCommand, timeoutMs, targetRepoDir, runner);
  if (lintCheck.failed) {
    return lintCheck;
  }
  return checkCommand('Typecheck', config?.typecheckCommand, timeoutMs, targetRepoDir, runner);
}

async function checkSonar(options: GatekeeperOptions): Promise<GateCheck> {
  const { sonarConfig } = options;
  if (sonarConfig === undefined) {
    return PASSED;
  }
  const verify = options.verifySonar ?? verifySonarQualityGate;
  const verifyOptions: VerifyQualityGateOptions = {};
  if (options.sonarBranch !== undefined) {
    verifyOptions.branch = options.sonarBranch;
  }
  if (options.baselineOpenIssues !== undefined) {
    verifyOptions.baselineOpenIssues = options.baselineOpenIssues;
  }
  try {
    const result = await verify(sonarConfig, verifyOptions);
    if (!result.passed) {
      return failed('sonar', result.blockingReasons.join('; '));
    }
    return PASSED;
  } catch (error: unknown) {
    return failed('sonar', `SonarQube verification failed: ${errorMessageOf(error)}`);
  }
}

type GateEvaluator = (options: GatekeeperOptions, targetRepoDir: string) => Promise<GateCheck>;

async function evaluateGates(options: GatekeeperOptions, targetRepoDir: string): Promise<GateCheck> {
  const evaluators: readonly GateEvaluator[] = [
    checkScope,
    checkFlake,
    checkKill,
    checkStatic,
    (gateOptions) => checkSonar(gateOptions),
  ];
  for (const evaluate of evaluators) {
    const gate = await evaluate(options, targetRepoDir);
    if (gate.failed) {
      return gate;
    }
  }
  return PASSED;
}

function findMutant(state: ShiftState, mutantId: string): MutantItem {
  const found = state.queue.find((item) => item.id === mutantId);
  if (found === undefined) {
    throw new Error(`Mutant "${mutantId}" not found in shift state "${state.shiftId}".`);
  }
  return found;
}

function computeCurrentMutationScore(params: {
  baselineValidMutants: number | undefined;
  baselineDetectedMutants: number | undefined;
  mutantsKilled: number;
  initialMutationScore: number;
  queueSize: number;
}): number {
  const baselineValid = params.baselineValidMutants ?? 0;
  if (baselineValid > 0) {
    const detected = (params.baselineDetectedMutants ?? 0) + params.mutantsKilled;
    return Math.min(MAX_MUTATION_SCORE, Number(((detected / baselineValid) * 100).toFixed(2)));
  }
  // Without a baseline every kill is measured against the queue the shift planned to close.
  const planned = Math.max(1, params.queueSize);
  const progress = Math.min(MAX_MUTATION_SCORE, (params.mutantsKilled / planned) * MAX_MUTATION_SCORE);
  return Math.min(MAX_MUTATION_SCORE, Number(Math.max(params.initialMutationScore, progress).toFixed(2)));
}

async function remember(
  store: FileMemoryStore | undefined,
  record: { kind: 'procedural' | 'episodic'; workspaceId: string; content: string; tags: string[]; importance: number },
): Promise<void> {
  if (store === undefined) {
    return;
  }
  try {
    await store.put({ ...record, scope: 'workspace' });
  } catch {
    return;
  }
}

function buildKilledMemory(options: GatekeeperOptions, commitHash: string): string {
  const { mutant } = options;
  return `Killed ${mutant.mutatorName} mutant ${mutant.id} in ${mutant.file} at line ${String(mutant.line)} by extending ${mutant.testFile} (commit ${commitHash}).`;
}

function buildFailureMemory(options: GatekeeperOptions, stage: GatekeeperFailureStage, reason: string): string {
  const { mutant } = options;
  return `Gate "${stage}" rejected ${mutant.mutatorName} mutant ${mutant.id} in ${mutant.file} at line ${String(mutant.line)}: ${reason}`;
}

type SuccessContext = {
  options: GatekeeperOptions;
  now: Date;
  timestamp: string;
};

async function applySuccess(context: SuccessContext): Promise<GatekeeperResult> {
  const { options, now, timestamp } = context;
  const { state, mutant, workerResult } = options;
  const targetRepoDir = state.targetRepoDir;
  const commit = options.commitChanges ?? commitTestChanges;
  const message = `test(phage): kill ${mutant.id} (${mutant.mutatorName})`;
  const { commitHash } = await commit(targetRepoDir, message, workerResult.changedFiles);

  const completedState = transitionMutantStatus(state, mutant.id, 'completed', now);
  const mutantsKilled = completedState.metrics.mutantsKilled + 1;
  const currentMutationScore = computeCurrentMutationScore({
    baselineValidMutants: options.baselineValidMutants,
    baselineDetectedMutants: options.baselineDetectedMutants,
    mutantsKilled,
    initialMutationScore: completedState.metrics.initialMutationScore,
    queueSize: completedState.queue.length,
  });
  const nextState: ShiftState = {
    ...completedState,
    metrics: { ...completedState.metrics, mutantsKilled, currentMutationScore },
  };

  saveStateAtomic(options.statePath, nextState);
  appendAuditEvent(options.auditLogPath, {
    agent: 'gatekeeper',
    mutantId: mutant.id,
    event: 'mutant_killed',
    details: {
      commitHash,
      branch: mutant.branch,
      file: mutant.file,
      line: mutant.line,
      mutatorName: mutant.mutatorName,
      attempt: mutant.attempts,
    },
    ts: timestamp,
  });

  await remember(options.memoryStore, {
    kind: 'procedural',
    workspaceId: targetRepoDir,
    content: buildKilledMemory(options, commitHash),
    tags: ['killed', mutant.mutatorName],
    importance: 0.7,
  });

  return {
    state: nextState,
    mutant: findMutant(nextState, mutant.id),
    outcome: 'accepted',
    commitHash,
  };
}

function applySkipReason(state: ShiftState, mutantId: string, reason: string): ShiftState {
  const queue = state.queue.map((item) =>
    item.id === mutantId ? { ...item, skipReason: reason } : item,
  );
  return { ...state, queue };
}

function applySkippedMetrics(state: ShiftState): ShiftState {
  return {
    ...state,
    metrics: { ...state.metrics, mutantsSkipped: state.metrics.mutantsSkipped + 1 },
  };
}

function retryOrSkip(context: SuccessContext): boolean {
  const { options } = context;
  const attempts = options.mutant.attempts;
  return attempts < MAX_ATTEMPTS_PER_MUTANT && !isBudgetExceeded(options.state);
}

function recordRetry(
  context: SuccessContext,
  failure: GateCheck & { failed: true },
): GatekeeperResult {
  const { options, now, timestamp } = context;
  const retryState = transitionMutantStatus(options.state, options.mutant.id, 'pending', now);
  saveStateAtomic(options.statePath, retryState);
  appendAuditEvent(options.auditLogPath, {
    agent: 'gatekeeper',
    mutantId: options.mutant.id,
    event: 'mutant_retry',
    reason: failure.reason,
    details: { gateFailed: failure.stage, attempt: options.mutant.attempts },
    ts: timestamp,
  });
  return {
    state: retryState,
    mutant: findMutant(retryState, options.mutant.id),
    outcome: 'retry',
    gateFailed: failure.stage,
    failureReason: failure.reason,
  };
}

function recordSkip(
  context: SuccessContext,
  failure: GateCheck & { failed: true },
): GatekeeperResult {
  const { options, now, timestamp } = context;
  const skipped = transitionMutantStatus(options.state, options.mutant.id, 'skipped', now);
  const nextState = applySkippedMetrics(applySkipReason(skipped, options.mutant.id, failure.reason));
  saveStateAtomic(options.statePath, nextState);
  appendAuditEvent(options.auditLogPath, {
    agent: 'gatekeeper',
    mutantId: options.mutant.id,
    event: 'mutant_skipped',
    reason: failure.reason,
    details: { gateFailed: failure.stage, attempt: options.mutant.attempts },
    ts: timestamp,
  });
  return {
    state: nextState,
    mutant: findMutant(nextState, options.mutant.id),
    outcome: 'skipped',
    gateFailed: failure.stage,
    failureReason: failure.reason,
  };
}

async function applyFailure(
  context: SuccessContext,
  failure: GateCheck & { failed: true },
): Promise<GatekeeperResult> {
  const { options } = context;
  const reset = options.resetWorkspace ?? resetTargetWorkspace;
  await reset(options.state.targetRepoDir);
  await remember(options.memoryStore, {
    kind: 'episodic',
    workspaceId: options.state.targetRepoDir,
    content: buildFailureMemory(options, failure.stage, failure.reason),
    tags: ['failed', failure.stage, options.mutant.mutatorName],
    importance: 0.8,
  });
  return retryOrSkip(context) ? recordRetry(context, failure) : recordSkip(context, failure);
}

export async function runGatekeeper(options: GatekeeperOptions): Promise<GatekeeperResult> {
  const now = options.now ?? new Date();
  const context: SuccessContext = { options, now, timestamp: now.toISOString() };
  const gate = await evaluateGates(options, options.state.targetRepoDir);
  if (gate.failed) {
    return applyFailure(context, gate);
  }
  return applySuccess(context);
}