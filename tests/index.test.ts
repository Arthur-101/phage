import { describe, expect, it } from 'vitest';
import { parseDotEnvContent, parseShiftCliArgs, parseShiftCommand } from '../src/index.js';

describe('parseShiftCommand', () => {
  it('defaults to start when no subcommand is provided', () => {
    expect(parseShiftCommand(['node', 'dist/index.js'])).toBe('start');
  });

  it('parses valid subcommands', () => {
    expect(parseShiftCommand(['node', 'dist/index.js', 'start'])).toBe('start');
    expect(parseShiftCommand(['node', 'dist/index.js', 'resume'])).toBe('resume');
    expect(parseShiftCommand(['node', 'dist/index.js', 'report'])).toBe('report');
  });

  it('throws on unsupported subcommands', () => {
    expect(() => parseShiftCommand(['node', 'dist/index.js', 'invalid'])).toThrow(
      'Unsupported command "invalid"',
    );
  });
});

describe('parseDotEnvContent', () => {
  it('parses keys, strips quotes, and skips comments and blanks', () => {
    const parsed = parseDotEnvContent(
      [
        '# comment line',
        '',
        'SONAR_TOKEN=abc123',
        'PHAGE_TARGET_REPO_DIR="C:\\repo path"',
        "PHAGE_SHIFT_ID='shift-9'",
        'export PHAGE_MAX_FILES=7',
        'EMPTY=',
      ].join('\n'),
    );
    expect(parsed['SONAR_TOKEN']).toBe('abc123');
    expect(parsed['PHAGE_TARGET_REPO_DIR']).toBe('C:\\repo path');
    expect(parsed['PHAGE_SHIFT_ID']).toBe('shift-9');
    expect(parsed['PHAGE_MAX_FILES']).toBe('7');
    expect(parsed['EMPTY']).toBe('');
    expect(parsed['# comment line']).toBeUndefined();
  });
});

describe('parseShiftCliArgs', () => {
  it('reads flags and defaults the repo dir to cwd', () => {
    const options = parseShiftCliArgs(['node', 'dist/index.js', 'start'], {});
    expect(options.mode).toBe('start');
    expect(typeof options.targetRepoDir).toBe('string');
  });

  it('reads env defaults and lets flags win', () => {
    const env = {
      PHAGE_TARGET_REPO_DIR: 'E:\\env-repo',
      PHAGE_SHIFT_ID: 'env-shift',
      PHAGE_MAX_FILES: '4',
      PHAGE_TARGET_FILES: 'src/a.ts,src/b.ts',
      SONAR_BRANCH: 'env-branch',
    };
    const fromEnv = parseShiftCliArgs(['node', 'dist/index.js', 'resume'], env);
    expect(fromEnv.mode).toBe('resume');
    expect(fromEnv.shiftId).toBe('env-shift');
    expect(fromEnv.maxFiles).toBe(4);
    expect(fromEnv.targetFiles).toEqual(['src/a.ts', 'src/b.ts']);
    expect(fromEnv.sonarBranch).toBe('env-branch');

    const fromFlags = parseShiftCliArgs(
      [
        'node',
        'dist/index.js',
        'report',
        '--repo',
        'E:\\flag-repo',
        '--shift-id',
        'flag-shift',
        '--max-files',
        '9',
        '--max-mutants',
        '3',
        '--files',
        'src/c.ts',
      ],
      env,
    );
    expect(fromFlags.mode).toBe('report');
    expect(fromFlags.shiftId).toBe('flag-shift');
    expect(fromFlags.maxFiles).toBe(9);
    expect(fromFlags.maxMutantsToProcess).toBe(3);
    expect(fromFlags.targetFiles).toEqual(['src/c.ts']);
    expect(fromFlags.targetRepoDir.endsWith('flag-repo')).toBe(true);
  });

  it('supports .env.example duration/budget/sonar variables and --target/--hours/--max-usd/--reasoning-effort', () => {
    const fromDotEnv = parseShiftCliArgs(['node', 'dist/index.js', 'start'], {
      TARGET_REPO_DIR: 'E:\\targets\\cron-parser',
      SHIFT_DURATION_MINUTES: '360',
      SHIFT_SPEND_BUDGET_USD: '10.00',
      SONAR_TOKEN: 'test-token',
      TARGET_SONAR_ORG: 'my-org',
      TARGET_SONAR_PROJECT_KEY: 'my-proj',
    });
    expect(fromDotEnv.targetRepoDir.endsWith('cron-parser')).toBe(true);
    expect(fromDotEnv.maxDurationMs).toBe(360 * 60 * 1000);
    expect(fromDotEnv.budget).toEqual({ maxRunUsd: 10 });
    expect(fromDotEnv.sonarConfig?.projectKey).toBe('my-proj');
    expect(fromDotEnv.sonarConfig?.organization).toBe('my-org');

    const fromFlags = parseShiftCliArgs(
      [
        'node',
        'dist/index.js',
        'start',
        '--target',
        'E:\\custom-target',
        '--hours',
        '2',
        '--max-tokens',
        '50000',
        '--max-usd',
        '4.5',
        '--reasoning-effort',
        'max',
      ],
      {},
    );
    expect(fromFlags.targetRepoDir.endsWith('custom-target')).toBe(true);
    expect(fromFlags.maxDurationMs).toBe(2 * 60 * 60 * 1000);
    expect(fromFlags.budget).toEqual({ maxRunTokens: 50000, maxRunUsd: 4.5 });
    expect(fromFlags.reasoningEffort).toBe('max');

    const withKeys = parseShiftCliArgs(['node', 'dist/index.js', 'start'], {
      PHAGE_TIRION_API_KEYS: ' k1 , , k2 , k3 ',
      PHAGE_TIRION_PROVIDER_PROFILE: 'tokenharbor',
    });
    expect(withKeys.tirionApiKeys).toEqual(['k1', 'k2', 'k3']);
    expect(withKeys.tirionProviderProfile).toBe('tokenharbor');
  });
});