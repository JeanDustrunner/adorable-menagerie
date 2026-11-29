import { existsSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BASE_REF,
  EMPTY_DIGEST,
  digestRange,
  digestStaged,
  mergeBase,
  parsePatchId,
} from '../src/digest.mts';
import { GateEnvError, createGit, type Git } from '../src/git.mts';
import {
  TWELVE_LINES,
  createTempRepo,
  publishMain,
  setGitlink,
  type TempRepo,
} from './support/temp-repo.mts';

const HEX_DIGEST = /^[0-9a-f]{40}$/;
const ZERO = '0'.repeat(40);
const L8 = `${TWELVE_LINES.replace('l8', 'L8')}\n`;

let repo: TempRepo | undefined;
let git: Git;

/** The repo of the current test; beforeEach always creates it. */
const r = (): TempRepo => {
  if (!repo) throw new Error('temp repo not created');
  return repo;
};

/** Digest of the branch as the hook will see it: merge-base..HEAD. */
const branchDigest = (g: Git = git): string =>
  digestRange(g, mergeBase(g, 'HEAD'), 'HEAD');

/** Commits on main and publishes it, then returns to `feat`. */
function advanceMain(change: () => void): void {
  r().git('checkout', '-q', 'main');
  change();
  r().commitAll('main moves');
  publishMain(r());
  r().git('checkout', '-q', 'feat');
}

beforeEach(() => {
  repo = createTempRepo();
  git = createGit(repo.dir, repo.env);
  repo.write('a.txt', `${TWELVE_LINES}\n`);
  repo.write('b.bin', Uint8Array.from([0, 1, 2]));
  repo.write('s.sh', 'echo x\n');
  repo.write('x.txt', 'a\n\nb\nc\n');
  repo.write('z.txt', 'z\n');
  repo.commitAll('base');
  publishMain(repo);
  repo.git('checkout', '-q', '-b', 'feat');
});

afterEach(() => {
  repo?.cleanup();
  repo = undefined;
});

describe('mergeBase', () => {
  it('returns the fork point with origin/main', () => {
    const base = r().git('rev-parse', BASE_REF);
    r().write('a.txt', 'changed\n');
    r().commitAll('feat');
    expect(mergeBase(git, 'HEAD')).toBe(base);
  });

  it('fails closed with a fetch hint when origin/main is missing', () => {
    r().git('update-ref', '-d', BASE_REF);
    expect(() => mergeBase(git, 'HEAD')).toThrow(GateEnvError);
    expect(() => mergeBase(git, 'HEAD')).toThrow(/git fetch origin/);
  });

  it('fails closed when the tip shares no history with origin/main', () => {
    r().git('checkout', '-q', '--orphan', 'other');
    r().commitAll('unrelated');
    expect(() => mergeBase(git, 'HEAD')).toThrow(/no common ancestor/);
  });

  it.each(['--octopus', '--fork-point', 'main'])(
    'rejects the revision %s',
    (tip) => {
      expect(() => mergeBase(git, tip)).toThrow(GateEnvError);
    },
  );
});

