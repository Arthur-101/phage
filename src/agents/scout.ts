import fs from 'node:fs';
import path from 'node:path';
import {
  appendAuditEvent,
  saveStateAtomic,
  type MutantItem,
  type ShiftState,
} from '../state/checkpoint.js';
import { buildModuleBranchName, slugifyModulePath } from '../tools/git.js';
import { fetchWeakFiles, type SonarConfig, type WeakFileTarget } from '../tools/sonarqube.js';
import {
  filterAndRankMutants,
  inferTestFile,
  runStrykerScoped,
  type ParsedMutant,
  type RunStrykerOptions,
  type StrykerRunResult,
} from '../tools/stryker.js';

export const DEFAULT_SCOUT_MAX_FILES = 5;
export const DEFAULT_MAX_MUTANTS_PER_FILE = 6;
export const DEFAULT_MAX_TOTAL_MUTANTS = 25;
export const DEFAULT_BRANCH_PREFIX = 'nightshift';

export type CandidateFile = {
  path: string;
  cognitiveComplexity: number;
  branchCoverage: number;
  riskScore: number;
};

export type ScoutFileSummary = {
  file: string;
  testFile: string;
  mutationScore: number;
  totalValidMutants: number;
  detectedMutants: number;
  queuedMutants: number;
};

export type WeakFileFetcher = (
  config: SonarConfig,
  options?: { branch?: string; limit?: number },
) => Promise<WeakFileTarget[]>;

export type ScoutOptions = {
  state: ShiftState;
  statePath: string;
  auditLogPath: string;
  sonarConfig?: SonarConfig;
  sonarBranch?: string;
  targetFiles?: readonly string[];
  maxFiles?: number;
  maxMutantsPerFile?: number;
  maxTotalMutants?: number;
  includeNoCoverage?: boolean;
  branchPrefix?: string;
  runStryker?: (options: RunStrykerOptions) => Promise<StrykerRunResult>;
  fetchWeakFilesFn?: WeakFileFetcher;
  now?: Date;
};

export type ScoutResult = {
  state: ShiftState;
  skipped: boolean;
  candidateFiles: CandidateFile[];
  fileSummaries: ScoutFileSummary[];
  baselineValidMutants: number;
  baselineDetectedMutants: number;
};

const SCANNED_SUBDIRECTORY = 'src';
const BRANCH_TOKEN_WEIGHT = 100;

const SOURCE_FILE_PATTERN = /\.(?:ts|tsx|mts|cts)$/i;
const DECLARATION_FILE_PATTERN = /\.d\.[cm]?ts$/i;
const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const INDEX_FILE_PATTERN = /^index\.[cm]?[jt]sx?$/i;
const BRANCH_TOKEN_PATTERN =
  /\b(?:if|else|for|while|switch|case|catch)\b|\?\?|\?(?=[^:])|\|\||&&/g;

const EXCLUDED_DIRECTORY_NAMES: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.stryker-tmp',
  'reports',
  'benchmarks',
  'scripts',
  'tests',
  'test',
  '__tests__',
]);

function isCandidateSourceName(name: string): boolean {
  if (!SOURCE_FILE_PATTERN.test(name)) {
    return false;
  }
  if (DECLARATION_FILE_PATTERN.test(name) || TEST_FILE_PATTERN.test(name)) {
    return false;
  }
  return !INDEX_FILE_PATTERN.test(name);
}

function toRelativePosixPath(rootDir: string, fullPath: string): string {
  return path.relative(rootDir, fullPath).split(path.sep).join('/');
}

function countBranchTokens(content: string): number {
  return content.match(BRANCH_TOKEN_PATTERN)?.length ?? 0;
}

function scoreCandidateFile(targetRepoDir: string, fullPath: string): CandidateFile {
  const content = fs.readFileSync(fullPath, 'utf8');
  const branchTokens = countBranchTokens(content);
  const lineCount = content.split(/\r?\n/).length;
  return {
    path: toRelativePosixPath(targetRepoDir, fullPath),
    cognitiveComplexity: branchTokens,
    branchCoverage: 0,
    riskScore: branchTokens * BRANCH_TOKEN_WEIGHT + lineCount,
  };
}

