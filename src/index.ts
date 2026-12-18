import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  runNightShift,
  type RunNightShiftOptions,
  type RunNightShiftResult,
  type ShiftCommand,
} from './orchestrator.js';
import { loadSonarConfigFromEnv } from './tools/sonarqube.js';

export type { ShiftCommand } from './orchestrator.js';

export function parseShiftCommand(argv: readonly string[]): ShiftCommand {
  const raw = argv[2] ?? 'start';
  if (raw === 'start' || raw === 'resume' || raw === 'report') {
    return raw;
  }
  throw new Error(`Unsupported command "${raw}". Expected "start", "resume", or "report".`);
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/**
 * Parses `.env` text into key/value pairs: blank lines and `#` comments are skipped, optional
 * `export` prefixes are tolerated, and surrounding quotes are stripped.
 */
export function parseDotEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }
    const withoutExport = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const separator = withoutExport.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    const key = withoutExport.slice(0, separator).trim();
    if (key.length === 0) {
      continue;
    }
    result[key] = stripQuotes(withoutExport.slice(separator + 1));
  }
  return result;
}

export function loadDotEnvIfPresent(
  envPath: string,
  targetEnv: Record<string, string | undefined> = process.env,
): void {
  if (!fs.existsSync(envPath)) {
    return;
  }
  const parsed = parseDotEnvContent(fs.readFileSync(envPath, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (targetEnv[key] === undefined) {
      targetEnv[key] = value;
    }
  }
}

type FlagReader = {
  value(flag: string): string | undefined;
  has(flag: string): boolean;
};

function parseFlags(argv: readonly string[]): FlagReader {
  const values = new Map<string, string>();
  const present = new Set<string>();
  for (let index = 3; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === undefined || !token.startsWith('--')) {
      continue;
    }
    present.add(token);
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      values.set(token, next);
      index += 1;
    }
  }
  return {
    value: (flag) => values.get(flag),
    has: (flag) => present.has(flag),
  };
}