describe('digestRange', () => {
  it('is "empty" when the branch has no changes', () => {
    expect(branchDigest()).toBe(EMPTY_DIGEST);
  });

  it('is a hex patch-id for a branch with one commit', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    expect(branchDigest()).toMatch(HEX_DIGEST);
  });

  it('changes after an amend', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    const before = branchDigest();
    r().write('s.sh', 'echo y\n');
    r().git('commit', '-qa', '--amend', '--no-edit');
    expect(branchDigest()).not.toBe(before);
  });

  it('changes after a new commit', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    const before = branchDigest();
    r().write('c.txt', 'new\n');
    r().commitAll('more');
    expect(branchDigest()).not.toBe(before);
  });

  it('changes for a binary-only change', () => {
    r().write('b.bin', Uint8Array.from([0, 1, 3]));
    r().commitAll('binary');
    const first = branchDigest();
    expect(first).toMatch(HEX_DIGEST);
    r().write('b.bin', Uint8Array.from([0, 1, 4]));
    r().git('commit', '-qa', '--amend', '--no-edit');
    expect(branchDigest()).not.toBe(first);
  });

  it('tells a mode change, a content change and both apart', () => {
    r().makeExecutable('s.sh');
    r().commitAll('mode');
    const mode = branchDigest();
    r().git('reset', '-q', '--hard', 'main');
    r().write('s.sh', 'echo y\n');
    r().commitAll('content');
    const content = branchDigest();
    r().makeExecutable('s.sh');
    r().commitAll('mode too');
    const both = branchDigest();
    expect(mode).toMatch(HEX_DIGEST);
    expect(new Set([mode, content, both]).size).toBe(3);
  });

  it('keeps the digest across a clean rebase onto an advanced main', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    const before = branchDigest();
    advanceMain(() => {
      r().write('a.txt', `${TWELVE_LINES.replace('l2', 'L2')}\n`);
      r().write('c.txt', 'new\n');
    });
    r().git('rebase', '-q', 'main');
    expect(branchDigest()).toBe(before);
  });

  it('keeps the digest when main is merged into the branch', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    const before = branchDigest();
    advanceMain(() => r().write('c.txt', 'new\n'));
    r().git('merge', '-q', '--no-edit', 'main');
    expect(branchDigest()).toBe(before);
  });

  it('changes when a rebase alters a context line of the change (errs toward re-review)', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    const before = branchDigest();
    advanceMain(() =>
      r().write('a.txt', `${TWELVE_LINES.replace('l6', 'L6')}\n`),
    );
    r().git('rebase', '-q', 'main');
    expect(branchDigest()).not.toBe(before);
  });

  it('ignores repository settings that would change the patch text', () => {
    r().write('a.txt', L8);
    r().write('x.txt', 'a\n\nb\nC\n');
    r().write('ż.txt', 'non-ascii path\n');
    r().git('mv', 's.sh', 'run.sh');
    r().commitAll('feat');
    const before = branchDigest();
    const settings: [string, string][] = [
      ['diff.noprefix', 'true'],
      ['diff.mnemonicPrefix', 'true'],
      ['diff.renames', 'copies'],
      ['diff.context', '10'],
      ['diff.interHunkContext', '10'],
      ['diff.algorithm', 'histogram'],
      ['diff.indentHeuristic', 'false'],
      ['diff.suppressBlankEmpty', 'true'],
      ['core.quotePath', 'false'],
      ['color.ui', 'always'],
      ['diff.external', 'no-such-diff-tool'],
    ];
    for (const [key, value] of settings) r().git('config', key, value);
    expect(branchDigest()).toBe(before);
  });

  it('ignores GIT_DIFF_OPTS and other diff variables in the environment', () => {
    r().write('a.txt', L8);
    r().commitAll('feat');
    const before = branchDigest();
    const hostile = createGit(r().dir, {
      ...r().env,
      GIT_DIFF_OPTS: '--unified=0',
      GIT_EXTERNAL_DIFF: 'no-such-diff-tool',
    });
    expect(branchDigest(hostile)).toBe(before);
  });

  it('keeps files after a submodule in the digest when diff.submodule=log', () => {
    setGitlink(r(), 'lib', 'a'.repeat(40));
    r().git('commit', '-q', '-m', 'add lib');
    r().git('push', '-q', 'origin', 'feat:main');
    r().git('fetch', '-q', 'origin');
    r().git('config', 'diff.submodule', 'log');
    r().write('a.txt', L8);
    setGitlink(r(), 'lib', 'b'.repeat(40));
    r().commitAll('feat');
    const before = branchDigest();
    r().write('z.txt', 'changed after the submodule\n');
    r().commitAll('later file');
    expect(branchDigest()).not.toBe(before);
  });

  it('sees a submodule change even when submodules are ignored in config', () => {
    setGitlink(r(), 'lib', 'a'.repeat(40));
    r().git('commit', '-q', '-m', 'add lib');
    r().git('push', '-q', 'origin', 'feat:main');
    r().git('fetch', '-q', 'origin');
    setGitlink(r(), 'lib', 'b'.repeat(40));
    r().git('commit', '-q', '-m', 'bump lib');
    const plain = branchDigest();
    r().git('config', 'diff.ignoreSubmodules', 'all');
    expect(plain).toMatch(HEX_DIGEST);
    expect(branchDigest()).toBe(plain);
  });

  it('digests the pushed objects, not replacement objects', () => {
    r().write('a.txt', L8);
    const reviewed = r().commitAll('reviewed');
    const reviewedDigest = branchDigest();
    r().git('reset', '-q', '--hard', 'main');
    r().write('a.txt', 'something else\n');
    const pushed = r().commitAll('pushed instead');
    const pushedDigest = branchDigest();
    r().git('replace', pushed, reviewed);
    expect(pushedDigest).not.toBe(reviewedDigest);
    expect(branchDigest()).toBe(pushedDigest);
  });

  it('ignores a grafts file that would move the fork point onto the branch', () => {
    const forkPoint = r().git('rev-parse', 'HEAD');
    r().write('g.txt', 'g\n');
    const firstOnBranch = r().commitAll('adds g');
    r().write('h.txt', 'h\n');
    r().commitAll('adds h');
    advanceMain(() => r().write('c.txt', 'new\n'));
    const mainTip = r().git('rev-parse', BASE_REF);
    writeFileSync(
      join(r().dir, '.git', 'info', 'grafts'),
      `${mainTip} ${firstOnBranch}\n`,
    );
    expect(mergeBase(git, 'HEAD')).toBe(forkPoint);
  });

  it('keeps the real cause when merge-base fails', () => {
    r().git('checkout', '-q', '--orphan', 'other');
    r().commitAll('unrelated');
    expect(() => mergeBase(git, 'HEAD')).toThrow(/git merge-base/);
  });

  it('rejects option-like revisions without running git on them', () => {
    const target = join(r().root, 'written-by-git');
    expect(() => digestRange(git, `--output=${target}`, 'HEAD')).toThrow(
      GateEnvError,
    );
    expect(() => digestRange(git, 'HEAD', '--ext-diff')).toThrow(GateEnvError);
    expect(existsSync(target)).toBe(false);
  });
});

