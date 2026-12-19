import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { getChangedFiles, resetTargetWorkspace } from './git.js';

export const DEFAULT_TIRION_TIMEOUT_MS = 300_000;
export const TIRION_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
export const MANDATORY_PERMISSION_MODE = 'fail-on-ask';

export type TirionCommandRunner = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string | undefined>; shell: boolean; timeoutMs: number },
) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export type TirionPromptInput = {
  targetRepoDir: string;
  mutantId: string;
  sourceFile: string;
  testFile: string;
  line: number;
  mutatorName: string;
  originalCode: string;
  mutatedCode: string;
  sourceExcerpt: string;
  attemptNumber: number;
};

export type RunTirionWorkerOptions = {
  targetRepoDir: string;
  prompt: string;
  allowedTestFiles?: readonly string[];
  reasoningEffort?: 'low' | 'medium' | 'high' | 'max';
  timeoutMs?: number;
  command?: string;
  env?: Record<string, string | undefined>;
  runCommand?: TirionCommandRunner;
  getChangedFiles?: (dir: string) => Promise<string[]>;
  resetWorkspace?: (dir: string) => Promise<void>;
};

export type TirionUsage = {
  inputTokens?: number;
  outputTokens?: number;
  usd?: number;
};

export type TirionWorkerResult = {
  success: boolean;
  exitCode: number;
  sessionId?: string;
  changedFiles: string[];
  unauthorizedFiles: string[];
  rolledBack: boolean;
  stdout: string;
  stderr: string;
  failureReason?: string;
  usage?: TirionUsage;
};

type TirionInvocation = {
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
  shell: boolean;
  timeoutMs: number;
};

type ParsedTirionResult = {
  sessionId?: string;
  usage?: TirionUsage;
};

type CommandOutcome = {
  stdout: string;
  stderr: string;
  exitCode: number;
  errorMessage?: string;
};

type ChangeInspection = {
  changedFiles: string[];
  errorMessage?: string;
};

const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isAllowedTestFile(filePath: string, allowedTestFiles?: readonly string[]): boolean {
  const normalized = normalizePath(filePath);
  if (!normalized || !TEST_FILE_PATTERN.test(normalized)) return false;
  if (!allowedTestFiles || allowedTestFiles.length === 0) return true;
  const normalizedAllowed = allowedTestFiles.map((entry) => normalizePath(entry));
  return normalizedAllowed.includes(normalized);
}

export function buildTirionTestPrompt(input: TirionPromptInput): string {
  return [
    'Fix exactly one surviving mutation-testing mutant by strengthening the target test file.',
    '',
    `Mutant ID: ${input.mutantId}`,
    `Source file: ${input.sourceFile}`,
    `Line: ${String(input.line)}`,
    `Mutator name: ${input.mutatorName}`,
    `Attempt number: ${String(input.attemptNumber)}`,
    `Original code: ${input.originalCode}`,
    `Mutated code: ${input.mutatedCode}`,
    '',
    'Source excerpt:',
    '```',
    input.sourceExcerpt,
    '```',
    '',
    `Target test file: ${input.testFile}`,
    '',
    'Strict guardrails:',
    `- ONLY modify or create ${input.testFile}.`,
    '- NEVER modify production files under src/**/*.ts, package.json, tsconfig.json, ESLint config, or Stryker config.',
    '- Write meaningful behavioral assertions that kill the mutant (fail on the mutated code, pass on the original code).',
    '- Do not delete existing tests.',
    '- Shell and memory tools are disabled in headless mode; do NOT run shell commands, tests, git, or memory tools. The Gatekeeper agent runs Jest, Stryker, lint, and typecheck automatically after you finish.',
    '- Do NOT read package.json, jest.config.js, tsconfig.json, stryker.config.mjs, reports/mutation.json, or node_modules/.',
    '- Work directly from the source excerpt and test context below; read extra slices only if genuinely missing, apply one focused edit to ' +
      input.testFile +
      ', and stop immediately.',
  ].join('\n');
}

const STRIPPED_CHILD_ENV_KEYS = new Set([
  'PHAGE_TIRION_API_KEYS',
  'TOKENHARBOR_API_KEY',
  'SONAR_TOKEN',
  'TARGET_SONAR_TOKEN',
]);

function buildSanitizedChildEnv(overrides?: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!STRIPPED_CHILD_ENV_KEYS.has(key)) {
      env[key] = value;
    }
  }
  return { ...env, ...overrides };
}

