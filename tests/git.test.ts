import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildModuleBranchName,
  commitTestChanges,
  ensureModuleBranch,
  getChangedFiles,
  getCurrentBranch,
  isCleanWorkingTree,
  resetTargetWorkspace,
  slugifyModulePath,
} from '../src/tools/git.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phage-git-'));
  tempDirs.push(dir);
  return dir;
}

function runGitSync(repoDir: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd: repoDir,
    encoding: 'utf8',
  });
}

function writeRepoFile(repoDir: string, relativePath: string, content: string): void {
  const fullPath = path.join(repoDir, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
}

function createRepo(initialFiles: Record<string, string> = {}): string {
  const repoDir = createTempDir();
  runGitSync(repoDir, ['init', '-b', 'main']);
  runGitSync(repoDir, ['config', 'user.name', 'Phage Test']);
  runGitSync(repoDir, ['config', 'user.email', 'phage-test@example.com']);
  runGitSync(repoDir, ['config', 'commit.gpgsign', 'false']);
  runGitSync(repoDir, ['config', 'core.autocrlf', 'false']);
  runGitSync(repoDir, ['config', 'core.eol', 'lf']);
  if (Object.keys(initialFiles).length === 0) {
    writeRepoFile(repoDir, 'README.md', '# temp repo\n');
  }
  for (const [relativePath, content] of Object.entries(initialFiles)) {
    writeRepoFile(repoDir, relativePath, content);
  }
  runGitSync(repoDir, ['add', '-A']);
  runGitSync(repoDir, ['commit', '-m', 'initial commit']);
  return repoDir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
});

describe('slugifyModulePath', () => {
  it('strips supported extensions and normalizes separators into hyphenated slugs', () => {
    expect(slugifyModulePath('src/tools/git.ts')).toBe('src-tools-git');
    expect(slugifyModulePath('src/components/App.tsx')).toBe('src-components-app');
    expect(slugifyModulePath('src/utils/math.mts')).toBe('src-utils-math');
    expect(slugifyModulePath('src/utils/legacy.cts')).toBe('src-utils-legacy');
    expect(slugifyModulePath('Src\\Tools\\HTTP_Client.ts')).toBe('src-tools-http-client');
  });

  it('collapses repeated separators and trims redundant hyphens', () => {
    expect(slugifyModulePath('src//tools__git--client.ts')).toBe('src-tools-git-client');
    expect(slugifyModulePath('./src///My File.ts')).toBe('src-my-file');
  });

  it('lowercases and keeps alphanumeric segments', () => {
    expect(slugifyModulePath('Packages/Core/HTTP2Client.ts')).toBe('packages-core-http2client');
  });

  it('falls back to module when nothing alphanumeric remains', () => {
    expect(slugifyModulePath('')).toBe('module');
    expect(slugifyModulePath('___')).toBe('module');
    expect(slugifyModulePath('src/---/')).toBe('src');
    expect(slugifyModulePath('.ts')).toBe('module');
  });
});

describe('buildModuleBranchName', () => {
  it('builds a branch name with the default prefix', () => {
    expect(buildModuleBranchName('src/tools/git.ts')).toBe('nightshift/src-tools-git');
  });

  it('honors a custom prefix', () => {
    expect(buildModuleBranchName('src/tools/git.ts', 'phage')).toBe('phage/src-tools-git');
  });

  it('uses the module fallback slug', () => {
    expect(buildModuleBranchName('___')).toBe('nightshift/module');
  });
});

describe('getCurrentBranch', () => {
  it('returns the current branch name', async () => {
    const repoDir = createRepo();
    await expect(getCurrentBranch(repoDir)).resolves.toBe('main');
  });

  it('reflects a manually checked out branch', async () => {
    const repoDir = createRepo();
    runGitSync(repoDir, ['checkout', '-b', 'feature/demo']);
    await expect(getCurrentBranch(repoDir)).resolves.toBe('feature/demo');
  });

  it('wraps git errors with command details and stderr', async () => {
    const nonRepoDir = createTempDir();
    await expect(getCurrentBranch(nonRepoDir)).rejects.toThrow(
      /Git command failed in .*git rev-parse --abbrev-ref HEAD.*stderr:.*not a git repository/i,
    );
  });
});

