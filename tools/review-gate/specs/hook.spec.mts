import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/cli.mts';
import {
  TWELVE_LINES,
  createTempRepo,
  isolatedGitEnv,
  publishMain,
  type TempRepo,
} from './support/temp-repo.mts';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const HOOK = join(REPO_ROOT, '.githooks', 'pre-push');
const TOOL_SRC = join(REPO_ROOT, 'tools', 'review-gate', 'src');

let repo: TempRepo | undefined;
const r = (): TempRepo => {
  if (!repo) throw new Error('temp repo not created');
  return repo;
};

/** `git push` without throwing, so the hook's refusal can be inspected. */
function push(...args: string[]) {
  const result = spawnSync('git', ['push', ...args], {
    cwd: r().dir,
    env: r().env,
    encoding: 'utf8',
  });
  return {
    code: result.status,
    stderr: result.stderr,
    output: `${result.stdout}${result.stderr}`,
  };
}

function record(): number {
  return main(
    [
      'record',
      '--reviewer',
      'code-reviewer',
      '--open-critical',
      '0',
      '--open-high',
      '0',
    ],
    {
      cwd: r().dir,
      env: r().env,
      out: () => undefined,
      err: () => undefined,
      now: () => new Date('2026-11-29T12:00:00.000Z'),
      stdin: () => '',
    },
  );
}

beforeEach(() => {
  // The hook and the tool are part of the base, like on this repo's main.
  repo = createTempRepo();
  mkdirSync(join(repo.dir, '.githooks'));
  cpSync(HOOK, join(repo.dir, '.githooks', 'pre-push'));
  const src = join(repo.dir, 'tools', 'review-gate', 'src');
  mkdirSync(src, { recursive: true });
  for (const file of readdirSync(TOOL_SRC)) {
    cpSync(join(TOOL_SRC, file), join(src, file));
  }
  repo.write('a.txt', `${TWELVE_LINES}\n`);
  repo.commitAll('base');
  publishMain(repo);
  repo.git('config', 'core.hooksPath', '.githooks');
  repo.git('checkout', '-q', '-b', 'feat');
  repo.write('a.txt', `${TWELVE_LINES.replace('l8', 'L8')}\n`);
  repo.git('add', 'a.txt');
});

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
});

describe('.githooks/pre-push', () => {
  it('is committed as an executable file', () => {
    const entry = execFileSync(
      'git',
      ['ls-files', '--stage', '--', '.githooks/pre-push'],
      // Isolated: inside another git hook, GIT_INDEX_FILE could point elsewhere.
      { cwd: REPO_ROOT, env: isolatedGitEnv(r().root), encoding: 'utf8' },
    );
    expect(entry).toMatch(/^100755 /);
  });

  it('refuses a real push without a recorded review', () => {
    r().git('commit', '-q', '-m', 'feat');
    const result = push('origin', 'feat');
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('no review recorded');
    expect(() => r().git('rev-parse', '--verify', 'origin/feat')).toThrow();
  });

  it('lets the push through once the change is recorded', () => {
    expect(record()).toBe(0);
    r().git('commit', '-q', '-m', 'feat');
    const result = push('origin', 'feat');
    expect(result.code).toBe(0);
    expect(result.output).toContain('refs/heads/feat: review recorded');
    expect(r().git('rev-parse', 'origin/feat')).toBe(
      r().git('rev-parse', 'HEAD'),
    );
  });

  it('fails closed when node is not on PATH', () => {
    const result = spawnSync('/bin/sh', [HOOK, 'origin', 'url'], {
      cwd: r().dir,
      env: { PATH: join(r().root, 'empty-path') },
      encoding: 'utf8',
      input: '',
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('node');
  });
});
