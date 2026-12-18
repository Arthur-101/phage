import fs from 'node:fs';
import path from 'node:path';
import { agent, createOmega, tool } from '@future-agi/omega-sdk';
import {
  decisionStep,
  defineWorkflow,
  inputStep,
  outputStep,
  toolStep,
  workflowEdge,
  type JsonObject as OmegaJsonObject,
  type JsonValue as OmegaJsonValue,
  type OmegaSpendBudgetPolicy,
} from '@future-agi/omega-core';
import { FileMemoryStore } from '@future-agi/omega-memory/stores';
import {
  DEFAULT_AUDIT_LOG_PATH,
  DEFAULT_STATE_PATH,
  appendAuditEvent,
  createInitialShiftState,
  isBudgetExceeded,
  loadState,
  reconcileOnStartup,
  saveStateAtomic,
  type AuditEvent,
  type MutantItem,
  type ShiftState,
} from './state/checkpoint.js';
import { resetTargetWorkspace } from './tools/git.js';
import {
  isProviderQuotaError,
  rotateTirionAuthKey,
  type RotateTirionAuthKeyOptions,
} from './tools/tirion.js';
import type { SonarConfig } from './tools/sonarqube.js';
import { runScout, type ScoutOptions, type ScoutResult } from './agents/scout.js';
import { runEngineer, type EngineerOptions, type EngineerResult } from './agents/engineer.js';
import {
  runGatekeeper,
  type GatekeeperOptions,
  type GatekeeperResult,
  type GatekeeperTestConfig,
} from './agents/gatekeeper.js';
import {
  DEFAULT_HTML_REPORT_PATH,
  DEFAULT_MD_REPORT_PATH,
  generateMorningReport,
  loadAuditEvents,
  type GenerateMorningReportOptions,
  type GenerateMorningReportResult,
} from './agents/reporter.js';

export const DEFAULT_MAX_DURATION_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_MEMORY_PATH = 'runs/omega-memory.json';
export const DEFAULT_MAX_CONSECUTIVE_INFRA_FAILURES = 3;

const UNBOUNDED_MUTANT_COUNT = Number.POSITIVE_INFINITY;

export type ShiftCommand = 'start' | 'resume' | 'report';

export type NightShiftStopReason =
  | 'completed'
  | 'empty_queue'
  | 'max_mutants'
  | 'time_cutoff'
  | 'budget_exceeded'
  | 'circuit_breaker'
  | 'aborted'
  | 'report_only';

export type RunNightShiftOptions = {
  mode: ShiftCommand;
  shiftId?: string;
  targetRepoDir: string;
  statePath?: string;
  auditLogPath?: string;
  htmlReportPath?: string;
  mdReportPath?: string;
  memoryStorePath?: string;
  sonarConfig?: SonarConfig;
  sonarBranch?: string;
  targetFiles?: readonly string[];
  maxFiles?: number;
  maxMutantsPerFile?: number;
  maxTotalMutants?: number;
  maxMutantsToProcess?: number;
  maxDurationMs?: number;
  maxConsecutiveInfraFailures?: number;
  budget?: Pick<OmegaSpendBudgetPolicy, 'maxRunTokens' | 'maxRunUsd'>;
  reasoningEffort?: 'low' | 'medium' | 'high' | 'max';
  workerTimeoutMs?: number;
  tirionApiKeys?: readonly string[];
  tirionProviderProfile?: string;
  testConfig?: GatekeeperTestConfig;
  signal?: AbortSignal;
  now?: () => Date;
  runScoutFn?: (opts: ScoutOptions) => Promise<ScoutResult>;
  runEngineerFn?: (opts: EngineerOptions) => Promise<EngineerResult>;
  runGatekeeperFn?: (opts: GatekeeperOptions) => Promise<GatekeeperResult>;
  generateReportFn?: (opts: GenerateMorningReportOptions) => GenerateMorningReportResult;
  reconcileFn?: typeof reconcileOnStartup;
  rollbackTargetFn?: (dir: string) => Promise<void>;
  rotateTirionKeyFn?: (opts: RotateTirionAuthKeyOptions) => Promise<void>;
};

