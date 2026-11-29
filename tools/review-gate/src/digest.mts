import { GateEnvError, parseRevision, type Git } from './git.mts';

/** The branch every change is measured against. Never fetched by the gate. */
export const BASE_REF = 'refs/remotes/origin/main';

/** The digest of a change set with no differences. */
export const EMPTY_DIGEST = 'empty';

/**
 * Diff options pinned on the command line so repository or user config
 * (prefixes, renames, context, algorithm, color, external drivers, textconv,
 * submodule display or ignore rules) cannot change the patch text and with
 * it the digest. `createGit` pins the remaining config (quotePath,
 * suppressBlankEmpty, fsmonitor) and drops GIT_DIFF_OPTS.
 */
export const DIFF_OPTIONS = [
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--no-relative',
  '--no-renames',
  '--binary',
  '--full-index',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--unified=3',
  '--inter-hunk-context=0',
  '--diff-algorithm=myers',
  '--indent-heuristic',
  '--submodule=short',
  '--ignore-submodules=none',
] as const;

/** One line of `git patch-id` for a diff read from stdin: id, then zeros. */
const PATCH_ID_LINE = /^([0-9a-f]{40}|[0-9a-f]{64}) (0{40}|0{64})$/;

/**
 * The fork point of `tip` with origin/main. Fails closed when the base is
 * missing or shares no history with `tip`.
 */
export function mergeBase(git: Git, tip: string): string {
  const revision = parseRevision(tip);
  const base = withHint(
    () =>
      git.text([
        'rev-parse',
        '--verify',
        '--end-of-options',
        `${BASE_REF}^{commit}`,
      ]),
    `${BASE_REF} not found; run \`git fetch origin\` and try again`,
  );
  return withHint(
    () => git.text(['merge-base', '--end-of-options', base, revision]),
    `${tip} has no common ancestor with ${BASE_REF}`,
  );
}

/** Runs `step`; on failure, refuses with `hint` followed by git's own error. */
function withHint(step: () => string, hint: string): string {
  try {
    return step();
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new GateEnvError(`${hint} (${cause})`);
  }
}

/** Digest of the committed change from `base` to `tip`. */
export function digestRange(git: Git, base: string, tip: string): string {
  const range = [parseRevision(base), parseRevision(tip)];
  return digestOf(
    git,
    git.bytes(['diff', ...DIFF_OPTIONS, '--end-of-options', ...range, '--']),
  );
}

/** Digest of the staged change against `base`; unstaged edits are ignored. */
export function digestStaged(git: Git, base: string): string {
  const revision = parseRevision(base);
  return digestOf(
    git,
    git.bytes([
      'diff',
      '--cached',
      ...DIFF_OPTIONS,
      '--end-of-options',
      revision,
      '--',
    ]),
  );
}

/** Options for listing changed paths; -z keeps unusual names intact. */
const NAME_OPTIONS = [
  '--name-only',
  '-z',
  '--no-ext-diff',
  '--no-relative',
  '--no-renames',
  '--submodule=short',
  '--ignore-submodules=none',
] as const;

/** Paths changed from `base` to `tip`. */
export function changedPathsRange(
  git: Git,
  base: string,
  tip: string,
): string[] {
  const range = [parseRevision(base), parseRevision(tip)];
  return splitNul(
    git.bytes(['diff', ...NAME_OPTIONS, '--end-of-options', ...range, '--']),
  );
}

/** Paths in the staged change against `base`. */
export function changedPathsStaged(git: Git, base: string): string[] {
  const revision = parseRevision(base);
  return splitNul(
    git.bytes([
      'diff',
      '--cached',
      ...NAME_OPTIONS,
      '--end-of-options',
      revision,
      '--',
    ]),
  );
}

/**
 * Tracked paths whose working-tree content differs from the index, with the
 * same pinned options, so `diff.relative` or submodule ignore rules cannot
 * hide an unstaged edit.
 */
export function changedPathsUnstaged(git: Git): string[] {
  return splitNul(
    git.bytes(['diff', ...NAME_OPTIONS, '--end-of-options', '--']),
  );
}

const splitNul = (output: Buffer): string[] =>
  output
    .toString('utf8')
    .split('\0')
    .filter((path) => path !== '');

/**
 * Reads `git patch-id` output for one diff. Anything but exactly one line of
 * a hex id and an all-zero commit field means patch-id split or skipped part
 * of the diff, so the gate refuses rather than trust a partial digest.
 */
export function parsePatchId(output: string): string {
  const match = PATCH_ID_LINE.exec(output.trim());
  if (!match) {
    throw new GateEnvError(
      `unexpected git patch-id output: ${JSON.stringify(output.slice(0, 200))}`,
    );
  }
  return match[1];
}

/**
 * `git patch-id --verbatim` ignores line numbers, so a clean rebase keeps the
 * digest while any change to the diff (whitespace included) moves it.
 */
function digestOf(git: Git, diff: Buffer): string {
  if (diff.length === 0) {
    return EMPTY_DIGEST;
  }
  return parsePatchId(git.text(['patch-id', '--verbatim'], diff));
}