function collectSourceFiles(rootDir: string): string[] {
  const files: string[] = [];
  const pending: string[] = [rootDir];
  while (pending.length > 0) {
    const directory = pending.pop();
    if (directory === undefined) {
      continue;
    }
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRECTORY_NAMES.has(entry.name)) {
          pending.push(fullPath);
        }
        continue;
      }
      if (entry.isFile() && isCandidateSourceName(entry.name)) {
        files.push(fullPath);
      }
    }
  }
  return files;
}

function compareByRisk(a: CandidateFile, b: CandidateFile): number {
  if (a.riskScore !== b.riskScore) {
    return b.riskScore - a.riskScore;
  }
  return a.path.localeCompare(b.path);
}

/**
 * Ranks local source files without SonarQube data: a file's score is its branch
 * syntax token count times the token weight plus its line count.
 */
export function discoverLocalCandidateFiles(targetRepoDir: string, limit: number): CandidateFile[] {
  const srcDir = path.join(targetRepoDir, SCANNED_SUBDIRECTORY);
  const rootDir = fs.existsSync(srcDir) ? srcDir : targetRepoDir;
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const candidates = collectSourceFiles(rootDir).map((fullPath) =>
    scoreCandidateFile(targetRepoDir, fullPath),
  );
  candidates.sort(compareByRisk);
  return candidates.slice(0, Math.max(0, limit));
}

function normalizeTargetPath(filePath: string): string {
  let normalized = filePath.replaceAll('\\', '/');
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  return normalized;
}

function toTargetCandidateFile(filePath: string): CandidateFile {
  return { path: filePath, cognitiveComplexity: 0, branchCoverage: 0, riskScore: 0 };
}

function toSonarCandidateFile(target: WeakFileTarget): CandidateFile {
  return {
    path: normalizeTargetPath(target.path),
    cognitiveComplexity: target.cognitiveComplexity,
    branchCoverage: target.branchCoverage,
    riskScore: target.riskScore,
  };
}

function buildExplicitCandidates(files: readonly string[], limit: number): CandidateFile[] {
  const seen = new Set<string>();
  const candidates: CandidateFile[] = [];
  for (const file of files) {
    const normalized = normalizeTargetPath(file);
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    candidates.push(toTargetCandidateFile(normalized));
  }
  return candidates.slice(0, Math.max(0, limit));
}

type CandidateResolutionOptions = {
  targetRepoDir: string;
  sonarConfig?: SonarConfig;
  sonarBranch?: string;
  targetFiles?: readonly string[];
  maxFiles: number;
  fetchWeakFilesFn: WeakFileFetcher;
};

async function resolveCandidateFiles(
  options: CandidateResolutionOptions,
): Promise<CandidateFile[]> {
  const { targetFiles, sonarConfig, maxFiles } = options;
  if (targetFiles !== undefined && targetFiles.length > 0) {
    return buildExplicitCandidates(targetFiles, maxFiles);
  }
  if (sonarConfig === undefined) {
    return discoverLocalCandidateFiles(options.targetRepoDir, maxFiles);
  }
  const targets = await options.fetchWeakFilesFn(sonarConfig, {
    branch: options.sonarBranch,
    limit: maxFiles,
  });
  return targets.map(toSonarCandidateFile).slice(0, Math.max(0, maxFiles));
}

function uniqueMutantId(baseId: string, usedIds: Set<string>): string {
  if (!usedIds.has(baseId)) {
    usedIds.add(baseId);
    return baseId;
  }
  let suffix = 2;
  while (usedIds.has(`${baseId}-${String(suffix)}`)) {
    suffix += 1;
  }
  const id = `${baseId}-${String(suffix)}`;
  usedIds.add(id);
  return id;
}

function toMutantItem(
  file: CandidateFile,
  testFile: string,
  branch: string,
  mutant: ParsedMutant,
  usedIds: Set<string>,
): MutantItem {
  return {
    id: uniqueMutantId(`${slugifyModulePath(file.path)}-${mutant.id}`, usedIds),
    file: file.path,
    testFile,
    line: mutant.line,
    column: mutant.column,
    mutatorName: mutant.mutatorName,
    originalCode: mutant.originalCode,
    mutatedCode: mutant.replacement,
    status: 'pending',
    attempts: 0,
    branch,
  };
}

type ScoutFileOptions = {
  targetRepoDir: string;
  file: CandidateFile;
  limit: number;
  includeNoCoverage: boolean;
  branchPrefix: string;
  runStryker: (options: RunStrykerOptions) => Promise<StrykerRunResult>;
  usedIds: Set<string>;
};

