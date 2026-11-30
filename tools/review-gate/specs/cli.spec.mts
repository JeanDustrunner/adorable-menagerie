import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/cli.mts';
import {
  TWELVE_LINES,
  createTempRepo,
  publishMain,
  type TempRepo,
} from './support/temp-repo.mts';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const RECORD = [
  'record',
  '--reviewer',
  'code-reviewer',
  '--open-critical',
  '0',
  '--open-high',
  '0',
];
const L8 = `${TWELVE_LINES.replace('l8', 'L8')}\n`;

let repo: TempRepo | undefined;
const r = (): TempRepo => {
  if (!repo) throw new Error('temp repo not created');
  return repo;
};

function run(args: readonly string[], cwd = r().dir) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, {
    cwd,
    env: r().env,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    now: () => NOW,
    stdin: () => '',
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const markersDir = (): string => join(r().dir, '.git', 'review-markers');
const markerFiles = (): string[] =>
  existsSync(markersDir()) ? readdirSync(markersDir()) : [];
const head = (): string => r().git('rev-parse', 'HEAD');
const check = (commit = head()) => run(['check', '--commit', commit]);

beforeEach(() => {
  repo = createTempRepo();
  repo.write('a.txt', `${TWELVE_LINES}\n`);
  repo.commitAll('base');
  publishMain(repo);
  repo.git('checkout', '-q', '-b', 'feat');
});

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
});

describe('record', () => {
  it('warns, but records, when the pre-push hook is not installed', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    const result = run(RECORD);
    expect(result.code).toBe(0);
    expect(result.err).toContain('core.hooksPath');
  });

  it('does not warn when the pre-push hook is installed', () => {
    r().git('config', 'core.hooksPath', '.githooks');
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    expect(run(RECORD).err).toBe('');
  });

  it('writes a marker for the staged change set', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    const result = run(RECORD);
    expect(result.code).toBe(0);
    const [file] = markerFiles();
    const marker = JSON.parse(readFileSync(join(markersDir(), file), 'utf8'));
    expect(marker).toMatchObject({
      version: 1,
      digest: file.replace('.json', ''),
      base: r().git('rev-parse', 'origin/main'),
      head: head(),
      branch: 'feat',
      reviewers: ['code-reviewer'],
      openCritical: 0,
      openHigh: 0,
      report: null,
      session: null,
      recordedAt: NOW.toISOString(),
    });
    expect(result.out).toContain(marker.digest);
  });

  it('stays valid after the recorded change is committed', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    run(RECORD);
    r().git('commit', '-q', '-m', 'feat');
    expect(check().code).toBe(0);
  });

  it('refuses while tracked files have unstaged changes', () => {
    r().write('a.txt', L8);
    const result = run(RECORD);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/unstaged/);
    expect(markerFiles()).toEqual([]);
  });

  it('allows untracked files', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    r().write('notes.txt', 'untracked\n');
    expect(run(RECORD).code).toBe(0);
  });

  it('refuses when there is nothing to record', () => {
    expect(run(RECORD).code).toBe(1);
  });

  it('refuses without the code reviewer', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    const result = run(['record', '--open-critical', '0', '--open-high', '0']);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/code-reviewer/);
  });

  it('refuses a security-trigger change without the security reviewer', () => {
    r().write('package.json', '{}\n');
    r().git('add', 'package.json');
    expect(run(RECORD).code).toBe(1);
    expect(
      run([
        ...RECORD,
        '--reviewer',
        'security-reviewer',
        '--report',
        'docs/r.md',
      ]).code,
    ).toBe(0);
  });

  it('refuses open HIGH findings', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    const result = run([
      'record',
      '--reviewer',
      'code-reviewer',
      '--open-critical',
      '0',
      '--open-high',
      '1',
    ]);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/HIGH/);
  });

  it.each([
    [
      'a missing count',
      ['record', '--reviewer', 'code-reviewer', '--open-high', '0'],
    ],
    [
      'a count that is not a number',
      [...RECORD.slice(0, 5), '--open-high', 'none'],
    ],
    ['an unknown option', [...RECORD, '--force']],
  ])('treats %s as a usage error', (_label, args) => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    expect(run(args).code).toBe(2);
  });

  it('writes to the shared git directory from a linked worktree', () => {
    const worktree = join(r().root, 'wt');
    r().git('worktree', 'add', '-q', '-b', 'wt-branch', worktree);
    writeFileSync(join(worktree, 'a.txt'), L8);
    r().git('-C', worktree, 'add', 'a.txt');
    expect(run(RECORD, worktree).code).toBe(0);
    expect(markerFiles()).toHaveLength(1);
  });
});