export function buildTirionInvocation(options: RunTirionWorkerOptions): TirionInvocation {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIRION_TIMEOUT_MS;
  const timeoutSeconds = Math.max(1, Math.floor(timeoutMs / 1000));
  const args = [
    '--prompt',
    options.prompt,
    '--prompt-permission-mode',
    MANDATORY_PERMISSION_MODE,
    '--format',
    'result-json',
    '--timeout',
    String(timeoutSeconds),
    '--no-memory-auto-save',
    '--deny-tool',
    'shell',
    '--deny-tool',
    'memory',
  ];
  if (options.reasoningEffort) {
    args.push('--reasoning-effort', options.reasoningEffort);
  }
  return {
    command: options.command ?? 'tirion',
    args,
    env: buildSanitizedChildEnv(options.env),
    shell: false,
    timeoutMs,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryParseObject(text: string): Record<string, unknown> | undefined {
  if (!text) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function findLastJsonLine(stdout: string): Record<string, unknown> | undefined {
  const lines = stdout.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = (lines[index] ?? '').trim();
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    const parsed = tryParseObject(line);
    if (parsed) return parsed;
  }
  return undefined;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readUsage(source: Record<string, unknown>): TirionUsage | undefined {
  const inputTokens = readNumber(source.input_tokens) ?? readNumber(source.inputTokens);
  const rawOutputTokens = readNumber(source.output_tokens) ?? readNumber(source.outputTokens);
  const reasoningTokens =
    readNumber(source.reasoning_output_tokens) ?? readNumber(source.reasoningOutputTokens) ?? 0;
  const outputTokens =
    rawOutputTokens === undefined
      ? reasoningTokens > 0
        ? reasoningTokens
        : undefined
      : rawOutputTokens + reasoningTokens;
  const directUsd = readNumber(source.usd);
  const micros = readNumber(source.estimated_usd_micros);
  const usd = directUsd ?? (micros === undefined ? undefined : micros / 1_000_000);
  const usage: TirionUsage = {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(usd === undefined ? {} : { usd }),
  };
  return Object.keys(usage).length === 0 ? undefined : usage;
}

function extractUsageSource(parsed: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isRecord(parsed.usage)) {
    if (isRecord(parsed.usage.turn)) {
      return parsed.usage.turn;
    }
    if (isRecord(parsed.usage.session)) {
      return parsed.usage.session;
    }
    return parsed.usage;
  }
  return isRecord(parsed.cost) ? parsed.cost : undefined;
}

export function parseTirionResultJson(stdout: string): ParsedTirionResult {
  const parsed = tryParseObject(stdout.trim()) ?? findLastJsonLine(stdout);
  if (!parsed) return {};
  const sessionId = readString(parsed.session_id) ?? readString(parsed.sessionId);
  const usageSource = extractUsageSource(parsed);
  const usage = usageSource ? readUsage(usageSource) : undefined;
  return {
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(usage === undefined ? {} : { usage }),
  };
}

const execFileRunner: TirionCommandRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      {
        cwd: options.cwd,
        env: options.env,
        shell: options.shell,
        timeout: options.timeoutMs,
        maxBuffer: TIRION_MAX_BUFFER_BYTES,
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
        reject(error instanceof Error ? error : new Error('Tirion command failed'));
      },
    );
  });

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

async function invokeTirion(
  options: RunTirionWorkerOptions,
  invocation: TirionInvocation,
  runner: TirionCommandRunner,
): Promise<CommandOutcome> {
  try {
    const result = await runner(invocation.command, invocation.args, {
      cwd: options.targetRepoDir,
      env: invocation.env,
      shell: invocation.shell,
      timeoutMs: invocation.timeoutMs,
    });
    return { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode };
  } catch (error) {
    return { stdout: '', stderr: '', exitCode: 1, errorMessage: errorMessageOf(error) };
  }
}

async function inspectChanges(
  getChanged: (dir: string) => Promise<string[]>,
  directory: string,
): Promise<ChangeInspection> {
  try {
    return { changedFiles: await getChanged(directory) };
  } catch (error) {
    return { changedFiles: [], errorMessage: errorMessageOf(error) };
  }
}

const MAX_FAILURE_REASON_CHARS = 1_500;

function compactTelemetryText(raw: string): string {
  const kept: string[] = [];
  let parsedError: string | undefined;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const obj = tryParseObject(trimmed);
      if (obj !== undefined) {
        const err = obj['error'];
        if (typeof err === 'string' && err.length > 0) parsedError = err;
        continue;
      }
    }
    kept.push(line);
  }
  const errText = parsedError;
  if (errText !== undefined && !kept.some((line) => line.includes(errText))) {
    kept.push(`error: ${errText}`);
  }
  const combined = kept.join('\n').trim();
  if (combined.length <= MAX_FAILURE_REASON_CHARS) {
    return combined;
  }
  return `${combined.slice(0, MAX_FAILURE_REASON_CHARS)}... [truncated]`;
}

