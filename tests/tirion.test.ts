import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
  buildTirionInvocation,
  buildTirionTestPrompt,
  isAllowedTestFile,
  isProviderQuotaError,
  MANDATORY_PERMISSION_MODE,
  parseTirionResultJson,
  rotateTirionAuthKey,
  runTirionWorker,
} from '../src/tools/tirion.js';
import type { RunTirionWorkerOptions, TirionCommandRunner } from '../src/tools/tirion.js';

const REPO_DIR = '/repo';
const PROMPT_INPUT = {
  targetRepoDir: REPO_DIR,
  mutantId: 'mutant-42',
  sourceFile: 'src/math.ts',
  testFile: 'tests/math.test.ts',
  line: 12,
  mutatorName: 'LogicalOperator',
  originalCode: 'a || b',
  mutatedCode: 'a && b',
  sourceExcerpt: 'return a || b;',
  attemptNumber: 2,
};

function makeWorkerOptions(
  runCommand: TirionCommandRunner,
  getChangedFiles: (dir: string) => Promise<string[]>,
  resetWorkspace: (dir: string) => Promise<void>,
  overrides?: Partial<RunTirionWorkerOptions>,
): RunTirionWorkerOptions {
  return {
    targetRepoDir: REPO_DIR,
    prompt: 'fix mutant-42',
    allowedTestFiles: ['tests/math.test.ts'],
    runCommand,
    getChangedFiles,
    resetWorkspace,
    ...overrides,
  };
}

describe('isAllowedTestFile', () => {
  it('accepts test and spec files with normalized separators', () => {
    expect(isAllowedTestFile('tests/math.test.ts')).toBe(true);
    expect(isAllowedTestFile('tests\\math.spec.ts')).toBe(true);
    expect(isAllowedTestFile('./tests/math.test.mts')).toBe(true);
    expect(isAllowedTestFile('src/math.spec.tsx')).toBe(true);
  });

  it('rejects non-test files and empty paths', () => {
    expect(isAllowedTestFile('')).toBe(false);
    expect(isAllowedTestFile('src/math.ts')).toBe(false);
    expect(isAllowedTestFile('package.json')).toBe(false);
    expect(isAllowedTestFile('tests/helper.ts')).toBe(false);
  });

  it('enforces allowedTestFiles when provided', () => {
    expect(isAllowedTestFile('tests/math.test.ts', ['./tests/math.test.ts'])).toBe(true);
    expect(isAllowedTestFile('tests\\math.test.ts', ['tests/math.test.ts'])).toBe(true);
    expect(isAllowedTestFile('tests/other.test.ts', ['tests/math.test.ts'])).toBe(false);
    expect(isAllowedTestFile('src/math.ts', ['src/math.ts'])).toBe(false);
  });
});

describe('buildTirionTestPrompt', () => {
  it('includes mutant details and strict file-scope guardrails', () => {
    const prompt = buildTirionTestPrompt(PROMPT_INPUT);
    expect(prompt).toContain('mutant-42');
    expect(prompt).toContain('src/math.ts');
    expect(prompt).toContain('12');
    expect(prompt).toContain('LogicalOperator');
    expect(prompt).toContain('a || b');
    expect(prompt).toContain('a && b');
    expect(prompt).toContain('return a || b;');
    expect(prompt).toContain('tests/math.test.ts');
    expect(prompt).toContain('Attempt number: 2');
    expect(prompt).toContain('ONLY modify or create tests/math.test.ts');
    expect(prompt).toContain('NEVER modify production files under src/**/*.ts');
    expect(prompt).toContain('package.json');
    expect(prompt).toContain('tsconfig.json');
    expect(prompt).toContain('Do not delete existing tests');
  });
});