describe('check', () => {
  beforeEach(() => {
    r().write('a.txt', L8);
    r().commitAll('feat');
  });

  it('refuses a commit with no recorded review', () => {
    const result = check();
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/no review recorded/);
    expect(result.err).toMatch(/record --reviewer code-reviewer/);
  });

  it('passes once the exact changes are recorded', () => {
    run(RECORD);
    expect(check().code).toBe(0);
  });

  it('refuses after an amend or a new commit', () => {
    run(RECORD);
    r().write('b.txt', 'more\n');
    r().commitAll('more');
    expect(check().code).toBe(1);
  });

  it('still passes after a clean rebase onto an advanced main', () => {
    run(RECORD);
    r().git('checkout', '-q', 'main');
    r().write('c.txt', 'new on main\n');
    r().commitAll('main moves');
    publishMain(r());
    r().git('checkout', '-q', 'feat');
    r().git('rebase', '-q', 'main');
    expect(check().code).toBe(0);
  });

  it('passes a commit with no changes against origin/main', () => {
    expect(check(r().git('rev-parse', 'origin/main')).code).toBe(0);
  });

  it('refuses a marker that is not valid JSON', () => {
    run(RECORD);
    const [file] = markerFiles();
    writeFileSync(join(markersDir(), file), '{oops');
    expect(check().code).toBe(1);
  });

  it('recomputes the required reviewers instead of trusting the marker', () => {
    r().write('package.json', '{}\n');
    r().commitAll('deps');
    run([...RECORD, '--reviewer', 'security-reviewer']);
    const [file] = markerFiles();
    const path = join(markersDir(), file);
    const marker = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(
      path,
      JSON.stringify({ ...marker, reviewers: ['code-reviewer'] }),
    );
    const result = check();
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/security-reviewer/);
  });

  it('fails closed without origin/main', () => {
    r().git('update-ref', '-d', 'refs/remotes/origin/main');
    expect(check().code).toBe(2);
  });

  it('rejects a commit that is not a full object name', () => {
    expect(check('HEAD').code).toBe(2);
  });
});

describe('review findings (PR 2)', () => {
  it('sees unstaged changes even with diff.relative from a subdirectory', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    r().write('a.txt', 'edited after staging\n');
    r().git('config', 'diff.relative', 'true');
    const sub = join(r().dir, 'sub');
    mkdirSync(sub);
    expect(run(RECORD, sub).code).toBe(1);
  });

  it('exits 2, not a crash, when the marker cannot be written', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    mkdirSync(markersDir());
    chmodSync(markersDir(), 0o500);
    try {
      expect(run(RECORD).code).toBe(2);
    } finally {
      chmodSync(markersDir(), 0o700);
    }
  });

  it('asks for a first commit when HEAD has none', () => {
    r().git('checkout', '-q', '--orphan', 'fresh');
    r().git('rm', '-rq', '--cached', '.');
    const result = run(RECORD);
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/no commit/);
  });

  it('records on a detached HEAD with no branch name', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    r().git('checkout', '-q', '--detach');
    expect(run(RECORD).code).toBe(0);
    const [file] = markerFiles();
    const marker = JSON.parse(readFileSync(join(markersDir(), file), 'utf8'));
    expect(marker.branch).toBeNull();
  });

  it('checks a commit other than HEAD', () => {
    r().write('a.txt', L8);
    const reviewed = r().commitAll('feat');
    run(RECORD);
    r().write('b.txt', 'later\n');
    r().commitAll('later');
    expect(check(reviewed).code).toBe(0);
    expect(check().code).toBe(1);
  });

  it('mentions commit hooks that rewrite files when refusing', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    expect(check().err).toMatch(/hook/);
  });

  it('rejects a malformed reviewer name', () => {
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    expect(run([...RECORD, '--reviewer', ' ']).code).toBe(2);
  });

  it('does not print control characters from arguments', () => {
    const result = run(['record', '--\u001b[31mred']);
    expect(result.code).toBe(2);
    expect(result.err).not.toContain('\u001b');
  });
});

describe('main', () => {
  it.each([[[]], [['push']]])('rejects the command %j', (args) => {
    const result = run(args);
    expect(result.code).toBe(2);
    expect(result.err).toMatch(/usage/i);
  });

  it('runs from the command line under plain Node', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    const bin = join(import.meta.dirname, '..', 'src', 'bin.mts');
    const result = spawnSync(
      process.execPath,
      [bin, 'check', '--commit', head()],
      {
        cwd: r().dir,
        env: r().env,
        encoding: 'utf8',
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/no review recorded/);
  });
});
