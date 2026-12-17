import { describe, expect, it } from 'vitest';
import { parseShiftCommand } from '../src/index.js';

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
