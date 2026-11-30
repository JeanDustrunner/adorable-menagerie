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
import { isDeletion, parsePushLines } from './push-check.mts';

export interface Io {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  out(line: string): void;
  err(line: string): void;
  now(): Date;
  /** All of standard input; read only by `pre-push`. */
  stdin(): string;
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
  review-gate check --commit <sha>
  review-gate pre-push [<remote> [<url>]]   (ref lines on stdin, as git's pre-push hook)`;

export function main(argv: readonly string[], io: Io): number {
  try {
    const [command, ...args] = argv;
    if (command === 'record') return record(args, io);
    if (command === 'check') return check(args, io);
    if (command === 'pre-push') return prePush(args, io);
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
  warnIfHookMissing(git, io);
  return EXIT_OK;
}

/** A record is pointless if no hook will check it (`prepare` fails silently). */
function warnIfHookMissing(git: Git, io: Io): void {
  if (configValue(git, 'core.hooksPath') !== '.githooks') {
    io.err(
      'review-gate: warning: core.hooksPath is not .githooks, so the pre-push gate ' +
        'is not installed; run `npm ci` (or `git config core.hooksPath .githooks`)',
    );
  }
}

/** A config value, or '' when it is unset (git exits 1). */
function configValue(git: Git, key: string): string {
  try {
    return git.text(['config', '--get', key]);
  } catch {
    return '';
  }
}

/** Exit 0 when recorded, clean evidence covers `--commit` against origin/main. */
function check(args: readonly string[], io: Io): number {
  const commit = parseSha(parseCheckArgs(args));
  return report(io, '', evaluate(openGit(io), commit));
}

/**
 * The pre-push hook: reads git's ref lines from stdin and checks the commit
 * behind every ref that is not being deleted. One uncovered ref refuses the push.
 */
function prePush(args: readonly string[], io: Io): number {
  if (args.length > 2 || args.some((arg) => arg.startsWith('-'))) {
    throw new GateEnvError(USAGE);
  }
  const refs = parsePushLines(readStdin(io)).filter((ref) => !isDeletion(ref));
  if (refs.length === 0) return EXIT_OK;
  const git = openGit(io);
  assertGateCommitted(git);
  const codes = refs.map((ref) =>
    report(
      io,
      `${ref.remoteRef}: `,
      evaluate(git, peelToCommit(git, ref.localRef, ref.localSha)),
    ),
  );
  return codes.every((code) => code === EXIT_OK) ? EXIT_OK : EXIT_REFUSED;
}

function readStdin(io: Io): string {
  try {
    return io.stdin();
  } catch (error) {
    throw new GateEnvError(
      `cannot read pre-push input (${(error as Error).message})`,
    );
  }
}

/** Where the hook runs the gate from; see assertGateCommitted. */
const GATE_PATHS = [':(top).githooks', ':(top)tools/review-gate'] as const;

/**
 * The hook runs the gate from the working tree, so an uncommitted edit to it
 * would judge its own push. Refusing keeps the running gate equal to the
 * committed one. A committed change to the gate on the pushed branch is still
 * judged by that changed gate until it reaches main; it needs review before
 * it is committed.
 */
function assertGateCommitted(git: Git): void {
  assertNoHiddenGateFiles(git);
  const status = git.text([
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    ...GATE_PATHS,
  ]);
  if (status !== '') {
    throw new GateEnvError(
      `the gate itself has uncommitted changes; commit or stash them first:\n${status}`,
    );
  }
}

/**
 * `git status` skips files flagged assume-unchanged (lowercase tag in
 * `ls-files -v`; also set by core.ignoreStat) or skip-worktree (tag S).
 */
function assertNoHiddenGateFiles(git: Git): void {
  const hidden = git
    .text(['ls-files', '-v', '--', ...GATE_PATHS])
    .split('\n')
    .filter((entry) => /^(?:[a-z]|S) /.test(entry));
  if (hidden.length > 0) {
    throw new GateEnvError(
      `gate files are hidden from git status (assume-unchanged or skip-worktree); ` +
        `clear the flag with git update-index:\n${hidden.join('\n')}`,
    );
  }
}

interface Verdict {
  readonly covered: boolean;
  readonly message: string;
}

/** Whether recorded, clean evidence covers `commit` against origin/main. */
function evaluate(git: Git, commit: string): Verdict {
  const base = mergeBase(git, commit);
  const digest = digestRange(git, base, commit);
  if (digest === EMPTY_DIGEST) {
    return {
      covered: true,
      message: `${commit} has no changes against origin/main`,
    };
  }
  const result = readMarker(markerDir(git), digest);
  if (result.status !== 'ok') {
    const why =
      result.status === 'missing' ? 'no review recorded' : result.reason;
    return {
      covered: false,
      message:
        `${why} for these exact changes (${digest}); after a clean review run:\n  ${RECORD_HINT}\n` +
        'If a commit hook rewrote files after `record`, review the result and record again.',
    };
  }
  const problems = evidenceProblems(
    result.marker,
    requiredReviewers(changedPathsRange(git, base, commit)),
  );
  if (problems.length > 0) {
    return { covered: false, message: `${problems.join('; ')} (${digest})` };
  }
  return {
    covered: true,
    message: `review recorded ${result.marker.recordedAt} covers ${commit}`,
  };
}

function report(io: Io, prefix: string, verdict: Verdict): number {
  if (!verdict.covered) return refuse(io, `${prefix}${verdict.message}`);
  io.out(printable(`review-gate: ${prefix}${verdict.message}`));
  return EXIT_OK;
}

/** The commit a pushed object stands for: a tag is followed, a tree or blob fails closed. */
function peelToCommit(git: Git, localRef: string, sha: string): string {
  try {
    return git.text([
      'rev-parse',
      '--verify',
      '--end-of-options',
      `${sha}^{commit}`,
    ]);
  } catch (error) {
    throw new GateEnvError(
      `${localRef} (${sha}) does not point at a commit (${(error as Error).message})`,
    );
  }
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
    const code = char.codePointAt(0) ?? 0;
    const control =
      (code < 0x20 && char !== '\n' && char !== '\t') ||
      (code >= 0x7f && code <= 0x9f);
    // Bidi overrides, zero-width and line/paragraph separators can make a
    // line read as something else in a terminal.
    const invisible = INVISIBLE_FORMAT.test(char);
    return control || invisible ? escapeCodePoint(code) : char;
  }).join('');
}

const INVISIBLE_FORMAT = /^[\p{Cf}\p{Zl}\p{Zp}]$/u;

/** `\u001b` style; `\u{e0001}` above U+FFFF, so the digits cannot run on. */
function escapeCodePoint(code: number): string {
  const hex = code.toString(16);
  return code > 0xffff ? `\\u{${hex}}` : `\\u${hex.padStart(4, '0')}`;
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