describe('buildTirionInvocation', () => {
  it('always passes mandatory permission mode, result-json, and timeout', () => {
    const invocation = buildTirionInvocation({
      targetRepoDir: REPO_DIR,
      prompt: 'fix it',
      env: { CUSTOM_FLAG: '1' },
    });
    expect(invocation.command).toBe('tirion');
    expect(invocation.shell).toBe(false);
    expect(invocation.timeoutMs).toBe(300_000);
    expect(invocation.env.CUSTOM_FLAG).toBe('1');
    expect(invocation.env.TZ).toBe(process.env.TZ);
    expect(invocation.args).toEqual([
      '--prompt',
      'fix it',
      '--prompt-permission-mode',
      MANDATORY_PERMISSION_MODE,
      '--format',
      'result-json',
      '--timeout',
      '300',
      '--no-memory-auto-save',
      '--deny-tool',
      'shell',
      '--deny-tool',
      'memory',
    ]);
  });

  it('appends reasoning effort, floors timeout, and clamps minimum timeout', () => {
    const invocation = buildTirionInvocation({
      targetRepoDir: REPO_DIR,
      prompt: 'fix it',
      command: 'custom-tirion',
      reasoningEffort: 'high',
      timeoutMs: 90_500,
    });
    expect(invocation.command).toBe('custom-tirion');
    expect(invocation.timeoutMs).toBe(90_500);
    expect(invocation.args).toContain('--reasoning-effort');
    expect(invocation.args[invocation.args.indexOf('--reasoning-effort') + 1]).toBe('high');
    expect(invocation.args[invocation.args.indexOf('--timeout') + 1]).toBe('90');
    expect(invocation.args[invocation.args.indexOf('--prompt-permission-mode') + 1]).toBe('fail-on-ask');

    const tiny = buildTirionInvocation({ targetRepoDir: REPO_DIR, prompt: 'x', timeoutMs: 500 });
    expect(tiny.args[tiny.args.indexOf('--timeout') + 1]).toBe('1');
  });
});

describe('parseTirionResultJson', () => {
  it('parses session id and micro-dollar cost', () => {
    const parsed = parseTirionResultJson(
      JSON.stringify({
        session_id: 'sess-1',
        cost: { input_tokens: 120, output_tokens: 30, estimated_usd_micros: 2_500 },
      }),
    );
    expect(parsed.sessionId).toBe('sess-1');
    expect(parsed.usage?.inputTokens).toBe(120);
    expect(parsed.usage?.outputTokens).toBe(30);
    expect(parsed.usage?.usd).toBeCloseTo(0.0025);
  });

  it('supports camelCase fields and direct usd', () => {
    const parsed = parseTirionResultJson(
      JSON.stringify({ sessionId: 'sess-2', cost: { inputTokens: 5, outputTokens: 7, usd: 1.25 } }),
    );
    expect(parsed.sessionId).toBe('sess-2');
    expect(parsed.usage).toEqual({ inputTokens: 5, outputTokens: 7, usd: 1.25 });
  });

  it('extracts usage.turn tokens including reasoning tokens from Tirion result-json format', () => {
    const parsed = parseTirionResultJson(
      JSON.stringify({
        session_id: 'sess-real',
        usage: {
          turn: {
            input_tokens: 13104,
            output_tokens: 15,
            reasoning_output_tokens: 25,
            estimated_usd_micros: null,
          },
        },
      }),
    );
    expect(parsed.sessionId).toBe('sess-real');
    expect(parsed.usage).toEqual({ inputTokens: 13104, outputTokens: 40 });
  });

  it('finds the last JSON line in noisy output and tolerates malformed output', () => {
    const noisy = [
      'starting worker...',
      'some log line',
      JSON.stringify({ session_id: 'sess-3', cost: { input_tokens: 1 } }),
      'done',
    ].join('\n');
    const parsed = parseTirionResultJson(noisy);
    expect(parsed.sessionId).toBe('sess-3');
    expect(parsed.usage?.inputTokens).toBe(1);
    expect(parseTirionResultJson('not json at all')).toEqual({});
    expect(parseTirionResultJson('{"broken": ')).toEqual({});
  });
});

