import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type ShiftCommand = 'start' | 'resume' | 'report';

export function parseShiftCommand(argv: readonly string[]): ShiftCommand {
  const raw = argv[2] ?? 'start';
  if (raw === 'start' || raw === 'resume' || raw === 'report') {
    return raw;
  }
  throw new Error(`Unsupported command "${raw}". Expected "start", "resume", or "report".`);
}

function main(): void {
  const command = parseShiftCommand(process.argv);
  process.stdout.write(`Phage CLI initialized (command=${command}).\n`);
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (typeof entry !== 'string' || entry.length === 0) {
    return false;
  }
  return pathToFileURL(path.resolve(entry)).href === import.meta.url;
}

if (isMainModule()) {
  main();
}
