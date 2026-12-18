import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_STRYKER_REPORT_PATH = 'reports/mutation.json';

export type MutantKillStatus =
  | 'Killed'
  | 'Survived'
  | 'NoCoverage'
  | 'Timeout'
  | 'CompileError'
  | 'RuntimeError'
  | 'Ignored'
  | (string & {});

export type ParsedMutant = {
  id: string;
  file: string;
  mutatorName: string;
  replacement: string;
  status: MutantKillStatus;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  originalCode: string;
  sourceLine: string;
};

export type StrykerReportSummary = {
  mutationScore: number;
  totalMutants: number;
  validMutants: number;
  killedCount: number;
  timeoutCount: number;
  survivedCount: number;
  noCoverageCount: number;
  compileErrorCount: number;
  ignoredCount: number;
  runtimeErrorCount: number;
  undetectedMutants: ParsedMutant[];
};

export type StrykerCommandRunner = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string | undefined>; shell: boolean; timeoutMs: number },
) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export type RunStrykerOptions = {
  targetRepoDir: string;
  mutateTarget: string;
  testFiles?: readonly string[];
  reportRelativePath?: string;
  reporters?: readonly string[];
  timeoutMs?: number;
  allowThresholdFailure?: boolean;
  runCommand?: StrykerCommandRunner;
};

export type StrykerRunResult = {
  summary: StrykerReportSummary;
  reportPath: string;
  command: string;
  args: string[];
  stdout: string;
  stderr: string;
};

type BuildInvocationResult = {
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
  shell: boolean;
  timeoutMs: number;
};

const DEFAULT_TIMEOUT_MS = 480_000;
const MAX_BUFFER_BYTES = 20 * 1024 * 1024;
const DEFAULT_FILTER_LIMIT = 8;
const KILLED_SCORE = 100;
const SURVIVED_SCORE = 75;
const BASE_SCORE = 50;

const NOISY_STRING_LITERAL_PATTERN =
  /\b(?:console\.(?:log|warn|error|info|debug)|logger\.(?:log|warn|error|info|debug))\b|new\s+\w*Error\s*\(|throw\s+new\s+\w*Error/i;

const TIER_ONE_MUTATORS = new Set(['ConditionalExpression', 'LogicalOperator', 'EqualityOperator']);
const TIER_TWO_MUTATORS = new Set([
  'BlockStatement',
  'UnaryOperator',
  'UpdateOperator',
  'ArithmeticOperator',
  'MethodExpression',
]);

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, '/');
}

export function buildStrykerInvocation(options: RunStrykerOptions): BuildInvocationResult {
  const localStryker = path.join(
    options.targetRepoDir,
    'node_modules',
    '@stryker-mutator',
    'core',
    'bin',
    'stryker.js',
  );
  const useLocal = existsSync(localStryker);
  const command = useLocal ? process.execPath : process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const shell = useLocal ? false : process.platform === 'win32';
  const prefixArgs = useLocal ? [localStryker, 'run'] : ['stryker', 'run'];
  const reporters = options.reporters && options.reporters.length > 0 ? options.reporters : ['json'];
  const args = [...prefixArgs, '--mutate', options.mutateTarget, '--reporters', reporters.join(',')];
  if (options.testFiles && options.testFiles.length > 0) {
    args.push('--testFiles', options.testFiles.join(','));
  }
  return {
    command,
    args,
    env: { ...process.env, TZ: 'UTC' },
    shell,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
}

const execFileRunner: StrykerCommandRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      {
        cwd: options.cwd,
        env: options.env,
        shell: options.shell,
        timeout: options.timeoutMs,
        maxBuffer: MAX_BUFFER_BYTES,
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
        reject(error instanceof Error ? error : new Error('Stryker command failed'));
      },
    );
  });

type SourceLocation = { start?: { line?: number; column?: number }; end?: { line?: number; column?: number } };
type RawMutant = {
  id?: unknown;
  mutatorName?: unknown;
  replacement?: unknown;
  status?: unknown;
  location?: SourceLocation;
};
type RawFileEntry = { source?: unknown; mutants?: unknown };
type RawReport = { files?: Record<string, RawFileEntry> };