function commandFailureReason(outcome: CommandOutcome): string {
  if (outcome.errorMessage) return `Tirion command failed: ${outcome.errorMessage}`;
  const rawDetail = [outcome.stderr.trim(), outcome.stdout.trim()].filter(Boolean).join('\n');
  const detail = compactTelemetryText(rawDetail);
  const suffix = detail ? `: ${detail}` : '';
  return `Tirion exited with code ${String(outcome.exitCode)}${suffix}`;
}

const QUOTA_ERROR_MARKERS = [
  'free_tier_limit_reached',
  'rate_limit_error',
  'insufficient_quota',
  'too many requests',
  'free allowance',
];

/**
 * Returns true when a worker failure reason reflects provider rate-limit or free-quota exhaustion.
 */
export function isProviderQuotaError(message: string | undefined): boolean {
  if (message === undefined || message.length === 0) {
    return false;
  }
  const lowered = message.toLowerCase();
  return QUOTA_ERROR_MARKERS.some((marker) => lowered.includes(marker));
}

export type RotateTirionAuthKeyOptions = {
  apiKey: string;
  providerProfile?: string;
  command?: string;
  spawnFn?: (
    command: string,
    args: readonly string[],
    options: { shell: boolean; stdio: ['pipe', 'ignore', 'pipe'] },
  ) => ChildProcess;
};

/**
 * Stores a Tirion provider credential over stdin so the key never appears on argv or logs.
 */
export async function rotateTirionAuthKey(options: RotateTirionAuthKeyOptions): Promise<void> {
  const trimmedKey = options.apiKey.trim();
  if (trimmedKey.length === 0) {
    throw new Error('Cannot rotate to an empty Tirion API key.');
  }
  const profile = options.providerProfile ?? 'tokenharbor';
  const command = options.command ?? 'tirion';
  const spawner = options.spawnFn ?? spawn;
  await new Promise<void>((resolve, reject) => {
    const child = spawner(command, ['auth', 'set', profile], {
      shell: false,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      if (stderr.length < 4096) stderr += chunk;
    });
    child.once('error', (err) => {
      reject(err instanceof Error ? err : new Error(String(err)));
    });
    child.once('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = stderr.trim();
      reject(new Error(`tirion auth set exited with code ${String(code)}${detail ? `: ${detail}` : ''}`));
    });
    child.stdin?.end(`${trimmedKey}\n`);
  });
}

export async function runTirionWorker(options: RunTirionWorkerOptions): Promise<TirionWorkerResult> {
  const invocation = buildTirionInvocation(options);
  const runner = options.runCommand ?? execFileRunner;
  const getChanged = options.getChangedFiles ?? getChangedFiles;
  const reset = options.resetWorkspace ?? resetTargetWorkspace;
  const outcome = await invokeTirion(options, invocation, runner);
  const parsed = parseTirionResultJson(outcome.stdout);
  const inspection = await inspectChanges(getChanged, options.targetRepoDir);
  const metadata: ParsedTirionResult = {
    ...(parsed.sessionId === undefined ? {} : { sessionId: parsed.sessionId }),
    ...(parsed.usage === undefined ? {} : { usage: parsed.usage }),
  };
  const base = {
    exitCode: outcome.exitCode,
    changedFiles: inspection.changedFiles,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    ...metadata,
  };
  if (inspection.errorMessage) {
    return {
      ...base,
      changedFiles: [],
      success: false,
      unauthorizedFiles: [],
      rolledBack: false,
      failureReason: `Failed to inspect workspace changes: ${inspection.errorMessage}`,
    };
  }
  const { changedFiles } = inspection;
  const unauthorizedFiles = changedFiles.filter((file) => !isAllowedTestFile(file, options.allowedTestFiles));
  if (unauthorizedFiles.length > 0) {
    await reset(options.targetRepoDir);
    return {
      ...base,
      success: false,
      unauthorizedFiles,
      rolledBack: true,
      failureReason: `Tirion modified unauthorized files: ${unauthorizedFiles.join(', ')}`,
    };
  }
  if (outcome.errorMessage !== undefined || outcome.exitCode !== 0) {
    const rolledBack = changedFiles.length > 0;
    if (rolledBack) await reset(options.targetRepoDir);
    return {
      ...base,
      success: false,
      unauthorizedFiles: [],
      rolledBack,
      failureReason: commandFailureReason(outcome),
    };
  }
  if (changedFiles.length === 0) {
    return {
      ...base,
      success: false,
      changedFiles: [],
      unauthorizedFiles: [],
      rolledBack: false,
      failureReason: 'Tirion finished without modifying any test file.',
    };
  }
  return {
    ...base,
    success: true,
    unauthorizedFiles: [],
    rolledBack: false,
  };
}