describe('runTirionWorker', () => {
  it('succeeds on authorized test edits without rollback', async () => {
    const stdout = JSON.stringify({
      session_id: 'sess-happy',
      cost: { input_tokens: 10, output_tokens: 20, estimated_usd_micros: 3_000 },
    });
    const runnerImpl: TirionCommandRunner = () => Promise.resolve({ stdout, stderr: '', exitCode: 0 });
    const runCommand = vi.fn(runnerImpl);
    const changedImpl = (_dir: string): Promise<string[]> => Promise.resolve(['tests/math.test.ts']);
    const getChangedFiles = vi.fn(changedImpl);
    const resetImpl = (_dir: string): Promise<void> => Promise.resolve();
    const resetWorkspace = vi.fn(resetImpl);

    const result = await runTirionWorker(makeWorkerOptions(runCommand, getChangedFiles, resetWorkspace));

    expect(result.success).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.changedFiles).toEqual(['tests/math.test.ts']);
    expect(result.unauthorizedFiles).toEqual([]);
    expect(result.rolledBack).toBe(false);
    expect(result.sessionId).toBe('sess-happy');
    expect(result.usage?.usd).toBeCloseTo(0.003);
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(resetWorkspace).not.toHaveBeenCalled();
  });

  it('rolls back when an unauthorized production file is touched', async () => {
    const runnerImpl: TirionCommandRunner = () => Promise.resolve({ stdout: '{}', stderr: '', exitCode: 0 });
    const runCommand = vi.fn(runnerImpl);
    const changedImpl = (_dir: string): Promise<string[]> =>
      Promise.resolve(['tests/math.test.ts', 'src/math.ts']);
    const getChangedFiles = vi.fn(changedImpl);
    const resetImpl = (_dir: string): Promise<void> => Promise.resolve();
    const resetWorkspace = vi.fn(resetImpl);

    const result = await runTirionWorker(makeWorkerOptions(runCommand, getChangedFiles, resetWorkspace));

    expect(result.success).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(result.unauthorizedFiles).toEqual(['src/math.ts']);
    expect(result.failureReason).toContain('unauthorized');
    expect(resetWorkspace).toHaveBeenCalledTimes(1);
    expect(resetWorkspace).toHaveBeenCalledWith(REPO_DIR);
  });

  it('rolls back dirty test edits on non-zero exit code', async () => {
    const runnerImpl: TirionCommandRunner = () =>
      Promise.resolve({ stdout: 'some stdout', stderr: 'boom', exitCode: 2 });
    const runCommand = vi.fn(runnerImpl);
    const changedImpl = (_dir: string): Promise<string[]> => Promise.resolve(['tests/math.test.ts']);
    const getChangedFiles = vi.fn(changedImpl);
    const resetImpl = (_dir: string): Promise<void> => Promise.resolve();
    const resetWorkspace = vi.fn(resetImpl);

    const result = await runTirionWorker(makeWorkerOptions(runCommand, getChangedFiles, resetWorkspace));

    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(2);
    expect(result.rolledBack).toBe(true);
    expect(result.unauthorizedFiles).toEqual([]);
    expect(result.failureReason).toContain('2');
    expect(resetWorkspace).toHaveBeenCalledTimes(1);
  });

  it('strips huge result-json telemetry from failure reasons and isolates secret env vars', async () => {
    const prevKeys = process.env['PHAGE_TIRION_API_KEYS'];
    const prevSonar = process.env['SONAR_TOKEN'];
    process.env['PHAGE_TIRION_API_KEYS'] = 'secret-a,secret-b';
    process.env['SONAR_TOKEN'] = 'secret-sonar';
    try {
      const invocation = buildTirionInvocation({ targetRepoDir: REPO_DIR, prompt: 'test prompt' });
      expect(invocation.env['PHAGE_TIRION_API_KEYS']).toBeUndefined();
      expect(invocation.env['SONAR_TOKEN']).toBeUndefined();
      expect(invocation.args.join(' ')).toContain('fail-on-ask');

      const hugeTelemetry = JSON.stringify({
        schema_version: 1,
        outcome: { status: 'failed' },
        error: 'rate_limit_error: quota reached',
        padding: 'x'.repeat(20_000),
      });
      const runnerImpl: TirionCommandRunner = () =>
        Promise.resolve({ stdout: `tirion: failed\n${hugeTelemetry}`, stderr: '', exitCode: 1 });
      const result = await runTirionWorker(
        makeWorkerOptions(
          vi.fn(runnerImpl),
          vi.fn(() => Promise.resolve([])),
          vi.fn(() => Promise.resolve()),
        ),
      );
      expect(result.success).toBe(false);
      expect(result.failureReason?.length).toBeLessThan(1_800);
      expect(result.failureReason).toContain('rate_limit_error: quota reached');
      expect(result.failureReason).not.toContain('xxxx');
    } finally {
      if (prevKeys === undefined) delete process.env['PHAGE_TIRION_API_KEYS'];
      else process.env['PHAGE_TIRION_API_KEYS'] = prevKeys;
      if (prevSonar === undefined) delete process.env['SONAR_TOKEN'];
      else process.env['SONAR_TOKEN'] = prevSonar;
    }
  });

  it('fails without rollback when no files changed', async () => {
    const runnerImpl: TirionCommandRunner = () => Promise.resolve({ stdout: '{}', stderr: '', exitCode: 0 });
    const runCommand = vi.fn(runnerImpl);
    const changedImpl = (_dir: string): Promise<string[]> => Promise.resolve([]);
    const getChangedFiles = vi.fn(changedImpl);
    const resetImpl = (_dir: string): Promise<void> => Promise.resolve();
    const resetWorkspace = vi.fn(resetImpl);

    const result = await runTirionWorker(makeWorkerOptions(runCommand, getChangedFiles, resetWorkspace));

    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(0);
    expect(result.changedFiles).toEqual([]);
    expect(result.unauthorizedFiles).toEqual([]);
    expect(result.rolledBack).toBe(false);
    expect(result.failureReason).toBe('Tirion finished without modifying any test file.');
    expect(resetWorkspace).not.toHaveBeenCalled();
  });

  it('cleans up dirty workspace when runner throws', async () => {
    const runnerImpl: TirionCommandRunner = () => Promise.reject(new Error('spawn tirion ENOENT'));
    const runCommand = vi.fn(runnerImpl);
    const changedImpl = (_dir: string): Promise<string[]> => Promise.resolve(['tests/math.test.ts']);
    const getChangedFiles = vi.fn(changedImpl);
    const resetImpl = (_dir: string): Promise<void> => Promise.resolve();
    const resetWorkspace = vi.fn(resetImpl);

    const result = await runTirionWorker(makeWorkerOptions(runCommand, getChangedFiles, resetWorkspace));

    expect(result.success).toBe(false);
    expect(result.rolledBack).toBe(true);
    expect(result.failureReason).toContain('ENOENT');
    expect(resetWorkspace).toHaveBeenCalledTimes(1);
  });

  it('does not roll back when runner throws on a clean workspace', async () => {
    const runnerImpl: TirionCommandRunner = () => Promise.reject(new Error('spawn tirion ENOENT'));
    const runCommand = vi.fn(runnerImpl);
    const changedImpl = (_dir: string): Promise<string[]> => Promise.resolve([]);
    const getChangedFiles = vi.fn(changedImpl);
    const resetImpl = (_dir: string): Promise<void> => Promise.resolve();
    const resetWorkspace = vi.fn(resetImpl);

    const result = await runTirionWorker(makeWorkerOptions(runCommand, getChangedFiles, resetWorkspace));

    expect(result.success).toBe(false);
    expect(result.rolledBack).toBe(false);
    expect(resetWorkspace).not.toHaveBeenCalled();
  });
});