type OffsetEntry = { lineStart: number; lineText: string };

function buildLineOffsets(source: string): OffsetEntry[] {
  const lines = source.split(/\r?\n/);
  const entries: OffsetEntry[] = [];
  let offset = 0;
  for (const lineText of lines) {
    entries.push({ lineStart: offset, lineText });
    offset += lineText.length + 1;
  }
  return entries;
}

function clampIndex(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function sliceOriginalCode(source: string, location: SourceLocation): { originalCode: string; sourceLine: string } {
  const normalizedSource = source.replace(/\r\n/g, '\n');
  const offsets = buildLineOffsets(normalizedSource);
  const startLine = Math.max(1, location.start?.line ?? 1);
  const startColumn = Math.max(1, location.start?.column ?? 1);
  const endLine = Math.max(startLine, location.end?.line ?? startLine);
  const endColumn = Math.max(1, location.end?.column ?? startColumn);
  const startEntry = offsets[startLine - 1];
  const endEntry = offsets[Math.min(endLine, offsets.length) - 1];
  if (!startEntry || !endEntry) {
    return { originalCode: '', sourceLine: startEntry?.lineText ?? '' };
  }
  const startIndex = startEntry.lineStart + startColumn - 1;
  const endIndex = endEntry.lineStart + endColumn - 1;
  const originalCode = normalizedSource.slice(
    clampIndex(startIndex, 0, normalizedSource.length),
    clampIndex(endIndex, 0, normalizedSource.length),
  );
  return { originalCode, sourceLine: startEntry.lineText };
}

function toParsedMutant(filePath: string, raw: RawMutant, source: string): ParsedMutant {
  const location = raw.location ?? {};
  const startLine = Math.max(1, location.start?.line ?? 1);
  const startColumn = Math.max(1, location.start?.column ?? 1);
  const endLine = Math.max(startLine, location.end?.line ?? startLine);
  const endColumn = Math.max(1, location.end?.column ?? startColumn);
  const { originalCode, sourceLine } = sliceOriginalCode(source, location);
  return {
    id: typeof raw.id === 'string' ? raw.id : typeof raw.id === 'number' ? raw.id.toString() : '',
    file: normalizeSlashes(filePath),
    mutatorName: typeof raw.mutatorName === 'string' ? raw.mutatorName : '',
    replacement: typeof raw.replacement === 'string' ? raw.replacement : '',
    status: typeof raw.status === 'string' ? raw.status : '',
    line: startLine,
    column: startColumn,
    endLine,
    endColumn,
    originalCode,
    sourceLine,
  };
}

export function parseStrykerReportJson(raw: unknown): StrykerReportSummary {
  const report = (raw ?? {}) as RawReport;
  const files = report.files ?? {};
  const mutants: ParsedMutant[] = [];
  for (const [filePath, entry] of Object.entries(files)) {
    const source = typeof entry.source === 'string' ? entry.source : '';
    const rawMutants = Array.isArray(entry.mutants) ? (entry.mutants as RawMutant[]) : [];
    for (const rawMutant of rawMutants) {
      mutants.push(toParsedMutant(filePath, rawMutant, source));
    }
  }
  let killedCount = 0;
  let timeoutCount = 0;
  let survivedCount = 0;
  let noCoverageCount = 0;
  let compileErrorCount = 0;
  let ignoredCount = 0;
  let runtimeErrorCount = 0;
  const undetectedMutants: ParsedMutant[] = [];
  for (const mutant of mutants) {
    if (mutant.status === 'Killed') killedCount += 1;
    else if (mutant.status === 'Timeout') timeoutCount += 1;
    else if (mutant.status === 'Survived') {
      survivedCount += 1;
      undetectedMutants.push(mutant);
    } else if (mutant.status === 'NoCoverage') {
      noCoverageCount += 1;
      undetectedMutants.push(mutant);
    } else if (mutant.status === 'CompileError') compileErrorCount += 1;
    else if (mutant.status === 'Ignored') ignoredCount += 1;
    else if (mutant.status === 'RuntimeError') runtimeErrorCount += 1;
  }
  const validMutants = killedCount + timeoutCount + survivedCount + noCoverageCount;
  const mutationScore =
    validMutants === 0 ? 0 : Number((((killedCount + timeoutCount) / validMutants) * 100).toFixed(2));
  return {
    mutationScore,
    totalMutants: mutants.length,
    validMutants,
    killedCount,
    timeoutCount,
    survivedCount,
    noCoverageCount,
    compileErrorCount,
    ignoredCount,
    runtimeErrorCount,
    undetectedMutants,
  };
}

export function parseStrykerReport(reportPath: string): StrykerReportSummary {
  const content = readFileSync(reportPath, 'utf8');
  return parseStrykerReportJson(JSON.parse(content) as unknown);
}

export async function runStrykerScoped(options: RunStrykerOptions): Promise<StrykerRunResult> {
  const invocation = buildStrykerInvocation(options);
  const runner = options.runCommand ?? execFileRunner;
  const reportPath = path.join(
    options.targetRepoDir,
    options.reportRelativePath ?? DEFAULT_STRYKER_REPORT_PATH,
  );
  const beforeMtimeMs = existsSync(reportPath) ? statSync(reportPath).mtimeMs : undefined;
  const result = await runner(invocation.command, invocation.args, {
    cwd: options.targetRepoDir,
    env: invocation.env,
    shell: invocation.shell,
    timeoutMs: invocation.timeoutMs,
  });
  const reportExists = existsSync(reportPath);
  const reportUpdated =
    reportExists &&
    (options.runCommand !== undefined || beforeMtimeMs === undefined || statSync(reportPath).mtimeMs > beforeMtimeMs);
  if (result.exitCode !== 0 && !(options.allowThresholdFailure === true && reportUpdated)) {
    const detail = [result.stderr.trim(), result.stdout.trim()].filter(Boolean).join('\n');
    throw new Error(`Stryker exited with code ${String(result.exitCode)}: ${detail}`);
  }
  const summary = parseStrykerReport(reportPath);
  return {
    summary,
    reportPath,
    command: invocation.command,
    args: invocation.args,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function tierWeight(mutatorName: string): number {
  if (TIER_ONE_MUTATORS.has(mutatorName)) return KILLED_SCORE;
  if (TIER_TWO_MUTATORS.has(mutatorName)) return SURVIVED_SCORE;
  return BASE_SCORE;
}

function isNoisyStringLiteral(mutant: ParsedMutant): boolean {
  return mutant.mutatorName === 'StringLiteral' && NOISY_STRING_LITERAL_PATTERN.test(mutant.sourceLine);
}

export function filterAndRankMutants(
  mutants: readonly ParsedMutant[],
  options?: { limit?: number; includeNoCoverage?: boolean },
): ParsedMutant[] {
  const includeNoCoverage = options?.includeNoCoverage !== false;
  const limit = options?.limit ?? DEFAULT_FILTER_LIMIT;
  const filtered = mutants.filter(
    (mutant) => (includeNoCoverage || mutant.status !== 'NoCoverage') && !isNoisyStringLiteral(mutant),
  );
  const ranked = [...filtered].sort((a, b) => {
    const weightDiff = tierWeight(b.mutatorName) - tierWeight(a.mutatorName);
    if (weightDiff !== 0) return weightDiff;
    const aSurvived = a.status === 'Survived' ? 0 : 1;
    const bSurvived = b.status === 'Survived' ? 0 : 1;
    if (aSurvived !== bSurvived) return aSurvived - bSurvived;
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    return a.column - b.column;
  });
  return ranked.slice(0, limit);
}

export async function verifySingleMutantKilled(options: {
  targetRepoDir: string;
  file: string;
  line: number;
  mutantId?: string;
  mutatorName?: string;
  testFiles?: readonly string[];
  reportRelativePath?: string;
  allowThresholdFailure?: boolean;
  runCommand?: StrykerCommandRunner;
}): Promise<{ killed: boolean; remainingMutants: ParsedMutant[]; summary: StrykerReportSummary }> {
  const runOptions: RunStrykerOptions = {
    targetRepoDir: options.targetRepoDir,
    mutateTarget: `${options.file}:${String(options.line)}-${String(options.line)}`,
    allowThresholdFailure: options.allowThresholdFailure ?? false,
  };
  const withTests: RunStrykerOptions = options.testFiles ? { ...runOptions, testFiles: options.testFiles } : runOptions;
  const withReport: RunStrykerOptions = options.reportRelativePath
    ? { ...withTests, reportRelativePath: options.reportRelativePath }
    : withTests;
  const withRunner: RunStrykerOptions = options.runCommand ? { ...withReport, runCommand: options.runCommand } : withReport;
  const { summary } = await runStrykerScoped(withRunner);
  const remainingMutants = summary.undetectedMutants.filter((mutant) => {
    if (mutant.line !== options.line) return false;
    if (options.mutatorName) return mutant.mutatorName === options.mutatorName;
    if (options.mutantId) return mutant.id === options.mutantId;
    return true;
  });
  return {
    killed: summary.validMutants > 0 && remainingMutants.length === 0,
    remainingMutants,
    summary,
  };
}

function singularize(word: string): string {
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('s') && word.length > 1) return word.slice(0, -1);
  return word;
}

function relativeCandidates(baseRel: string, base: string, sourceDirName: string): string[] {
  const lists: string[] = [];
  for (const root of ['tests', 'test']) {
    for (const ext of ['test', 'spec']) {
      lists.push(`${root}/${baseRel}.${ext}.ts`);
    }
  }
  const sourceDir = sourceDirName === '.' ? '' : sourceDirName;
  for (const ext of ['test', 'spec']) {
    const prefix = sourceDir ? `${sourceDir}/` : '';
    lists.push(`${prefix}${base}.${ext}.ts`);
  }
  for (const root of ['tests', 'test']) {
    for (const ext of ['test', 'spec']) {
      lists.push(`${root}/${base}.${ext}.ts`);
    }
  }
  return lists;
}

function parentGroupCandidates(baseRel: string, targetRepoDir: string): string[] {
  const parentDir = path.posix.dirname(baseRel);
  if (parentDir === '.') return [];
  const singular = singularize(path.posix.basename(parentDir)).toLowerCase();
  const testsDir = path.join(targetRepoDir, 'tests');
  if (!existsSync(testsDir)) return [];
  const entries = readdirSync(testsDir).filter((name) => {
    const lower = name.toLowerCase();
    if (!lower.endsWith('.test.ts')) return false;
    const stem = lower.slice(0, -'.test.ts'.length);
    return stem.includes(singular);
  });
  entries.sort((a, b) => a.length - b.length || a.localeCompare(b));
  return entries.map((entry) => `tests/${entry}`);
}

export function inferTestFile(targetRepoDir: string, sourceFile: string): string {
  const normalizedSource = normalizeSlashes(sourceFile).replace(/^\.\//, '');
  const sourceDirName = path.posix.dirname(normalizedSource);
  const normalized = normalizedSource.replace(/^src\//, '');
  const baseRel = normalized.replace(/\.[^./]+$/, '');
  const base = path.posix.basename(baseRel);
  const candidates = relativeCandidates(baseRel, base, sourceDirName);
  for (const candidate of candidates) {
    if (existsSync(path.join(targetRepoDir, candidate))) return candidate;
  }
  for (const candidate of parentGroupCandidates(baseRel, targetRepoDir)) {
    if (existsSync(path.join(targetRepoDir, candidate))) return candidate;
  }
  return `tests/${baseRel}.test.ts`;
}
