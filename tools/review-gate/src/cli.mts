import { parseArgs } from 'node:util';
import { join } from 'node:path';
import {
  EMPTY_DIGEST,
  changedPathsRange,
  changedPathsStaged,
  changedPathsUnstaged,
  digestRange,
  digestStaged,
  mergeBase,
} from './digest.mts';
import {
  GateEnvError,
  assertGitVersion,
  createGit,
  parseSha,
  type Git,
} from './git.mts';
import { isReviewerName, readMarker, writeMarker } from './marker.mts';
import { evidenceProblems, requiredReviewers } from './policy.mts';

export interface Io {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  out(line: string): void;
  err(line: string): void;
  now(): Date;
}

export const EXIT_OK = 0;
/** No evidence, or evidence that does not cover the change. */
export const EXIT_REFUSED = 1;
/** Usage or environment problem: the gate cannot decide, so it refuses. */
export const EXIT_ERROR = 2;

const RECORD_HINT =
  'node tools/review-gate/src/bin.mts record --reviewer code-reviewer ' +
  '[--reviewer security-reviewer] --open-critical 0 --open-high 0';

const USAGE = `usage:
  review-gate record --reviewer <name>... --open-critical <n> --open-high <n> [--report <path>] [--session <id>]
  review-gate check --commit <sha>`;

export function main(argv: readonly string[], io: Io): number {
  try {
    const [command, ...args] = argv;
    if (command === 'record') return record(args, io);
    if (command === 'check') return check(args, io);
    throw new GateEnvError(USAGE);
  } catch (error) {
    if (error instanceof GateEnvError) {
      io.err(printable(`review-gate: ${error.message}`));
      return EXIT_ERROR;
    }
    throw error;
  }
}

/** Records review evidence for the staged change set against origin/main. */
function record(args: readonly string[], io: Io): number {
  const options = parseRecordArgs(args);
  const git = openGit(io);
  if (changedPathsUnstaged(git).length > 0) {
    return refuse(
      io,
      'tracked files have unstaged changes; stage what was reviewed, stash the rest',
    );
  }
  const head = headCommit(git);
  const base = mergeBase(git, 'HEAD');
  const digest = digestStaged(git, base);
  if (digest === EMPTY_DIGEST) {
    return refuse(io, 'nothing to record: no changes against origin/main');
  }
  const problems = evidenceProblems(
    options,
    requiredReviewers(changedPathsStaged(git, base)),
  );
  if (problems.length > 0) {
    return refuse(io, problems.join('; '));
  }
  writeMarker(markerDir(git), {
    version: 1,
    digest,
    base,
    head,
    branch: git.text(['branch', '--show-current']) || null,
    ...options,
    recordedAt: io.now().toISOString(),
  });
  io.out(`review-gate: recorded ${options.reviewers.join(', ')} for ${digest}`);
  return EXIT_OK;
}

/** Exit 0 when recorded, clean evidence covers `--commit` against origin/main. */
function check(args: readonly string[], io: Io): number {
  const commit = parseSha(parseCheckArgs(args));
  const git = openGit(io);
  const base = mergeBase(git, commit);
  const digest = digestRange(git, base, commit);
  if (digest === EMPTY_DIGEST) {
    io.out(`review-gate: ${commit} has no changes against origin/main`);
    return EXIT_OK;
  }
  const result = readMarker(markerDir(git), digest);
  if (result.status !== 'ok') {
    const why =
      result.status === 'missing' ? 'no review recorded' : result.reason;
    return refuse(
      io,
      `${why} for these exact changes (${digest}); after a clean review run:\n  ${RECORD_HINT}\n` +
        'If a commit hook rewrote files after `record`, review the result and record again.',
    );
  }
  const problems = evidenceProblems(
    result.marker,
    requiredReviewers(changedPathsRange(git, base, commit)),
  );
  if (problems.length > 0) {
    return refuse(io, `${problems.join('; ')} (${digest})`);
  }
  io.out(
    `review-gate: review recorded ${result.marker.recordedAt} covers ${commit}`,
  );
  return EXIT_OK;
}

function openGit(io: Io): Git {
  const git = createGit(io.cwd, io.env);
  assertGitVersion(git.text(['version']));
  return git;
}

/** Shared by every worktree; never inside the working tree, never committed. */
function markerDir(git: Git): string {
  const common = git.text([
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  return join(common, 'review-markers');
}

/** The commit HEAD points at; fails closed with a hint when there is none yet. */
function headCommit(git: Git): string {
  try {
    return git.text([
      'rev-parse',
      '--verify',
      '--end-of-options',
      'HEAD^{commit}',
    ]);
  } catch (error) {
    throw new GateEnvError(
      `HEAD has no commit yet; commit something first (${(error as Error).message})`,
    );
  }
}

function refuse(io: Io, message: string): number {
  io.err(printable(`review-gate: ${message}`));
  return EXIT_REFUSED;
}

/** Escapes control characters (except newline and tab) so output cannot drive the terminal. */
function printable(text: string): string {
  return Array.from(text, (char) => {
    const code = char.charCodeAt(0);
    const control =
      (code < 0x20 && char !== '\n' && char !== '\t') ||
      (code >= 0x7f && code <= 0x9f);
    return control ? `\\u${code.toString(16).padStart(4, '0')}` : char;
  }).join('');
}

function parseRecordArgs(args: readonly string[]) {
  const { values } = parse(args, {
    reviewer: { type: 'string', multiple: true },
    'open-critical': { type: 'string' },
    'open-high': { type: 'string' },
    report: { type: 'string' },
    session: { type: 'string' },
  });
  const reviewers = (values.reviewer as string[] | undefined) ?? [];
  const malformed = reviewers.find((name) => !isReviewerName(name));
  if (malformed !== undefined) {
    throw new GateEnvError(
      `not a reviewer name: ${JSON.stringify(malformed)}\n${USAGE}`,
    );
  }
  return {
    reviewers,
    openCritical: parseCount(values['open-critical'], '--open-critical'),
    openHigh: parseCount(values['open-high'], '--open-high'),
    report: (values.report as string | undefined) ?? null,
    session: (values.session as string | undefined) ?? null,
  };
}

function parseCheckArgs(args: readonly string[]): string {
  const { values } = parse(args, { commit: { type: 'string' } });
  if (typeof values.commit !== 'string') {
    throw new GateEnvError(`--commit is required\n${USAGE}`);
  }
  return values.commit;
}

type OptionSpec = Record<string, { type: 'string'; multiple?: boolean }>;

function parse(args: readonly string[], options: OptionSpec) {
  try {
    return parseArgs({
      args: [...args],
      options,
      strict: true,
      allowPositionals: false,
    });
  } catch (error) {
    throw new GateEnvError(`${(error as Error).message}\n${USAGE}`);
  }
}

function parseCount(value: unknown, name: string): number {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new GateEnvError(
      `${name} needs a whole number (the open findings left)\n${USAGE}`,
    );
  }
  return Number(value);
}