function intFlag(flags: FlagReader, flag: string): number | undefined {
  const raw = flags.value(flag);
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function floatFlag(flags: FlagReader, flag: string): number | undefined {
  const raw = flags.value(flag);
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function envValue(env: Record<string, string | undefined>, key: string): string | undefined {
  const value = env[key];
  return value === undefined || value.trim().length === 0 ? undefined : value.trim();
}

function envInt(env: Record<string, string | undefined>, key: string): number | undefined {
  const value = envValue(env, key);
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function envFloat(env: Record<string, string | undefined>, key: string): number | undefined {
  const value = envValue(env, key);
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'max']);

function parseReasoningEffort(raw: string | undefined): RunNightShiftOptions['reasoningEffort'] {
  if (raw !== undefined && VALID_EFFORTS.has(raw)) {
    return raw as NonNullable<RunNightShiftOptions['reasoningEffort']>;
  }
  return undefined;
}

function parseDurationMs(
  flags: FlagReader,
  env: Record<string, string | undefined>,
): number | undefined {
  const explicitMs = intFlag(flags, '--max-duration-ms');
  if (explicitMs !== undefined) return explicitMs;
  const hours = floatFlag(flags, '--hours');
  if (hours !== undefined) return Math.max(0, Math.round(hours * 60 * 60 * 1000));
  const envMs = envInt(env, 'PHAGE_MAX_DURATION_MS');
  if (envMs !== undefined) return envMs;
  const envMinutes = envFloat(env, 'SHIFT_DURATION_MINUTES');
  return envMinutes === undefined ? undefined : Math.max(0, Math.round(envMinutes * 60 * 1000));
}

function applyBudgetOptions(
  options: RunNightShiftOptions,
  flags: FlagReader,
  env: Record<string, string | undefined>,
): void {
  const maxRunTokens = intFlag(flags, '--max-tokens') ?? envInt(env, 'PHAGE_MAX_RUN_TOKENS');
  const maxRunUsd =
    floatFlag(flags, '--max-usd') ??
    envFloat(env, 'PHAGE_MAX_RUN_USD') ??
    envFloat(env, 'SHIFT_SPEND_BUDGET_USD');
  if (maxRunTokens === undefined && maxRunUsd === undefined) {
    return;
  }
  options.budget = {
    ...(maxRunTokens === undefined ? {} : { maxRunTokens }),
    ...(maxRunUsd === undefined ? {} : { maxRunUsd }),
  };
}

function applyTargetSonarOptions(
  options: RunNightShiftOptions,
  flags: FlagReader,
  env: Record<string, string | undefined>,
): void {
  const sonarBranch = flags.value('--sonar-branch') ?? envValue(env, 'SONAR_BRANCH');
  if (sonarBranch !== undefined) options.sonarBranch = sonarBranch;

  const projectKey = flags.value('--sonar-project') ?? envValue(env, 'TARGET_SONAR_PROJECT_KEY');
  const token = envValue(env, 'SONAR_TOKEN');
  if (projectKey === undefined || token === undefined) {
    return;
  }
  const organization = flags.value('--sonar-org') ?? envValue(env, 'TARGET_SONAR_ORG');
  options.sonarConfig = loadSonarConfigFromEnv(env, {
    projectKey,
    token,
    ...(organization === undefined ? {} : { organization }),
  });
}

export function parseShiftCliArgs(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
): RunNightShiftOptions {
  const mode = parseShiftCommand(argv);
  const flags = parseFlags(argv);
  const repoDir =
    flags.value('--target') ??
    flags.value('--repo') ??
    envValue(env, 'PHAGE_TARGET_REPO_DIR') ??
    envValue(env, 'TARGET_REPO_DIR') ??
    process.cwd();
  const options: RunNightShiftOptions = {
    mode,
    targetRepoDir: path.resolve(repoDir),
  };

  const shiftId = flags.value('--shift-id') ?? envValue(env, 'PHAGE_SHIFT_ID');
  if (shiftId !== undefined) options.shiftId = shiftId;
  const statePath = flags.value('--state') ?? flags.value('--state-path') ?? envValue(env, 'PHAGE_STATE_PATH');
  if (statePath !== undefined) options.statePath = statePath;
  const auditLogPath = flags.value('--audit') ?? flags.value('--audit-log') ?? envValue(env, 'PHAGE_AUDIT_LOG_PATH');
  if (auditLogPath !== undefined) options.auditLogPath = auditLogPath;
  const htmlReportPath = flags.value('--html') ?? envValue(env, 'PHAGE_HTML_REPORT_PATH');
  if (htmlReportPath !== undefined) options.htmlReportPath = htmlReportPath;
  const mdReportPath = flags.value('--md') ?? envValue(env, 'PHAGE_MD_REPORT_PATH');
  if (mdReportPath !== undefined) options.mdReportPath = mdReportPath;
  const memoryStorePath = flags.value('--memory') ?? envValue(env, 'PHAGE_MEMORY_PATH');
  if (memoryStorePath !== undefined) options.memoryStorePath = memoryStorePath;

  const targetFilesSource = flags.value('--target-files') ?? flags.value('--files') ?? envValue(env, 'PHAGE_TARGET_FILES');
  if (targetFilesSource !== undefined) {
    options.targetFiles = targetFilesSource
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  const maxFiles = intFlag(flags, '--max-files') ?? envInt(env, 'PHAGE_MAX_FILES');
  if (maxFiles !== undefined) options.maxFiles = maxFiles;
  const maxMutantsPerFile = intFlag(flags, '--max-mutants-per-file') ?? envInt(env, 'PHAGE_MAX_MUTANTS_PER_FILE');
  if (maxMutantsPerFile !== undefined) options.maxMutantsPerFile = maxMutantsPerFile;
  const maxTotalMutants = intFlag(flags, '--max-total-mutants') ?? envInt(env, 'PHAGE_MAX_TOTAL_MUTANTS');
  if (maxTotalMutants !== undefined) options.maxTotalMutants = maxTotalMutants;
  const maxMutantsToProcess = intFlag(flags, '--max-mutants') ?? envInt(env, 'PHAGE_MAX_MUTANTS');
  if (maxMutantsToProcess !== undefined) options.maxMutantsToProcess = maxMutantsToProcess;
  const maxDurationMs = parseDurationMs(flags, env);
  if (maxDurationMs !== undefined) options.maxDurationMs = maxDurationMs;
  const workerTimeoutMs = intFlag(flags, '--worker-timeout-ms') ?? envInt(env, 'PHAGE_WORKER_TIMEOUT_MS');
  if (workerTimeoutMs !== undefined) options.workerTimeoutMs = workerTimeoutMs;
  const effort = parseReasoningEffort(flags.value('--reasoning-effort') ?? envValue(env, 'PHAGE_REASONING_EFFORT'));
  if (effort !== undefined) options.reasoningEffort = effort;
  const tirionKeysRaw = envValue(env, 'PHAGE_TIRION_API_KEYS');
  if (tirionKeysRaw !== undefined) {
    const parsedKeys = tirionKeysRaw
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    if (parsedKeys.length > 0) options.tirionApiKeys = parsedKeys;
  }
  const tirionProfile = envValue(env, 'PHAGE_TIRION_PROVIDER_PROFILE');
  if (tirionProfile !== undefined) options.tirionProviderProfile = tirionProfile;

  applyBudgetOptions(options, flags, env);
  applyTargetSonarOptions(options, flags, env);
  return options;
}

function printSummary(result: RunNightShiftResult): void {
  const lines = [
    `Phage shift finished (stopReason=${result.stopReason}).`,
    `Processed cycles: ${String(result.processedCycles)}, Omega workflow traces: ${String(result.workflowTraceIds.length)}`,
    `Mutants killed: ${String(result.state.metrics.mutantsKilled)}, skipped: ${String(result.state.metrics.mutantsSkipped)}`,
    `Reports: ${result.report.htmlPath}, ${result.report.mdPath}`,
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

async function main(): Promise<void> {
  loadDotEnvIfPresent(path.resolve(process.cwd(), '.env'));
  const options = parseShiftCliArgs(process.argv);
  const controller = new AbortController();
  const abort = (): void => {
    controller.abort();
  };
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  const result = await runNightShift({ ...options, signal: controller.signal });
  printSummary(result);
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (typeof entry !== 'string' || entry.length === 0) {
    return false;
  }
  return pathToFileURL(path.resolve(entry)).href === import.meta.url;
}

if (isMainModule()) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Phage shift failed: ${message}\n`);
    process.exitCode = 1;
  });
}