describe('digestStaged', () => {
  it('equals the committed digest once the staged change is committed', () => {
    const base = mergeBase(git, 'HEAD');
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    const staged = digestStaged(git, base);
    r().git('commit', '-q', '-m', 'feat');
    expect(staged).toMatch(HEX_DIGEST);
    expect(branchDigest()).toBe(staged);
  });

  it('ignores unstaged changes', () => {
    const base = mergeBase(git, 'HEAD');
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    const staged = digestStaged(git, base);
    r().write('s.sh', 'echo unstaged\n');
    expect(digestStaged(git, base)).toBe(staged);
  });

  it('does not run a configured core.fsmonitor command', () => {
    const marker = join(r().root, 'fsmonitor-ran');
    const monitor = join(r().root, 'monitor.sh');
    writeFileSync(monitor, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(monitor, 0o755);
    r().write('a.txt', L8);
    r().git('add', 'a.txt');
    // Configured after staging: the helper's own `git add` would run it.
    r().git('config', 'core.fsmonitor', monitor);
    digestStaged(git, mergeBase(git, 'HEAD'));
    expect(existsSync(marker)).toBe(false);
  });

  it('rejects an option-like base', () => {
    expect(() => digestStaged(git, '--output=/dev/null')).toThrow(GateEnvError);
  });
});

describe('parsePatchId', () => {
  it('returns the id of a single patch read from stdin', () => {
    expect(parsePatchId(`${'c'.repeat(40)} ${ZERO}\n`)).toBe('c'.repeat(40));
    expect(parsePatchId(`${'d'.repeat(64)} ${'0'.repeat(64)}`)).toBe(
      'd'.repeat(64),
    );
  });

  it.each([
    ['nothing', ''],
    ['two patches', `${'c'.repeat(40)} ${ZERO}\n${'e'.repeat(40)} ${ZERO}\n`],
    ['a commit id instead of zeros', `${'c'.repeat(40)} ${'f'.repeat(40)}`],
    ['a path-like id', `../../x ${ZERO}`],
  ])('fails closed on %s', (_label, output) => {
    expect(() => parsePatchId(output)).toThrow(GateEnvError);
  });
});
