import { execFileSync } from 'node:child_process';

/** Environment or usage problem: the gate cannot decide, so it refuses (exit 2). */
export class GateEnvError extends Error {
  override name = 'GateEnvError';
}

/** `git patch-id --verbatim` arrived in git 2.39. */
const MIN_GIT_VERSION = [2, 39] as const;

/** A full SHA-1 (40) or SHA-256 (64) object name, lowercase as git prints it. */
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A git call that hangs (a lock, a prompt) must fail closed, not block the push. */
const GIT_TIMEOUT_MS = 60_000;

/**
 * Pinned on every call, before the subcommand: git reads the real objects
 * (no replace refs standing in for what is pushed; grafts are switched off
 * in sanitizeGitEnv), and repository config cannot run a command (fsmonitor)
 * or change how paths and blank context lines are printed.
 */
const CONFIG_OVERRIDES = [
  '--no-replace-objects',
  '-c',
  'advice.graftFileDeprecated=false',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.quotePath=true',
  '-c',
  'diff.suppressBlankEmpty=false',
] as const;

/**
 * Variables that change diff output, swap objects, inject config into git
 * or change how pathspecs such as `:(top)` are read.
 * Case-insensitive: Windows environment names ignore case.
 */
const DROPPED_ENV =
  /^GIT_(?:DIFF_OPTS|EXTERNAL_DIFF|REPLACE_REF_BASE|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+|(?:LITERAL|GLOB|NOGLOB|ICASE)_PATHSPECS)$/i;

/** Validates an object name before it reaches git as an argument. */
export function parseSha(value: string): string {
  if (!FULL_SHA.test(value)) {
    throw new GateEnvError(`not a full object name: ${JSON.stringify(value)}`);
  }
  return value;
}

/** A revision the gate accepts: `HEAD` or a full object name, never an option. */
export function parseRevision(value: string): string {
  return value === 'HEAD' ? value : parseSha(value);
}

export function parseGitVersion(output: string): [number, number, number] {
  const match = /^git version (\d+)\.(\d+)\.(\d+)/.exec(output.trim());
  if (!match) {
    throw new GateEnvError(`unrecognised git version: ${output.trim()}`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function assertGitVersion(output: string): void {
  const [major, minor] = parseGitVersion(output);
  const [needMajor, needMinor] = MIN_GIT_VERSION;
  if (major < needMajor || (major === needMajor && minor < needMinor)) {
    throw new GateEnvError(
      `git ${needMajor}.${needMinor} or newer is required (patch-id --verbatim); found ${output.trim()}`,
    );
  }
}

/**
 * A copy of `env` without the variables in DROPPED_ENV, with prompts,
 * partial-clone fetches and grafts disabled. GIT_DIR and friends stay: a hook needs them.
 */
export function sanitizeGitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([key]) => !DROPPED_ENV.test(key));
  return {
    ...Object.fromEntries(kept),
    GIT_TERMINAL_PROMPT: '0',
    // Honoured from git 2.45; older git ignores it (the timeout still applies).
    GIT_NO_LAZY_FETCH: '1',
    // Set, not dropped: without it git reads .git/info/grafts, which can move
    // the merge-base onto the branch and hide its changes from the digest.
    GIT_GRAFT_FILE: '/dev/null',
  };
}

export interface Git {
  /** Runs git and returns stdout as raw bytes. */
  bytes(args: readonly string[], input?: Buffer): Buffer;
  /** Runs git and returns stdout as trimmed text. */
  text(args: readonly string[], input?: Buffer): string;
}

/**
 * Runs git without a shell (arguments are passed as an array), in `cwd`,
 * with a sanitized copy of `env` and CONFIG_OVERRIDES. Failures, including
 * timeouts, become GateEnvError.
 */
export function createGit(cwd: string, env: NodeJS.ProcessEnv): Git {
  const safeEnv = sanitizeGitEnv(env);
  const bytes = (args: readonly string[], input?: Buffer): Buffer => {
    if (args.length === 0 || args[0].startsWith('-')) {
      // A global option here (-c, --config-env) could undo CONFIG_OVERRIDES.
      throw new GateEnvError(
        `git must be given a subcommand first, not ${JSON.stringify(args[0])}`,
      );
    }
    try {
      return execFileSync('git', [...CONFIG_OVERRIDES, ...args], {
        cwd,
        env: safeEnv,
        input,
        stdio: ['pipe', 'pipe', 'pipe'],
        maxBuffer: 256 * 1024 * 1024,
        timeout: GIT_TIMEOUT_MS,
      });
    } catch (error) {
      throw new GateEnvError(describeFailure(args, error));
    }
  };
  const text = (args: readonly string[], input?: Buffer): string =>
    bytes(args, input).toString('utf8').trim();
  return { bytes, text };
}

function describeFailure(args: readonly string[], error: unknown): string {
  const command = `git ${args.join(' ')}`;
  if (!(error instanceof Error)) {
    return `${command} failed`;
  }
  const details = error as Error & { stderr?: unknown; code?: unknown };
  const stderr = String(details.stderr ?? '').trim();
  if (stderr) {
    return `${command} failed: ${stderr}`;
  }
  const code = typeof details.code === 'string' ? `${details.code}: ` : '';
  return `${command} failed: ${code}${error.message}`;
}
