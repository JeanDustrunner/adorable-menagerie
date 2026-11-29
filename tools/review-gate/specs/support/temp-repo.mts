import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface TempRepo {
  /** The temporary directory holding `origin.git` and `work`. */
  readonly root: string;
  /** The working clone. */
  readonly dir: string;
  readonly env: NodeJS.ProcessEnv;
  git(...args: string[]): string;
  write(path: string, content: string | Uint8Array): void;
  makeExecutable(path: string): void;
  /** Stages everything and commits; returns the new HEAD. */
  commitAll(message: string): string;
  cleanup(): void;
}

/**
 * A git environment that ignores the developer's global, system and XDG
 * config and any GIT_* variables inherited from a running hook (GIT_DIR,
 * GIT_INDEX_FILE), so tests behave the same everywhere.
 */
export function isolatedGitEnv(home: string): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  return {
    ...inherited,
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
}

/**
 * A bare `origin` plus a clone in a fresh temporary directory. The clone
 * starts on an unborn `main`; call `publishMain` to create origin/main.
 * The directory is removed again if setup fails.
 */
export function createTempRepo(): TempRepo {
  const root = mkdtempSync(join(tmpdir(), 'review-gate-'));
  const cleanup = (): void => rmSync(root, { recursive: true, force: true });
  try {
    return setUp(root, cleanup);
  } catch (error) {
    cleanup();
    throw error;
  }
}

function setUp(root: string, cleanup: () => void): TempRepo {
  const env = isolatedGitEnv(root);
  const run = (cwd: string, args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  run(root, ['init', '-q', '--bare', 'origin.git']);
  run(root, ['clone', '-q', 'origin.git', 'work']);
  const dir = join(root, 'work');
  run(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);

  const git = (...args: string[]): string => run(dir, args);
  return {
    root,
    dir,
    env,
    git,
    write: (path, content) => writeFileSync(join(dir, path), content),
    makeExecutable: (path) => chmodSync(join(dir, path), 0o755),
    commitAll: (message) => {
      git('add', '--all');
      git('commit', '-q', '-m', message);
      return git('rev-parse', 'HEAD');
    },
    cleanup,
  };
}

/** Pushes the current `main` so refs/remotes/origin/main exists. */
export function publishMain(repo: TempRepo): void {
  repo.git('push', '-q', 'origin', 'main');
}

/** Records a submodule (gitlink) entry pointing at `sha` without cloning anything. */
export function setGitlink(repo: TempRepo, path: string, sha: string): void {
  repo.git('update-index', '--add', '--cacheinfo', `160000,${sha},${path}`);
}

export const TWELVE_LINES = Array.from(
  { length: 12 },
  (_, i) => `l${i + 1}`,
).join('\n');
