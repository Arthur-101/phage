import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildStrykerInvocation,
  filterAndRankMutants,
  inferTestFile,
  parseStrykerReport,
  parseStrykerReportJson,
  runStrykerScoped,
  verifySingleMutantKilled,
} from '../src/tools/stryker.js';
import type { ParsedMutant, StrykerCommandRunner } from '../src/tools/stryker.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'stryker-test-'));
  tempDirs.push(dir);
  return dir;
}

function writeFile(root: string, relative: string, content: string): void {
  const full = path.join(root, relative);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function makeMutant(overrides: Partial<ParsedMutant>): ParsedMutant {
  return {
    id: 'm-1',
    file: 'src/a.ts',
    mutatorName: 'LogicalOperator',
    replacement: '&&',
    status: 'Survived',
    line: 10,
    column: 5,
    endLine: 10,
    endColumn: 7,
    originalCode: '||',
    sourceLine: 'if (a || b) {',
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('buildStrykerInvocation', () => {
  it('uses local stryker.js with node and TZ=UTC', () => {
    const dir = makeTempDir();
    writeFile(dir, 'node_modules/@stryker-mutator/core/bin/stryker.js', '');
    const inv = buildStrykerInvocation({
      targetRepoDir: dir,
      mutateTarget: 'src/a.ts:1-5',
      testFiles: ['tests/a.test.ts', 'tests/b.test.ts'],
    });
    expect(inv.command).toBe(process.execPath);
    expect(inv.shell).toBe(false);
    expect(inv.env.TZ).toBe('UTC');
    expect(inv.args).toEqual([
      path.join(dir, 'node_modules', '@stryker-mutator', 'core', 'bin', 'stryker.js'),
      'run',
      '--mutate',
      'src/a.ts:1-5',
      '--reporters',
      'json',
      '--testFiles',
      'tests/a.test.ts,tests/b.test.ts',
    ]);
    expect(inv.args.some((a) => a.includes('jsonReporter'))).toBe(false);
  });

  it('falls back to npx when stryker.js missing', () => {
    const dir = makeTempDir();
    const inv = buildStrykerInvocation({ targetRepoDir: dir, mutateTarget: 'src/a.ts:1-1', reporters: ['json', 'clear-text'] });
    expect(inv.command).toBe(process.platform === 'win32' ? 'npx.cmd' : 'npx');
    expect(inv.shell).toBe(process.platform === 'win32');
    expect(inv.args).toEqual(['stryker', 'run', '--mutate', 'src/a.ts:1-1', '--reporters', 'json,clear-text']);
  });
});

describe('parseStrykerReport', () => {
  it('computes counts and mutation score from report JSON', () => {
    const raw = {
      files: {
        'src\\a.ts': {
          source: 'const a = 1;\nif (x || y) {\n  return a;\n}\n',
          mutants: [
            { id: '1', mutatorName: 'LogicalOperator', replacement: '&&', status: 'Killed', location: { start: { line: 2, column: 7 }, end: { line: 2, column: 9 } } },
            { id: '2', mutatorName: 'LogicalOperator', replacement: '&&', status: 'Timeout', location: { start: { line: 2, column: 7 }, end: { line: 2, column: 9 } } },
            { id: '3', mutatorName: 'LogicalOperator', replacement: '&&', status: 'Survived', location: { start: { line: 2, column: 7 }, end: { line: 2, column: 9 } } },
            { id: '4', mutatorName: 'StringLiteral', replacement: '""', status: 'NoCoverage', location: { start: { line: 1, column: 11 }, end: { line: 1, column: 12 } } },
            { id: '5', mutatorName: 'BlockStatement', replacement: '{}', status: 'CompileError', location: { start: { line: 2, column: 11 }, end: { line: 4, column: 2 } } },
          ],
        },
      },
    };
    const summary = parseStrykerReportJson(raw);
    expect(summary.totalMutants).toBe(5);
    expect(summary.killedCount).toBe(1);
    expect(summary.timeoutCount).toBe(1);
    expect(summary.survivedCount).toBe(1);
    expect(summary.noCoverageCount).toBe(1);
    expect(summary.compileErrorCount).toBe(1);
    expect(summary.validMutants).toBe(4);
    expect(summary.mutationScore).toBe(50);
    expect(summary.undetectedMutants).toHaveLength(2);
    expect(summary.undetectedMutants[0]?.file).toBe('src/a.ts');
    expect(summary.undetectedMutants[0]?.sourceLine).toBe('if (x || y) {');
    expect(summary.undetectedMutants[0]?.originalCode).toBe('||');
    expect(summary.undetectedMutants[1]?.originalCode).toBe('1');
  });

  it('slices multi-line originalCode including CRLF and handles empty report', () => {
    const raw = {
      files: {
        'src/b.ts': {
          source: 'function f() {\r\n  if (x) {\r\n    return 1;\r\n  }\r\n}\r\n',
          mutants: [
            { id: 'm', mutatorName: 'BlockStatement', replacement: '{}', status: 'Survived', location: { start: { line: 2, column: 10 }, end: { line: 4, column: 4 } } },
          ],
        },
      },
    };
    const summary = parseStrykerReportJson(raw);
    expect(summary.undetectedMutants[0]?.originalCode).toBe('{\n    return 1;\n  }');
    expect(parseStrykerReportJson({}).mutationScore).toBe(0);
  });

  it('reads report from disk', () => {
    const dir = makeTempDir();
    writeFile(dir, 'reports/mutation.json', JSON.stringify({ files: {} }));
    expect(parseStrykerReport(path.join(dir, 'reports/mutation.json')).totalMutants).toBe(0);
  });
});

describe('filterAndRankMutants', () => {
  it('drops noisy string literals and ranks tiers', () => {
    const mutants: ParsedMutant[] = [
      makeMutant({ id: 'noisy', mutatorName: 'StringLiteral', sourceLine: 'console.log("hi");', status: 'Survived' }),
      makeMutant({ id: 'err', mutatorName: 'StringLiteral', sourceLine: 'throw new Error("x");', status: 'Survived' }),
      makeMutant({ id: 'logger', mutatorName: 'StringLiteral', sourceLine: 'logger.warn("hi");', status: 'Survived' }),
      makeMutant({ id: 'functional', mutatorName: 'StringLiteral', sourceLine: 'const x = "ok";', status: 'Survived' }),
      makeMutant({ id: 't3', mutatorName: 'BooleanLiteral', file: 'src/a.ts', line: 2, status: 'Survived' }),
      makeMutant({ id: 't2', mutatorName: 'BlockStatement', file: 'src/a.ts', line: 5, status: 'Survived' }),
      makeMutant({ id: 't1', mutatorName: 'ConditionalExpression', file: 'src/a.ts', line: 9, status: 'NoCoverage' }),
      makeMutant({ id: 't1s', mutatorName: 'EqualityOperator', file: 'src/b.ts', line: 1, status: 'Survived' }),
    ];
    const ranked = filterAndRankMutants(mutants, { limit: 10 });
    expect(ranked.map((m) => m.id)).toEqual(['t1s', 't1', 't2', 't3', 'functional']);
    const limited = filterAndRankMutants(mutants, { limit: 2 });
    expect(limited).toHaveLength(2);
    const noCovExcluded = filterAndRankMutants(mutants, { includeNoCoverage: false, limit: 10 });
    expect(noCovExcluded.some((m) => m.id === 't1')).toBe(false);
    const defaultLimited = filterAndRankMutants(mutants);
    expect(defaultLimited.length).toBeLessThanOrEqual(8);
  });
});

describe('runStrykerScoped and verifySingleMutantKilled', () => {
  function reportWith(status: string, line: number): string {
    return JSON.stringify({
      files: {
        'src/a.ts': {
          source: 'const a = 1;\nif (a) {\n  return a;\n}\n',
          mutants: [
            { id: 'x', mutatorName: 'LogicalOperator', replacement: '&&', status, location: { start: { line, column: 1 }, end: { line, column: 2 } } },
          ],
        },
      },
    });
  }

  it('throws when non-zero exit and no report', async () => {
    const dir = makeTempDir();
    const runCommand: StrykerCommandRunner = () => Promise.resolve({ stdout: 'out', stderr: 'bad', exitCode: 1 });
    await expect(
      runStrykerScoped({ targetRepoDir: dir, mutateTarget: 'src/a.ts:1-1', runCommand }),
    ).rejects.toThrow(/code 1/);
  });

  it('allows threshold failure when report exists', async () => {
    const dir = makeTempDir();
    writeFile(dir, 'reports/mutation.json', reportWith('Survived', 2));
    const runCommand: StrykerCommandRunner = () => Promise.resolve({ stdout: '', stderr: 'threshold', exitCode: 1 });
    const result = await runStrykerScoped({
      targetRepoDir: dir,
      mutateTarget: 'src/a.ts:1-1',
      allowThresholdFailure: true,
      runCommand,
    });
    expect(result.summary.survivedCount).toBe(1);
  });

  it('verifySingleMutantKilled returns killed true and false correctly', async () => {
    const dir = makeTempDir();
    const captured: string[][] = [];
    const killer: StrykerCommandRunner = (_cmd, args) => {
      captured.push([...args]);
      writeFile(dir, 'reports/mutation.json', reportWith('Killed', 2));
      return Promise.resolve({ stdout: '', stderr: '', exitCode: 0 });
    };
    const killed = await verifySingleMutantKilled({ targetRepoDir: dir, file: 'src/a.ts', line: 2, runCommand: killer });
    expect(killed.killed).toBe(true);
    expect(killed.remainingMutants).toHaveLength(0);
    expect(captured[0]).toContain('src/a.ts:2-2');

    const survivor: StrykerCommandRunner = () => {
      writeFile(dir, 'reports/mutation.json', reportWith('Survived', 2));
      return Promise.resolve({ stdout: '', stderr: '', exitCode: 0 });
    };
    const survived = await verifySingleMutantKilled({
      targetRepoDir: dir,
      file: 'src/a.ts',
      line: 2,
      mutatorName: 'LogicalOperator',
      runCommand: survivor,
    });
    expect(survived.killed).toBe(false);
    expect(survived.remainingMutants).toHaveLength(1);

    const staleFailure: StrykerCommandRunner = () => Promise.resolve({ stdout: '', stderr: 'runner error', exitCode: 1 });
    await expect(
      verifySingleMutantKilled({ targetRepoDir: dir, file: 'src/a.ts', line: 2, runCommand: staleFailure }),
    ).rejects.toThrow(/code 1/);
  });
});

describe('inferTestFile', () => {
  it('finds nested tests, co-located, flattened, parent-group and fallback', () => {
    const dir = makeTempDir();
    writeFile(dir, 'tests/fields/CronDayOfMonth.test.ts', '');
    expect(inferTestFile(dir, 'src/fields/CronDayOfMonth.ts')).toBe('tests/fields/CronDayOfMonth.test.ts');

    const dir2 = makeTempDir();
    writeFile(dir2, 'src/utils/foo.spec.ts', '');
    expect(inferTestFile(dir2, 'src/utils/foo.ts')).toBe('src/utils/foo.spec.ts');

    const dir3 = makeTempDir();
    writeFile(dir3, 'tests/bar.test.ts', '');
    expect(inferTestFile(dir3, './src/deep/bar.ts')).toBe('tests/bar.test.ts');

    const dir4 = makeTempDir();
    writeFile(dir4, 'tests/CronFieldCollection.test.ts', '');
    writeFile(dir4, 'tests/CronField.test.ts', '');
    expect(inferTestFile(dir4, 'src/fields/CronDayOfMonth.ts')).toBe('tests/CronField.test.ts');

    const dir5 = makeTempDir();
    expect(inferTestFile(dir5, 'src/fields/CronDayOfMonth.ts')).toBe('tests/fields/CronDayOfMonth.test.ts');
  });
});