export type RunNightShiftResult = {
  stopReason: NightShiftStopReason;
  state: ShiftState;
  report: GenerateMorningReportResult;
  processedCycles: number;
  recoveredMutantIds: string[];
  workflowTraceIds: string[];
};

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function npmCommand(): string {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

/**
 * Derives lint and typecheck commands from the target repo's own package scripts, so the gatekeeper
 * runs the project's real gates instead of invented ones.
 */
export function detectRepoTestConfig(targetRepoDir: string): GatekeeperTestConfig {
  const packagePath = path.join(targetRepoDir, 'package.json');
  if (!fs.existsSync(packagePath)) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  } catch {
    return {};
  }
  if (!isRecord(parsed) || !isRecord(parsed['scripts'])) {
    return {};
  }
  const scripts = parsed['scripts'];
  const shell = process.platform === 'win32';
  const config: GatekeeperTestConfig = {};
  if (typeof scripts['lint'] === 'string') {
    config.lintCommand = { command: npmCommand(), args: ['run', 'lint'], shell };
  }
  const typecheckScript =
    typeof scripts['typecheck'] === 'string'
      ? 'typecheck'
      : typeof scripts['test:types'] === 'string'
        ? 'test:types'
        : undefined;
  if (typecheckScript !== undefined) {
    config.typecheckCommand = { command: npmCommand(), args: ['run', typecheckScript], shell };
  }
  return config;
}