describe('ensureModuleBranch', () => {
  it('creates and checks out a new module branch when missing', async () => {
    const repoDir = createRepo();
    const branchName = buildModuleBranchName('src/tools/git.ts');

    const result = await ensureModuleBranch(repoDir, branchName);

    expect(result).toEqual({ branch: branchName, created: true });
    await expect(getCurrentBranch(repoDir)).resolves.toBe(branchName);
  });

  it('reuses an existing module branch without creating a new one', async () => {
    const repoDir = createRepo();
    const branchName = 'nightshift/src-tools-git';

    await ensureModuleBranch(repoDir, branchName);
    runGitSync(repoDir, ['checkout', 'main']);
    const result = await ensureModuleBranch(repoDir, branchName);

    expect(result).toEqual({ branch: branchName, created: false });
    await expect(getCurrentBranch(repoDir)).resolves.toBe(branchName);
    const branches = runGitSync(repoDir, [
      'branch',
      '--list',
      '--format=%(refname:short)',
      branchName,
    ]).trim();
    expect(branches).toBe(branchName);
  });
});

describe('getChangedFiles', () => {
  it('lists tracked edits, untracked nested files, renames, and deletions while excluding ignored files', async () => {
    const repoDir = createRepo({
      '.gitignore': 'ignored.log\ndist/\n',
      'src/tracked.ts': 'export const value = 1;\n',
      'src/to-delete.ts': 'export const removeMe = true;\n',
      'src/to-rename.ts': 'export const renamed = true;\n',
    });

    writeRepoFile(repoDir, 'src/tracked.ts', 'export const value = 2;\n');
    writeRepoFile(repoDir, 'src/new/deep/untracked.ts', 'export const added = true;\n');
    runGitSync(repoDir, ['mv', 'src/to-rename.ts', 'src/renamed.ts']);
    fs.rmSync(path.join(repoDir, 'src/to-delete.ts'));
    writeRepoFile(repoDir, 'ignored.log', 'ignored output\n');
    writeRepoFile(repoDir, 'dist/bundle.js', 'console.log("ignored");\n');

    const changed = await getChangedFiles(repoDir);

    expect(changed).toEqual([
      'src/new/deep/untracked.ts',
      'src/renamed.ts',
      'src/to-delete.ts',
      'src/tracked.ts',
    ]);
  });

  it('parses paths containing spaces without quoting artifacts', async () => {
    const repoDir = createRepo({
      'space file.txt': 'one\n',
    });

    writeRepoFile(repoDir, 'space file.txt', 'two\n');
    writeRepoFile(repoDir, 'nested dir/another file.ts', 'export const x = 1;\n');

    const changed = await getChangedFiles(repoDir);

    expect(changed).toEqual(['nested dir/another file.ts', 'space file.txt']);
  });

  it('returns an empty list when the repository is clean', async () => {
    const repoDir = createRepo();
    await expect(getChangedFiles(repoDir)).resolves.toEqual([]);
  });
});

describe('isCleanWorkingTree', () => {
  it('returns true for a clean repository and ignores gitignored files', async () => {
    const repoDir = createRepo({ '.gitignore': 'ignored.log\n' });
    writeRepoFile(repoDir, 'ignored.log', 'ignored\n');

    await expect(isCleanWorkingTree(repoDir)).resolves.toBe(true);
  });

  it('returns false when tracked or untracked changes exist', async () => {
    const modifiedRepo = createRepo({ 'tracked.txt': 'original\n' });
    writeRepoFile(modifiedRepo, 'tracked.txt', 'modified\n');
    await expect(isCleanWorkingTree(modifiedRepo)).resolves.toBe(false);

    const untrackedRepo = createRepo({ 'tracked.txt': 'original\n' });
    writeRepoFile(untrackedRepo, 'nested/new.txt', 'new\n');
    await expect(isCleanWorkingTree(untrackedRepo)).resolves.toBe(false);
  });
});