describe('isProviderQuotaError and rotateTirionAuthKey', () => {
  it('detects provider quota and rate limit errors cleanly', () => {
    expect(isProviderQuotaError(undefined)).toBe(false);
    expect(isProviderQuotaError('syntax error in test file')).toBe(false);
    expect(isProviderQuotaError('rejected request (rate_limit_error): used free allowance')).toBe(true);
    expect(isProviderQuotaError('code: free_tier_limit_reached')).toBe(true);
  });

  it('pipes new credentials via stdin without exposing them in args', async () => {
    await expect(rotateTirionAuthKey({ apiKey: '   ' })).rejects.toThrow(/empty/i);

    const written: string[] = [];
    const seenArgs: string[][] = [];
    const mockSpawn = (cmd: string, args: readonly string[]): ChildProcess => {
      seenArgs.push([cmd, ...args]);
      const proc = new EventEmitter() as EventEmitter & {
        stdin: { end: (chunk: string) => void };
        stderr: EventEmitter & { setEncoding: () => void };
      };
      const stderrEmitter = new EventEmitter() as EventEmitter & { setEncoding: () => void };
      stderrEmitter.setEncoding = () => undefined;
      proc.stderr = stderrEmitter;
      proc.stdin = {
        end: (chunk: string) => {
          written.push(chunk);
          queueMicrotask(() => proc.emit('close', 0));
        },
      };
      return proc as unknown as ChildProcess;
    };

    await rotateTirionAuthKey({ apiKey: 'secret-token-2', providerProfile: 'custom', spawnFn: mockSpawn });
    expect(seenArgs[0]).toEqual(['tirion', 'auth', 'set', 'custom']);
    expect(written).toEqual(['secret-token-2\n']);

    const failSpawn = (): ChildProcess => {
      const proc = new EventEmitter() as EventEmitter & {
        stdin: { end: () => void };
        stderr: EventEmitter & { setEncoding: () => void };
      };
      const stderrEmitter = new EventEmitter() as EventEmitter & { setEncoding: () => void };
      stderrEmitter.setEncoding = () => undefined;
      proc.stderr = stderrEmitter;
      proc.stdin = {
        end: () => {
          stderrEmitter.emit('data', 'bad store');
          queueMicrotask(() => proc.emit('close', 1));
        },
      };
      return proc as unknown as ChildProcess;
    };

    await expect(rotateTirionAuthKey({ apiKey: 'secret-token-3', spawnFn: failSpawn })).rejects.toThrow(/bad store/);
  });
});
