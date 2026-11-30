import { readFileSync } from 'node:fs';
import { main } from './cli.mts';

process.exitCode = main(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  now: () => new Date(),
  // Read lazily: only `pre-push` needs it, and `record` may run on a terminal.
  stdin: () => readFileSync(0, 'utf8'),
});