describe('resetTargetWorkspace', () => {
  it('reverts tracked changes, removes untracked files, and preserves ignored files', async () => {
    const repoDir = createRepo({
      '.gitignore': 'ignored.log\ncache/\n',
      'src/tracked.ts': 'export const original = true;\n',
    });

    writeRepoFile(repoDir, 'src/tracked.ts', 'export const original = false;\n');
    runGitSync(repoDir, ['add', 'src/tracked.ts']);
    writeRepoFile(repoDir, 'src/untracked/deep/file.ts', 'export const temp = true;\n');
    writeRepoFile(repoDir, 'ignored.log', 'keep me\n');
    writeRepoFile(repoDir, 'cache/keep.json', '{"keep":true}\n');

    await expect(isCleanWorkingTree(repoDir)).resolves.toBe(false);
    await resetTargetWorkspace(repoDir);

    expect(fs.readFileSync(path.join(repoDir, 'src/tracked.ts'), 'utf8')).toBe(
      'export const original = true;\n',
    );
    expect(fs.existsSync(path.join(repoDir, 'src/untracked'))).toBe(false);
    expect(fs.readFileSync(path.join(repoDir, 'ignored.log'), 'utf8')).toBe('keep me\n');
    expect(fs.readFileSync(path.join(repoDir, 'cache/keep.json'), 'utf8')).toBe('{"keep":true}\n');
    await expect(isCleanWorkingTree(repoDir)).resolves.toBe(true);
  });
});

describe('commitTestChanges', () => {
  it('stages and commits all changed files by default', async () => {
    const repoDir = createRepo({
      'src/app.ts': 'export const app = 1;\n',
    });
    writeRepoFile(repoDir, 'src/app.ts', 'export const app = 2;\n');
    writeRepoFile(repoDir, 'tests/new.test.ts', 'export const covered = true;\n');

    const result = await commitTestChanges(repoDir, 'test: cover app module');

    expect(result.committedFiles).toEqual(['src/app.ts', 'tests/new.test.ts']);
    expect(result.commitHash).toMatch(/^[0-9a-f]{40}$/);
    const head = runGitSync(repoDir, ['rev-parse', 'HEAD']).trim();
    expect(result.commitHash).toBe(head);
    const subject = runGitSync(repoDir, ['log', '-1', '--pretty=%s']).trim();
    expect(subject).toBe('test: cover app module');
    await expect(isCleanWorkingTree(repoDir)).resolves.toBe(true);
  });

  it('commits only the explicitly provided files', async () => {
    const repoDir = createRepo({
      'src/a.ts': 'export const a = 1;\n',
      'src/b.ts': 'export const b = 1;\n',
    });
    writeRepoFile(repoDir, 'src/a.ts', 'export const a = 2;\n');
    writeRepoFile(repoDir, 'src/b.ts', 'export const b = 2;\n');

    const result = await commitTestChanges(repoDir, 'test: update module a', ['src/a.ts']);

    expect(result.committedFiles).toEqual(['src/a.ts']);
    const committedNames = runGitSync(repoDir, ['show', '--name-only', '--pretty=format:', 'HEAD'])
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    expect(committedNames).toEqual(['src/a.ts']);
    await expect(getChangedFiles(repoDir)).resolves.toEqual(['src/b.ts']);
  });

  it('falls back to all changed files when the provided file list is empty', async () => {
    const repoDir = createRepo({ 'src/app.ts': 'export const app = 1;\n' });
    writeRepoFile(repoDir, 'src/app.ts', 'export const app = 2;\n');

    const result = await commitTestChanges(repoDir, 'test: commit all', []);

    expect(result.committedFiles).toEqual(['src/app.ts']);
  });

  it('throws an explicit error when there is nothing to commit', async () => {
    const repoDir = createRepo();

    await expect(commitTestChanges(repoDir, 'test: nothing to commit')).rejects.toThrow(
      /Nothing to commit/,
    );
  });
});
