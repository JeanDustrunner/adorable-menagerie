import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/cli.mts';
import {
  TWELVE_LINES,
  createTempRepo,
  publishMain,
  type TempRepo,
} from './support/temp-repo.mts';

const ZERO = '0'.repeat(40);
const GATE_FILES = ['tools/review-gate/src/bin.mts', '.githooks/pre-push'];
const RECORD = [
  'record',
  '--reviewer',
  'code-reviewer',
  '--open-critical',
  '0',
  '--open-high',
  '0',
];

let repo: TempRepo | undefined;
const r = (): TempRepo => {
  if (!repo) throw new Error('temp repo not created');
  return repo;
};

function run(
  args: readonly string[],
  stdin = '',
  {
    cwd = r().dir,
    env = r().env,
  }: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, {
    cwd,
    env,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    now: () => new Date('2026-11-29T12:00:00.000Z'),
    stdin: () => stdin,
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const sha = (rev: string): string => r().git('rev-parse', rev);
const line = (localRef: string, local: string, remoteRef = localRef): string =>
  `${localRef} ${local} ${remoteRef} ${ZERO}`;
const prePush = (...lines: string[]) =>
  run(
    ['pre-push', 'origin', 'file:///origin.git'],
    lines.map((l) => `${l}\n`).join(''),
  );

/** Commits a change to a.txt on the current branch, recording it first when asked. */
function change(text: string, { reviewed }: { reviewed: boolean }): string {
  r().write('a.txt', `${TWELVE_LINES.replace('l8', text)}\n`);
  r().git('add', 'a.txt');
  if (reviewed) expect(run(RECORD).code).toBe(0);
  r().git('commit', '-q', '-m', text);
  return sha('HEAD');
}

beforeEach(() => {
  repo = createTempRepo();
  repo.write('a.txt', `${TWELVE_LINES}\n`);
  // Committed gate files, as on this repo's main (see 'gate integrity').
  for (const path of GATE_FILES) {
    mkdirSync(join(repo.dir, dirname(path)), { recursive: true });
    repo.write(path, '// committed\n');
  }
  repo.commitAll('base');
  publishMain(repo);
  repo.git('checkout', '-q', '-b', 'feat');
});

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
});