function numericDetail(details: Record<string, unknown> | undefined, key: string): number | undefined {
  if (details === undefined) {
    return undefined;
  }
  const value = details[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export type ShiftBaseline = {
  baselineValidMutants?: number;
  baselineDetectedMutants?: number;
};

/**
 * Recovers the Scout baselines from the audit log so a resumed shift keeps measuring against the same
 * denominator the original run committed to.
 */
export function extractBaselineFromAuditEvents(events: readonly AuditEvent[]): ShiftBaseline {
  const scoutEvent = events.find((event) => event.event === 'scout_completed');
  const details = scoutEvent?.details;
  const baseline: ShiftBaseline = {};
  const valid = numericDetail(details, 'baselineValidMutants');
  const detected = numericDetail(details, 'baselineDetectedMutants');
  if (valid !== undefined) {
    baseline.baselineValidMutants = valid;
  }
  if (detected !== undefined) {
    baseline.baselineDetectedMutants = detected;
  }
  return baseline;
}

export type PhageWorkflowHandlers = {
  onScout?: (input: unknown) => Promise<OmegaJsonValue> | OmegaJsonValue;
  onEngineer?: (input: unknown) => Promise<OmegaJsonValue> | OmegaJsonValue;
  onGatekeeper?: (input: unknown) => Promise<OmegaJsonValue> | OmegaJsonValue;
  onReporter?: (input: unknown) => Promise<OmegaJsonValue> | OmegaJsonValue;
};

export type PhageOmegaRuntimeParams = {
  targetRepoDir: string;
  memoryStorePath: string;
  budget?: Pick<OmegaSpendBudgetPolicy, 'maxRunTokens' | 'maxRunUsd'>;
  handlers?: PhageWorkflowHandlers;
};

export type PhageOmegaRuntime = {
  app: ReturnType<typeof createOmega>;
  memoryStore: FileMemoryStore;
  workflows: Record<'scout' | 'mutantCycle' | 'reporter', ReturnType<typeof defineWorkflow>>;
};

const RUNTIME_INPUT_SCHEMA = {
  type: 'object',
  properties: { mutantId: { type: 'string' }, command: { type: 'string' } },
  additionalProperties: true,
};

const HANDOFF_ORDER = ['scout', 'engineer', 'gatekeeper', 'reporter'] as const;

function buildStageAgents(targetRepoDir: string): ReturnType<typeof agent>[] {
  return HANDOFF_ORDER.map((stage, index) => {
    const next = HANDOFF_ORDER[index + 1];
    return agent({
      id: `phage-${stage}`,
      name: `Phage ${stage}`,
      instructions: `You are the Phage ${stage} agent working in ${targetRepoDir}.`,
      handoffs: next === undefined ? [] : [`phage-${next}`],
    });
  });
}

function stageToolPayload(toolName: string, targetRepoDir: string, input: unknown): OmegaJsonObject {
  const mutantId = isRecord(input) && typeof input['mutantId'] === 'string' ? input['mutantId'] : '';
  return { tool: toolName, targetRepoDir, mutantId };
}

function buildStageTools(targetRepoDir: string, handlers: PhageWorkflowHandlers = {}) {
  const make = (
    name: string,
    description: string,
    handler?: (input: unknown) => Promise<OmegaJsonValue> | OmegaJsonValue,
  ) =>
    tool({
      name,
      description,
      inputSchema: RUNTIME_INPUT_SCHEMA,
      execute: async (input: unknown): Promise<OmegaJsonValue> =>
        handler === undefined ? stageToolPayload(name, targetRepoDir, input) : await handler(input),
    });
  return {
    scout: make('phage_scout', 'Discover and rank the weakest target files for the shift.', handlers.onScout),
    engineer: make('phage_engineer', 'Strengthen the target test file so one surviving mutant dies.', handlers.onEngineer),
    gatekeeper: make('phage_gatekeeper', 'Verify flake, kill, lint and the quality gate before commit.', handlers.onGatekeeper),
    reporter: make('phage_reporter', 'Render the morning report for the shift.', handlers.onReporter),
  };
}

/**
 * Builds the Omega app: the four Phage tools, the four agents in the scout -> engineer ->
 * gatekeeper -> reporter handoff chain, shared file-backed memory, and the three workflows.
 */
export function buildPhageOmegaRuntime(params: PhageOmegaRuntimeParams): PhageOmegaRuntime {
  const memoryStore = new FileMemoryStore(params.memoryStorePath, { encryption: false });
  const tools = buildStageTools(params.targetRepoDir, params.handlers);
  const appOptions = {
    agents: buildStageAgents(params.targetRepoDir),
    tools: [tools.scout, tools.engineer, tools.gatekeeper, tools.reporter],
    memory: memoryStore,
    ...(params.budget === undefined ? {} : { spendBudget: params.budget }),
  };
  const app = createOmega(appOptions);

  const scoutWorkflow = defineWorkflow({
    id: 'phage-scout',
    name: 'Phage scout',
    steps: [
      inputStep('shiftInput'),
      toolStep('scoutTool', tools.scout, { inputFrom: 'input' }),
      outputStep('scoutOutput'),
    ],
  });
  const mutantCycleWorkflow = defineWorkflow({
    id: 'phage-mutant-cycle',
    name: 'Phage mutant cycle',
    steps: [
      inputStep('cycleInput'),
      toolStep('engineerTool', tools.engineer, { inputFrom: 'input' }),
      decisionStep('engineerDecision'),
      toolStep('gatekeeperTool', tools.gatekeeper, {
        inputFrom: 'nodes.engineerTool.content',
        failOnError: false,
      }),
      outputStep('cycleOutput'),
    ],
    edges: [
      workflowEdge('cycleInput', 'engineerTool'),
      workflowEdge('engineerTool', 'engineerDecision'),
      workflowEdge('engineerDecision', 'gatekeeperTool', {
        condition: { path: 'output.content.proceedToGatekeeper', equals: true },
      }),
      workflowEdge('engineerDecision', 'cycleOutput', { kind: 'fallback' }),
      workflowEdge('gatekeeperTool', 'cycleOutput'),
    ],
  });
  const reporterWorkflow = defineWorkflow({
    id: 'phage-reporter',
    name: 'Phage reporter',
    steps: [
      inputStep('reportInput'),
      toolStep('reporterTool', tools.reporter, { inputFrom: 'input' }),
      outputStep('reportOutput'),
    ],
  });

  return { app, memoryStore, workflows: { scout: scoutWorkflow, mutantCycle: mutantCycleWorkflow, reporter: reporterWorkflow } };
}

type ResolvedDeps = {
  now: () => Date;
  runScout: (opts: ScoutOptions) => Promise<ScoutResult>;
  runEngineer: (opts: EngineerOptions) => Promise<EngineerResult>;
  runGatekeeper: (opts: GatekeeperOptions) => Promise<GatekeeperResult>;
  generateReport: (opts: GenerateMorningReportOptions) => GenerateMorningReportResult;
  reconcile: typeof reconcileOnStartup;
  rollback: (dir: string) => Promise<void>;
  rotateTirionKey: (opts: RotateTirionAuthKeyOptions) => Promise<void>;
};

function resolveDeps(options: RunNightShiftOptions): ResolvedDeps {
  return {
    now: options.now ?? (() => new Date()),
    runScout: options.runScoutFn ?? runScout,
    runEngineer: options.runEngineerFn ?? runEngineer,
    runGatekeeper: options.runGatekeeperFn ?? runGatekeeper,
    generateReport: options.generateReportFn ?? generateMorningReport,
    reconcile: options.reconcileFn ?? reconcileOnStartup,
    rollback: options.rollbackTargetFn ?? resetTargetWorkspace,
    rotateTirionKey: options.rotateTirionKeyFn ?? rotateTirionAuthKey,
  };
}

type ResolvedPaths = {
  statePath: string;
  auditLogPath: string;
  htmlReportPath: string;
  mdReportPath: string;
  memoryStorePath: string;
};

function resolvePaths(options: RunNightShiftOptions): ResolvedPaths {
  return {
    statePath: options.statePath ?? DEFAULT_STATE_PATH,
    auditLogPath: options.auditLogPath ?? DEFAULT_AUDIT_LOG_PATH,
    htmlReportPath: options.htmlReportPath ?? DEFAULT_HTML_REPORT_PATH,
    mdReportPath: options.mdReportPath ?? DEFAULT_MD_REPORT_PATH,
    memoryStorePath: options.memoryStorePath ?? DEFAULT_MEMORY_PATH,
  };
}

function readAuditEventsQuietly(auditLogPath: string): AuditEvent[] {
  try {
    return loadAuditEvents(auditLogPath);
  } catch {
    return [];
  }
}

function logEvent(
  paths: ResolvedPaths,
  agentName: AuditEvent['agent'],
  event: string,
  payload: { mutantId?: string; reason?: string; details?: Record<string, unknown> },
  now: Date,
): void {
  appendAuditEvent(paths.auditLogPath, {
    agent: agentName,
    event,
    ...(payload.mutantId === undefined ? {} : { mutantId: payload.mutantId }),
    ...(payload.reason === undefined ? {} : { reason: payload.reason }),
    ...(payload.details === undefined ? {} : { details: payload.details }),
    ts: now.toISOString(),
  });
}

function renderReport(
  deps: ResolvedDeps,
  paths: ResolvedPaths,
  state: ShiftState,
): GenerateMorningReportResult {
  return deps.generateReport({
    state,
    auditEvents: readAuditEventsQuietly(paths.auditLogPath),
    htmlPath: paths.htmlReportPath,
    mdPath: paths.mdReportPath,
    now: deps.now(),
  });
}

function requireState(statePath: string): ShiftState {
  const state = loadState(statePath);
  if (state === undefined) {
    throw new Error(
      `No shift state found at "${statePath}". Run "shift:start" before resuming or reporting.`,
    );
  }
  return state;
}

async function openShift(
  options: RunNightShiftOptions,
  deps: ResolvedDeps,
  paths: ResolvedPaths,
  recoveredMutantIds: string[],
): Promise<ShiftState> {
  if (options.mode === 'resume') {
    requireState(paths.statePath);
    const reconciled = await deps.reconcile({
      statePath: paths.statePath,
      auditLogPath: paths.auditLogPath,
      rollbackTargetRepo: () => deps.rollback(options.targetRepoDir),
      now: deps.now(),
    });
    if (reconciled.state === undefined) {
      throw new Error(`No shift state found at "${paths.statePath}". Run "shift:start" before resuming.`);
    }
    recoveredMutantIds.push(...reconciled.recoveredMutantIds);
    return reconciled.state;
  }

  const fresh = createInitialShiftState({
    shiftId: options.shiftId ?? `shift-${deps.now().toISOString()}`,
    targetRepoDir: options.targetRepoDir,
    budget: options.budget ?? {},
    now: deps.now(),
  });
  saveStateAtomic(paths.statePath, fresh);
  return fresh;
}

function buildScoutOptions(
  options: RunNightShiftOptions,
  deps: ResolvedDeps,
  paths: ResolvedPaths,
  state: ShiftState,
): ScoutOptions {
  const scoutOptions: ScoutOptions = {
    state,
    statePath: paths.statePath,
    auditLogPath: paths.auditLogPath,
    now: deps.now(),
  };
  if (options.sonarConfig !== undefined) scoutOptions.sonarConfig = options.sonarConfig;
  if (options.sonarBranch !== undefined) scoutOptions.sonarBranch = options.sonarBranch;
  if (options.targetFiles !== undefined) scoutOptions.targetFiles = options.targetFiles;
  if (options.maxFiles !== undefined) scoutOptions.maxFiles = options.maxFiles;
  if (options.maxMutantsPerFile !== undefined) scoutOptions.maxMutantsPerFile = options.maxMutantsPerFile;
  if (options.maxTotalMutants !== undefined) scoutOptions.maxTotalMutants = options.maxTotalMutants;
  return scoutOptions;
}

function nextPending(state: ShiftState): MutantItem | undefined {
  return state.queue.find((item) => item.status === 'pending');
}

type LoopContext = {
  options: RunNightShiftOptions;
  deps: ResolvedDeps;
  paths: ResolvedPaths;
  runtime: PhageOmegaRuntime;
  resolvedTestConfig: GatekeeperTestConfig;
  startMs: number;
  maxDurationMs: number;
  maxMutantsToProcess: number;
  maxConsecutiveInfraFailures: number;
  baseline: ShiftBaseline;
  feedbackByMutantId: Map<string, string>;
  processedCycles: number;
  consecutiveInfraFailures: number;
  tirionApiKeys: readonly string[];
  activeKeyIndex: number;
  workflowTraceIds: string[];
  currentState: ShiftState;
  lastEngineerResult?: EngineerResult;
  lastGatekeeperResult?: GatekeeperResult;
  finalReport?: GenerateMorningReportResult;
};

type LoopResult = { stopReason: NightShiftStopReason; state: ShiftState; processedCycles: number };

function evaluateStop(loop: LoopContext, state: ShiftState, mutant: MutantItem): NightShiftStopReason | undefined {
  if (loop.options.signal?.aborted === true) {
    logEvent(loop.paths, 'system', 'shift_aborted', { mutantId: mutant.id }, loop.deps.now());
    return 'aborted';
  }
  if (loop.deps.now().getTime() - loop.startMs >= loop.maxDurationMs) {
    logEvent(loop.paths, 'system', 'time_cutoff', { mutantId: mutant.id }, loop.deps.now());
    return 'time_cutoff';
  }
  if (loop.processedCycles >= loop.maxMutantsToProcess) {
    return 'max_mutants';
  }
  if (isBudgetExceeded(state)) {
    logEvent(loop.paths, 'system', 'budget_stopped', { mutantId: mutant.id }, loop.deps.now());
    return 'budget_exceeded';
  }
  return undefined;
}

function buildEngineerOptions(loop: LoopContext, state: ShiftState, mutant: MutantItem): EngineerOptions {
  const engineerOptions: EngineerOptions = {
    state,
    mutant,
    statePath: loop.paths.statePath,
    auditLogPath: loop.paths.auditLogPath,
    memoryStore: loop.runtime.memoryStore,
    now: loop.deps.now(),
  };
  const feedback = loop.feedbackByMutantId.get(mutant.id);
  if (feedback !== undefined) engineerOptions.previousFailureFeedback = feedback;
  if (loop.options.reasoningEffort !== undefined) engineerOptions.reasoningEffort = loop.options.reasoningEffort;
  if (loop.options.workerTimeoutMs !== undefined) engineerOptions.workerTimeoutMs = loop.options.workerTimeoutMs;
  return engineerOptions;
}

function emptyWorkerResult(): NonNullable<GatekeeperOptions['workerResult']> {
  return {
    success: false,
    exitCode: 1,
    changedFiles: [],
    unauthorizedFiles: [],
    rolledBack: false,
    stdout: '',
    stderr: '',
    failureReason: 'Engineer produced no worker result.',
  };
}

function buildGatekeeperOptions(loop: LoopContext, engineer: EngineerResult): GatekeeperOptions {
  const gatekeeperOptions: GatekeeperOptions = {
    state: engineer.state,
    mutant: engineer.mutant,
    workerResult: engineer.workerResult ?? emptyWorkerResult(),
    statePath: loop.paths.statePath,
    auditLogPath: loop.paths.auditLogPath,
    memoryStore: loop.runtime.memoryStore,
    testConfig: loop.resolvedTestConfig,
    now: loop.deps.now(),
  };
  if (loop.baseline.baselineValidMutants !== undefined) {
    gatekeeperOptions.baselineValidMutants = loop.baseline.baselineValidMutants;
  }
  if (loop.baseline.baselineDetectedMutants !== undefined) {
    gatekeeperOptions.baselineDetectedMutants = loop.baseline.baselineDetectedMutants;
  }
  if (loop.options.sonarConfig !== undefined) gatekeeperOptions.sonarConfig = loop.options.sonarConfig;
  if (loop.options.sonarBranch !== undefined) gatekeeperOptions.sonarBranch = loop.options.sonarBranch;
  return gatekeeperOptions;
}

function isInfraFailure(engineer: EngineerResult): boolean {
  const worker = engineer.workerResult;
  if (worker === undefined || worker.success || worker.rolledBack) {
    return false;
  }
  if (worker.changedFiles.length > 0) {
    return false;
  }
  return worker.exitCode !== 0;
}

async function recoverFromInfraFailure(
  loop: LoopContext,
  state: ShiftState,
  mutant: MutantItem,
  reason: string,
): Promise<ShiftState> {
  await loop.deps.rollback(loop.options.targetRepoDir);
  const queue = state.queue.map((item) =>
    item.id === mutant.id ? { ...item, status: 'pending' as const } : item,
  );
  const recovered: ShiftState = { ...state, queue, updatedAt: loop.deps.now().toISOString() };
  saveStateAtomic(loop.paths.statePath, recovered);
  logEvent(
    loop.paths,
    'engineer',
    'engineer_infra_failure',
    {
      mutantId: mutant.id,
      reason,
      details: { consecutiveInfraFailures: loop.consecutiveInfraFailures + 1 },
    },
    loop.deps.now(),
  );
  return recovered;
}

type CycleOutcome = { kind: 'progress' } | { kind: 'infra'; reason: string } | { kind: 'rotated' };

async function tryRotateTirionKey(
  loop: LoopContext,
  state: ShiftState,
  mutant: MutantItem,
  reason: string,
): Promise<ShiftState | undefined> {
  if (!isProviderQuotaError(reason)) {
    return undefined;
  }
  const nextIndex = loop.activeKeyIndex + 1;
  const nextKey = loop.tirionApiKeys[nextIndex];
  if (nextKey === undefined) {
    return undefined;
  }
  try {
    const rotateOptions: RotateTirionAuthKeyOptions = { apiKey: nextKey };
    if (loop.options.tirionProviderProfile !== undefined) {
      rotateOptions.providerProfile = loop.options.tirionProviderProfile;
    }
    await loop.deps.rotateTirionKey(rotateOptions);
  } catch {
    return undefined;
  }
  loop.activeKeyIndex = nextIndex;
  await loop.deps.rollback(loop.options.targetRepoDir);
  const queue = state.queue.map((item) =>
    item.id === mutant.id
      ? { ...item, status: 'pending' as const, attempts: Math.max(0, item.attempts - 1) }
      : item,
  );
  const rotatedState: ShiftState = { ...state, queue, updatedAt: loop.deps.now().toISOString() };
  saveStateAtomic(loop.paths.statePath, rotatedState);
  logEvent(
    loop.paths,
    'system',
    'provider_key_rotated',
    {
      mutantId: mutant.id,
      reason: 'Provider rate limit or free quota reached; rotated to next configured credential.',
      details: { keySlot: nextIndex + 1, totalKeys: loop.tirionApiKeys.length },
    },
    loop.deps.now(),
  );
  return rotatedState;
}

type CycleResults = {
  engineer: EngineerResult | undefined;
  gatekeeper: GatekeeperResult | undefined;
};

function readLastResults(loop: LoopContext): CycleResults {
  return {
    engineer: loop.lastEngineerResult,
    gatekeeper: loop.lastGatekeeperResult,
  };
}

function workflowErrorMessage(
  workflowName: string,
  output: Awaited<ReturnType<PhageOmegaRuntime['app']['runWorkflow']>>,
): string {
  if (isRecord(output.output) && typeof output.output['error'] === 'string') {
    return output.output['error'];
  }
  return `${workflowName} workflow finished with status "${output.status}"`;
}

async function runMutantCycle(
  loop: LoopContext,
  state: ShiftState,
  mutant: MutantItem,
): Promise<{ state: ShiftState; outcome: CycleOutcome; stopReason?: NightShiftStopReason }> {
  loop.currentState = state;
  loop.lastEngineerResult = undefined;
  loop.lastGatekeeperResult = undefined;

  let workflowOutput: Awaited<ReturnType<PhageOmegaRuntime['app']['runWorkflow']>>;
  try {
    workflowOutput = await loop.runtime.app.runWorkflow(loop.runtime.workflows.mutantCycle, {
      mutantId: mutant.id,
    });
    if (workflowOutput.traceId.length > 0) {
      loop.workflowTraceIds.push(workflowOutput.traceId);
    }
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    const recovered = await recoverFromInfraFailure(loop, loop.currentState, mutant, reason);
    return { state: recovered, outcome: { kind: 'infra', reason } };
  }

  if (workflowOutput.status !== 'succeeded') {
    const reason = workflowErrorMessage('Mutant cycle', workflowOutput);
    const recovered = await recoverFromInfraFailure(loop, loop.currentState, mutant, reason);
    return { state: recovered, outcome: { kind: 'infra', reason } };
  }

  const { engineer, gatekeeper } = readLastResults(loop);
  if (engineer !== undefined && engineer.budgetBlocked) {
    logEvent(loop.paths, 'system', 'budget_stopped', { mutantId: mutant.id }, loop.deps.now());
    return { state: engineer.state, outcome: { kind: 'progress' }, stopReason: 'budget_exceeded' };
  }
  if (engineer !== undefined && engineer.workerResult !== undefined && !engineer.workerResult.success) {
    const reason = engineer.workerResult.failureReason ?? 'Engineer worker failed.';
    const rotated = await tryRotateTirionKey(loop, engineer.state, mutant, reason);
    if (rotated !== undefined) {
      return { state: rotated, outcome: { kind: 'rotated' } };
    }
  }
  if (engineer !== undefined && isInfraFailure(engineer)) {
    const reason = engineer.workerResult?.failureReason ?? 'Engineer worker failed.';
    const recovered = await recoverFromInfraFailure(loop, engineer.state, mutant, reason);
    return { state: recovered, outcome: { kind: 'infra', reason } };
  }

  if (gatekeeper === undefined) {
    const reason = 'Mutant cycle workflow completed without Gatekeeper result.';
    const recovered = await recoverFromInfraFailure(loop, loop.currentState, mutant, reason);
    return { state: recovered, outcome: { kind: 'infra', reason } };
  }

  if (gatekeeper.outcome === 'retry' && gatekeeper.failureReason !== undefined) {
    loop.feedbackByMutantId.set(mutant.id, gatekeeper.failureReason);
  } else {
    loop.feedbackByMutantId.delete(mutant.id);
  }
  return { state: gatekeeper.state, outcome: { kind: 'progress' } };
}

function applyCycleResult(loop: LoopContext, cycle: { outcome: CycleOutcome }): NightShiftStopReason | undefined {
  if (cycle.outcome.kind === 'rotated') {
    loop.consecutiveInfraFailures = 0;
    return undefined;
  }
  loop.processedCycles += 1;
  if (cycle.outcome.kind === 'progress') {
    loop.consecutiveInfraFailures = 0;
    return undefined;
  }
  loop.consecutiveInfraFailures += 1;
  return loop.consecutiveInfraFailures >= loop.maxConsecutiveInfraFailures ? 'circuit_breaker' : undefined;
}

async function runCycles(loop: LoopContext, initialState: ShiftState): Promise<LoopResult> {
  let state = initialState;
  for (;;) {
    const mutant = nextPending(state);
    if (mutant === undefined) {
      return { stopReason: 'empty_queue', state, processedCycles: loop.processedCycles };
    }
    const stop = evaluateStop(loop, state, mutant);
    if (stop !== undefined) {
      return { stopReason: stop, state, processedCycles: loop.processedCycles };
    }
    const cycle = await runMutantCycle(loop, state, mutant);
    state = cycle.state;
    if (cycle.stopReason !== undefined) {
      return { stopReason: cycle.stopReason, state, processedCycles: loop.processedCycles };
    }
    const breaker = applyCycleResult(loop, cycle);
    if (breaker !== undefined) {
      logEvent(
        loop.paths,
        'system',
        'circuit_breaker_tripped',
        {
          mutantId: mutant.id,
          reason: cycle.outcome.kind === 'infra' ? cycle.outcome.reason : undefined,
          details: { consecutiveInfraFailures: loop.consecutiveInfraFailures },
        },
        loop.deps.now(),
      );
      return { stopReason: 'circuit_breaker', state, processedCycles: loop.processedCycles };
    }
  }
}

function createRuntimeContext(
  options: RunNightShiftOptions,
  deps: ResolvedDeps,
  paths: ResolvedPaths,
  initialState: ShiftState,
): LoopContext {
  const workflowTraceIds: string[] = [];
  const context: LoopContext = {
    options,
    deps,
    paths,
    runtime: undefined as unknown as PhageOmegaRuntime,
    resolvedTestConfig: options.testConfig ?? detectRepoTestConfig(options.targetRepoDir),
    startMs: deps.now().getTime(),
    maxDurationMs: options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS,
    maxMutantsToProcess: options.maxMutantsToProcess ?? UNBOUNDED_MUTANT_COUNT,
    maxConsecutiveInfraFailures:
      options.maxConsecutiveInfraFailures ?? DEFAULT_MAX_CONSECUTIVE_INFRA_FAILURES,
    baseline: extractBaselineFromAuditEvents(readAuditEventsQuietly(paths.auditLogPath)),
    feedbackByMutantId: new Map<string, string>(),
    processedCycles: 0,
    consecutiveInfraFailures: 0,
    tirionApiKeys: (options.tirionApiKeys ?? []).filter((key) => key.trim().length > 0),
    activeKeyIndex: 0,
    workflowTraceIds,
    currentState: initialState,
  };

  const runtimeParams: PhageOmegaRuntimeParams = {
    targetRepoDir: options.targetRepoDir,
    memoryStorePath: paths.memoryStorePath,
    handlers: {
      onScout: async () => {
        const scouted = await deps.runScout(buildScoutOptions(options, deps, paths, context.currentState));
        context.currentState = scouted.state;
        context.baseline = {
          baselineValidMutants: scouted.baselineValidMutants,
          baselineDetectedMutants: scouted.baselineDetectedMutants,
        };
        return { skipped: scouted.skipped, queued: scouted.state.queue.length };
      },
      onEngineer: async (input): Promise<OmegaJsonValue> => {
        const targetId = isRecord(input) && typeof input['mutantId'] === 'string' ? input['mutantId'] : undefined;
        const mutant =
          (targetId === undefined
            ? undefined
            : context.currentState.queue.find((item) => item.id === targetId && item.status === 'pending')) ??
          nextPending(context.currentState);
        if (mutant === undefined) {
          return { proceedToGatekeeper: false, reason: 'No pending mutant found.' };
        }
        const engResult = await deps.runEngineer(buildEngineerOptions(context, context.currentState, mutant));
        context.lastEngineerResult = engResult;
        context.currentState = engResult.state;
        const quotaBlocked =
          engResult.workerResult !== undefined &&
          !engResult.workerResult.success &&
          isProviderQuotaError(engResult.workerResult.failureReason);
        return {
          proceedToGatekeeper: !engResult.budgetBlocked && !isInfraFailure(engResult) && !quotaBlocked,
          budgetBlocked: engResult.budgetBlocked,
          mutantId: mutant.id,
        };
      },
      onGatekeeper: async () => {
        const engineer = context.lastEngineerResult;
        if (engineer === undefined) {
          throw new Error('Missing Engineer output before Gatekeeper step.');
        }
        const gkResult = await deps.runGatekeeper(buildGatekeeperOptions(context, engineer));
        context.lastGatekeeperResult = gkResult;
        context.currentState = gkResult.state;
        return { outcome: gkResult.outcome, mutantId: gkResult.mutant.id };
      },
      onReporter: () => {
        const report = renderReport(deps, paths, context.currentState);
        context.finalReport = report;
        return { htmlPath: report.htmlPath, mdPath: report.mdPath };
      },
    },
  };
  if (options.budget !== undefined) {
    runtimeParams.budget = options.budget;
  }
  context.runtime = buildPhageOmegaRuntime(runtimeParams);
  return context;
}

function readFinalReport(loop: LoopContext): GenerateMorningReportResult | undefined {
  return loop.finalReport;
}

async function runReporterWorkflow(loop: LoopContext, state: ShiftState): Promise<GenerateMorningReportResult> {
  loop.currentState = state;
  loop.finalReport = undefined;
  const output = await loop.runtime.app.runWorkflow(loop.runtime.workflows.reporter, {
    command: loop.options.mode,
  });
  if (output.traceId.length > 0) {
    loop.workflowTraceIds.push(output.traceId);
  }
  if (output.status !== 'succeeded') {
    throw new Error(workflowErrorMessage('Reporter', output));
  }
  return readFinalReport(loop) ?? renderReport(loop.deps, loop.paths, state);
}

export async function runNightShift(options: RunNightShiftOptions): Promise<RunNightShiftResult> {
  const deps = resolveDeps(options);
  const paths = resolvePaths(options);
  const recoveredMutantIds: string[] = [];

  if (options.mode === 'report') {
    const reportState = requireState(paths.statePath);
    const loop = createRuntimeContext(options, deps, paths, reportState);
    const report = await runReporterWorkflow(loop, reportState);
    return {
      stopReason: 'report_only',
      state: reportState,
      report,
      processedCycles: 0,
      recoveredMutantIds,
      workflowTraceIds: loop.workflowTraceIds,
    };
  }

  const opened = await openShift(options, deps, paths, recoveredMutantIds);
  const loop = createRuntimeContext(options, deps, paths, opened);
  if (loop.tirionApiKeys[0] !== undefined) {
    const initialRotate: RotateTirionAuthKeyOptions = { apiKey: loop.tirionApiKeys[0] };
    if (options.tirionProviderProfile !== undefined) {
      initialRotate.providerProfile = options.tirionProviderProfile;
    }
    await deps.rotateTirionKey(initialRotate);
  }
  logEvent(paths, 'system', 'shift_started', { details: { mode: options.mode } }, deps.now());

  if (!opened.scoutCompleted) {
    const scoutRun = await loop.runtime.app.runWorkflow(loop.runtime.workflows.scout, {
      command: options.mode,
    });
    if (scoutRun.traceId.length > 0) {
      loop.workflowTraceIds.push(scoutRun.traceId);
    }
    if (scoutRun.status !== 'succeeded') {
      throw new Error(workflowErrorMessage('Scout', scoutRun));
    }
  }
  if (loop.baseline.baselineValidMutants === undefined) {
    loop.baseline = extractBaselineFromAuditEvents(readAuditEventsQuietly(paths.auditLogPath));
  }

  const runResult = await runCycles(loop, loop.currentState);
  logEvent(
    paths,
    'system',
    'shift_completed',
    {
      details: {
        stopReason: runResult.stopReason,
        processedCycles: runResult.processedCycles,
        metrics: { ...runResult.state.metrics },
      },
    },
    deps.now(),
  );
  const report = await runReporterWorkflow(loop, runResult.state);

  return {
    stopReason: runResult.stopReason,
    state: runResult.state,
    report,
    processedCycles: runResult.processedCycles,
    recoveredMutantIds,
    workflowTraceIds: loop.workflowTraceIds,
  };
}