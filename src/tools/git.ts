import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const MODULE_EXTENSION_PATTERN = /\.(?:[cm]?[jt]sx?)$/i;
const RENAME_OR_COPY_STATUS_PATTERN = /[RC]/;

interface RawGitSuccess {
  ok: true;
  stdout: string;
  stderr: string;
}

interface RawGitFailure {
  ok: false;
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
  cause: unknown;
}

type RawGitResult = RawGitSuccess | RawGitFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('utf8');
  }
  return '';
}

function formatArgForDisplay(arg: string): string {
  if (arg.length === 0 || /\s/.test(arg)) {
    return `"${arg.replaceAll('"', '\\"')}"`;
  }
  return arg;
}

function formatGitError(
  targetRepoDir: string,
  args: readonly string[],
  failure: RawGitFailure,
): Error {
  const command = `git ${args.map(formatArgForDisplay).join(' ')}`;
  const parts = [`Git command failed in "${targetRepoDir}": ${command}`];
  if (failure.exitCode !== undefined) {
    parts.push(`exit code ${String(failure.exitCode)}`);
  }
  const stderr = failure.stderr.trim();
  if (stderr.length > 0) {
    parts.push(`stderr: ${stderr}`);
  } else {
    const stdout = failure.stdout.trim();
    if (stdout.length > 0) {
      parts.push(`stdout: ${stdout}`);
    } else if (failure.cause instanceof Error && failure.cause.message.length > 0) {
      parts.push(failure.cause.message);
    }
  }
  return new Error(parts.join(' | '), { cause: failure.cause });
}

async function runGitRaw(targetRepoDir: string, args: readonly string[]): Promise<RawGitResult> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd: targetRepoDir,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER_BYTES,
    });
    return { ok: true, stdout, stderr };
  } catch (error: unknown) {
    const record: Record<string, unknown> = isRecord(error) ? error : {};
    const code = record['code'];
    return {
      ok: false,
      stdout: toText(record['stdout']),
      stderr: toText(record['stderr']),
      exitCode: typeof code === 'number' ? code : undefined,
      cause: error,
    };
  }
}

async function runGit(targetRepoDir: string, args: readonly string[]): Promise<string> {
  const result = await runGitRaw(targetRepoDir, args);
  if (!result.ok) {
    throw formatGitError(targetRepoDir, args, result);
  }
  return result.stdout;
}

function trimEdgeHyphens(value: string): string {
  let start = 0;
  while (start < value.length && value[start] === '-') {
    start += 1;
  }
  let end = value.length;
  while (end > start && value[end - 1] === '-') {
    end -= 1;
  }
  return value.slice(start, end);
}

function sortPaths(values: Iterable<string>): string[] {
  return [...values].sort((a, b) => a.localeCompare(b));
}

export function slugifyModulePath(modulePath: string): string {
  const collapsed = modulePath
    .replace(MODULE_EXTENSION_PATTERN, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  const slug = trimEdgeHyphens(collapsed);
  return slug.length > 0 ? slug : 'module';
}

export function buildModuleBranchName(modulePath: string, prefix = 'nightshift'): string {
  return `${prefix}/${slugifyModulePath(modulePath)}`;
}

export async function getCurrentBranch(targetRepoDir: string): Promise<string> {
  const output = await runGit(targetRepoDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return output.trim();
}

async function branchExists(targetRepoDir: string, branchName: string): Promise<boolean> {
  const args = ['show-ref', '--verify', '--quiet', `refs/heads/${branchName}`];
  const result = await runGitRaw(targetRepoDir, args);
  if (result.ok) {
    return true;
  }
  if (result.exitCode === 1) {
    return false;
  }
  throw formatGitError(targetRepoDir, args, result);
}

export async function ensureModuleBranch(
  targetRepoDir: string,
  branchName: string,
): Promise<{ branch: string; created: boolean }> {
  if (await branchExists(targetRepoDir, branchName)) {
    await runGit(targetRepoDir, ['checkout', branchName]);
    return { branch: branchName, created: false };
  }
  await runGit(targetRepoDir, ['checkout', '-b', branchName]);
  return { branch: branchName, created: true };
}

function normalizeRepoPath(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

function parsePorcelainStatus(output: string): string[] {
  const tokens = output.split('\0');
  const files = new Set<string>();
  let index = 0;
  while (index < tokens.length) {
    const entry = tokens[index];
    index += 1;
    if (entry === undefined || entry.length < 4) {
      continue;
    }
    const status = entry.slice(0, 2);
    const normalizedPath = normalizeRepoPath(entry.slice(3));
    if (normalizedPath.length > 0) {
      files.add(normalizedPath);
    }
    if (RENAME_OR_COPY_STATUS_PATTERN.test(status)) {
      index += 1;
    }
  }
  return sortPaths(files);
}

export async function getChangedFiles(targetRepoDir: string): Promise<string[]> {
  const output = await runGit(targetRepoDir, ['status', '--porcelain=v1', '-uall', '-z']);
  return parsePorcelainStatus(output);
}

export async function isCleanWorkingTree(targetRepoDir: string): Promise<boolean> {
  const changedFiles = await getChangedFiles(targetRepoDir);
  return changedFiles.length === 0;
}

export async function resetTargetWorkspace(targetRepoDir: string): Promise<void> {
  await runGit(targetRepoDir, ['reset', '--hard', 'HEAD']);
  await runGit(targetRepoDir, ['clean', '-fd']);
}

function normalizeExplicitFiles(files: readonly string[]): string[] {
  const normalized = new Set<string>();
  for (const file of files) {
    const normalizedPath = normalizeRepoPath(file);
    if (normalizedPath.length > 0) {
      normalized.add(normalizedPath);
    }
  }
  return sortPaths(normalized);
}

export async function commitTestChanges(
  targetRepoDir: string,
  message: string,
  files?: readonly string[],
): Promise<{ commitHash: string; committedFiles: string[] }> {
  const explicitFiles = files === undefined ? [] : normalizeExplicitFiles(files);
  const filesToStage =
    explicitFiles.length > 0 ? explicitFiles : await getChangedFiles(targetRepoDir);
  if (filesToStage.length === 0) {
    throw new Error(
      `Nothing to commit in "${targetRepoDir}": no changed files were found for message "${message}".`,
    );
  }
  await runGit(targetRepoDir, ['add', '--', ...filesToStage]);
  await runGit(targetRepoDir, ['commit', '-m', message]);
  const commitHash = (await runGit(targetRepoDir, ['rev-parse', 'HEAD'])).trim();
  return { commitHash, committedFiles: sortPaths(filesToStage) };
}