describe('pre-push', () => {
  it('passes when nothing is pushed', () => {
    expect(prePush().code).toBe(0);
  });

  it('passes a branch deletion', () => {
    const result = prePush(
      `(delete) ${ZERO} refs/heads/old ${sha('origin/main')}`,
    );
    expect(result.code).toBe(0);
  });

  it('refuses a new branch with no recorded review and names it', () => {
    const head = change('unreviewed', { reviewed: false });
    const result = prePush(line('refs/heads/feat', head));
    expect(result.code).toBe(1);
    expect(result.err).toContain('refs/heads/feat');
    expect(result.err).toContain('no review recorded');
  });

  it('passes a branch whose exact changes are recorded', () => {
    const head = change('reviewed', { reviewed: true });
    const result = prePush(line('refs/heads/feat', head));
    expect(result.code).toBe(0);
    expect(result.out).toContain('refs/heads/feat');
  });

  it('refuses the whole push when one of several refs is stale', () => {
    const good = change('reviewed', { reviewed: true });
    r().git('checkout', '-q', '-b', 'other');
    const stale = change('extra', { reviewed: false });
    const result = prePush(
      line('refs/heads/feat', good),
      line('refs/heads/other', stale),
    );
    expect(result.code).toBe(1);
    expect(result.err).toContain('refs/heads/other');
    expect(result.err).not.toContain('refs/heads/feat');
  });

  it('checks a push to main like any other branch', () => {
    const head = change('direct', { reviewed: false });
    expect(prePush(line('HEAD', head, 'refs/heads/main')).code).toBe(1);
  });

  it('checks the commit an annotated tag points at', () => {
    const head = change('tagged', { reviewed: false });
    r().git('tag', '-a', '-m', 'v1', 'v1', head);
    const tag = sha('refs/tags/v1');
    expect(tag).not.toBe(head);
    expect(prePush(line('refs/tags/v1', tag)).code).toBe(1);
  });

  it('passes an annotated tag on a reviewed commit', () => {
    const head = change('tagged', { reviewed: true });
    r().git('tag', '-a', '-m', 'v1', 'v1', head);
    expect(prePush(line('refs/tags/v1', sha('refs/tags/v1'))).code).toBe(0);
  });

  it('fails closed on a ref that does not point at a commit', () => {
    const tree = sha('HEAD^{tree}');
    expect(prePush(line('refs/tags/tree', tree)).code).toBe(2);
  });

  it('fails closed on a malformed line', () => {
    expect(prePush('refs/heads/feat not-a-sha').code).toBe(2);
  });

  it('fails closed without origin/main', () => {
    const head = change('x', { reviewed: false });
    r().git('update-ref', '-d', 'refs/remotes/origin/main');
    const result = prePush(line('refs/heads/feat', head));
    expect(result.code).toBe(2);
    expect(result.err).toContain('git fetch origin');
  });

  it('exits 2 with a message when stdin cannot be read', () => {
    const err: string[] = [];
    const code = main(['pre-push', 'origin', 'url'], {
      cwd: r().dir,
      env: r().env,
      out: () => undefined,
      err: (text) => err.push(text),
      now: () => new Date(),
      stdin: () => {
        throw Object.assign(new Error('read failed'), { code: 'EAGAIN' });
      },
    });
    expect(code).toBe(2);
    expect(err.join('\n')).toContain('cannot read pre-push input');
  });

  describe('gate integrity', () => {
    let head = '';
    const push = (options?: Parameters<typeof run>[2]) =>
      run(
        ['pre-push', 'origin', 'url'],
        `${line('refs/heads/feat', head)}\n`,
        options,
      );
    const expectRefused = (result: ReturnType<typeof run>) => {
      expect(result.code).toBe(2);
      expect(result.err).toContain('uncommitted changes');
    };

    beforeEach(() => {
      head = change('reviewed', { reviewed: true });
    });

    it('ignores unrelated untracked files', () => {
      r().write('notes.txt', 'untracked and unrelated\n');
      expect(push().code).toBe(0);
    });

    it.each(GATE_FILES)('refuses an unstaged edit to %s', (path) => {
      r().write(path, '// edited\n');
      expectRefused(push());
    });

    it('refuses a staged but uncommitted edit', () => {
      r().write(GATE_FILES[0], '// edited\n');
      r().git('add', GATE_FILES[0]);
      expectRefused(push());
    });

    it('refuses a new untracked file inside the gate', () => {
      r().write('tools/review-gate/src/extra.mts', '// new\n');
      expectRefused(push());
    });

    it('refuses when run from a subdirectory', () => {
      r().write(GATE_FILES[1], '// edited\n');
      expectRefused(push({ cwd: join(r().dir, 'tools') }));
    });

    it('is not switched off by GIT_LITERAL_PATHSPECS', () => {
      r().write(GATE_FILES[0], '// edited\n');
      expectRefused(push({ env: { ...r().env, GIT_LITERAL_PATHSPECS: '1' } }));
    });

    it('is not switched off by core.ignoreStat', () => {
      // With ignoreStat, entries git writes are flagged assume-unchanged,
      // so `git status` no longer sees later edits to them.
      r().git('config', 'core.ignoreStat', 'true');
      r().write(GATE_FILES[0], '// committed v2\n');
      r().git('add', GATE_FILES[0]);
      r().git('commit', '-q', '-m', 'gate v2');
      expect(r().git('ls-files', '-v', '--', GATE_FILES[0])).toMatch(/^h /);
      r().write(GATE_FILES[0], '// edited\n');
      const result = push();
      expect(result.code).toBe(2);
      expect(result.err).toContain('hidden from git status');
    });

    it.each(['--assume-unchanged', '--skip-worktree'])(
      'refuses a gate file hidden with %s',
      (flag) => {
        r().git('update-index', flag, GATE_FILES[0]);
        const result = push();
        expect(result.code).toBe(2);
        expect(result.err).toContain('hidden from git status');
      },
    );
  });

  it('escapes invisible formatting characters in printed ref names', () => {
    const head = change('reviewed', { reviewed: true });
    const result = prePush(
      line('refs/heads/feat', head, 'refs/heads/\u202Eevil'),
    );
    expect(result.code).toBe(0);
    expect(result.out).not.toContain('\u202E');
    expect(result.out).toContain('\\u202e');
  });

  it('escapes characters above U+FFFF unambiguously', () => {
    const head = change('reviewed', { reviewed: true });
    const tag = String.fromCodePoint(0xe0001);
    const result = prePush(line('refs/heads/feat', head, `refs/heads/${tag}x`));
    expect(result.code).toBe(0);
    expect(result.out).toContain('refs/heads/\\u{e0001}x');
  });

  it('rejects unexpected arguments', () => {
    expect(run(['pre-push', 'origin', 'url', 'extra']).code).toBe(2);
    expect(run(['pre-push', '--no-verify']).code).toBe(2);
  });
});