type ScoutFileOutcome = {
  summary: ScoutFileSummary;
  items: MutantItem[];
  validMutants: number;
  detectedMutants: number;
};

async function scoutCandidateFile(options: ScoutFileOptions): Promise<ScoutFileOutcome> {
  const { targetRepoDir, file, usedIds } = options;
  const result = await options.runStryker({ targetRepoDir, mutateTarget: file.path });
  const { summary } = result;
  const ranked = filterAndRankMutants(summary.undetectedMutants, {
    limit: options.limit,
    includeNoCoverage: options.includeNoCoverage,
  });
  const testFile = inferTestFile(targetRepoDir, file.path);
  const branch = buildModuleBranchName(file.path, options.branchPrefix);
  const items = ranked.map((mutant) => toMutantItem(file, testFile, branch, mutant, usedIds));
  const detectedMutants = summary.killedCount + summary.timeoutCount;
  return {
    summary: {
      file: file.path,
      testFile,
      mutationScore: summary.mutationScore,
      totalValidMutants: summary.validMutants,
      detectedMutants,
      queuedMutants: items.length,
    },
    items,
    validMutants: summary.validMutants,
    detectedMutants,
  };
}

export async function runScout(options: ScoutOptions): Promise<ScoutResult> {
  const { state } = options;
  if (state.scoutCompleted) {
    return {
      state,
      skipped: true,
      candidateFiles: [],
      fileSummaries: [],
      baselineValidMutants: 0,
      baselineDetectedMutants: 0,
    };
  }

  const timestamp = (options.now ?? new Date()).toISOString();
  const maxFiles = options.maxFiles ?? DEFAULT_SCOUT_MAX_FILES;
  const maxMutantsPerFile = options.maxMutantsPerFile ?? DEFAULT_MAX_MUTANTS_PER_FILE;
  const maxTotalMutants = options.maxTotalMutants ?? DEFAULT_MAX_TOTAL_MUTANTS;
  const includeNoCoverage = options.includeNoCoverage ?? true;
  const branchPrefix = options.branchPrefix ?? DEFAULT_BRANCH_PREFIX;

  const candidateFiles = await resolveCandidateFiles({
    targetRepoDir: state.targetRepoDir,
    sonarConfig: options.sonarConfig,
    sonarBranch: options.sonarBranch,
    targetFiles: options.targetFiles,
    maxFiles,
    fetchWeakFilesFn: options.fetchWeakFilesFn ?? fetchWeakFiles,
  });

  const queue: MutantItem[] = [];
  const fileSummaries: ScoutFileSummary[] = [];
  const usedIds = new Set<string>();
  let baselineValidMutants = 0;
  let baselineDetectedMutants = 0;

  for (const file of candidateFiles) {
    const remaining = maxTotalMutants - queue.length;
    if (remaining <= 0) {
      break;
    }
    const outcome = await scoutCandidateFile({
      targetRepoDir: state.targetRepoDir,
      file,
      limit: Math.min(maxMutantsPerFile, remaining),
      includeNoCoverage,
      branchPrefix,
      runStryker: options.runStryker ?? runStrykerScoped,
      usedIds,
    });
    queue.push(...outcome.items);
    fileSummaries.push(outcome.summary);
    baselineValidMutants += outcome.validMutants;
    baselineDetectedMutants += outcome.detectedMutants;
  }

  const initialMutationScore =
    baselineValidMutants === 0
      ? 0
      : Number(((baselineDetectedMutants / baselineValidMutants) * 100).toFixed(2));

  const nextState: ShiftState = {
    ...state,
    scoutCompleted: true,
    updatedAt: timestamp,
    metrics: {
      ...state.metrics,
      initialMutationScore,
      currentMutationScore: initialMutationScore,
    },
    queue,
  };

  saveStateAtomic(options.statePath, nextState);
  appendAuditEvent(options.auditLogPath, {
    agent: 'scout',
    event: 'scout_completed',
    details: {
      filesScanned: fileSummaries.length,
      queuedMutants: queue.length,
      initialMutationScore,
      baselineValidMutants,
      baselineDetectedMutants,
      fileSummaries,
    },
    ts: timestamp,
  });

  return {
    state: nextState,
    skipped: false,
    candidateFiles,
    fileSummaries,
    baselineValidMutants,
    baselineDetectedMutants,
  };
}