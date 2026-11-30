import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GateEnvError,
  assertGitVersion,
  createGit,
  parseGitVersion,
  parseRevision,
  parseSha,
  sanitizeGitEnv,
} from '../src/git.mts';
import { createTempRepo, type TempRepo } from './support/temp-repo.mts';

const SHA1 = 'a'.repeat(40);
const SHA256 = 'b'.repeat(64);

describe('parseSha', () => {
  it.each([SHA1, SHA256, '0123456789abcdef0123456789abcdef01234567'])(
    'accepts the full object name %s',
    (sha) => {
      expect(parseSha(sha)).toBe(sha);
    },
  );

  it.each([
    ['empty', ''],
    ['short', 'abc123'],
    ['41 characters', 'a'.repeat(41)],
    ['uppercase', 'A'.repeat(40)],
    ['non-hex', 'g'.repeat(40)],
    ['trailing newline', `${SHA1}\n`],
    ['a ref name', 'refs/heads/main'],
    ['an option', '--output=/tmp/x'],
  ])('rejects %s input', (_label, value) => {
    expect(() => parseSha(value)).toThrow(GateEnvError);
  });
});

describe('parseRevision', () => {
  it('accepts HEAD and full object names', () => {
    expect(parseRevision('HEAD')).toBe('HEAD');
    expect(parseRevision(SHA1)).toBe(SHA1);
  });

  it.each(['--output=/tmp/x', '--ext-diff', 'main', 'HEAD~1', ''])(
    'rejects %s',
    (value) => {
      expect(() => parseRevision(value)).toThrow(GateEnvError);
    },
  );
});

describe('parseGitVersion', () => {
  it('reads major, minor and patch', () => {
    expect(parseGitVersion('git version 2.53.0')).toEqual([2, 53, 0]);
  });

  it('ignores vendor suffixes', () => {
    expect(parseGitVersion('git version 2.39.5.windows.1')).toEqual([2, 39, 5]);
  });

  it('throws on unrecognised output', () => {
    expect(() => parseGitVersion('not git')).toThrow(GateEnvError);
  });
});

describe('assertGitVersion', () => {
  it.each(['git version 2.39.0', 'git version 2.53.0', 'git version 3.0.1'])(
    'accepts %s',
    (output) => {
      expect(() => assertGitVersion(output)).not.toThrow();
    },
  );

  it.each(['git version 2.38.9', 'git version 1.99.0'])(
    'rejects %s because patch-id --verbatim needs 2.39',
    (output) => {
      expect(() => assertGitVersion(output)).toThrow(/2\.39/);
    },
  );
});

describe('sanitizeGitEnv', () => {
  const input: NodeJS.ProcessEnv = {
    PATH: '/usr/bin',
    GIT_DIR: '/repo/.git',
    GIT_INDEX_FILE: '/repo/.git/index',
    GIT_DIFF_OPTS: '--unified=0',
    GIT_EXTERNAL_DIFF: '/tmp/evil',
    GIT_CONFIG_PARAMETERS: "'diff.noprefix'='true'",
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.fsmonitor',
    GIT_CONFIG_VALUE_0: '/tmp/evil',
    GIT_REPLACE_REF_BASE: 'refs/fake/',
    GIT_GRAFT_FILE: '/tmp/grafts',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_GLOB_PATHSPECS: '1',
    GIT_NOGLOB_PATHSPECS: '1',
    GIT_ICASE_PATHSPECS: '1',
    git_diff_opts: '--unified=0',
  };

  it('drops variables that change diff output, swap objects or inject config', () => {
    const env = sanitizeGitEnv(input);
    for (const key of [
      'GIT_DIFF_OPTS',
      'GIT_EXTERNAL_DIFF',
      'GIT_CONFIG_PARAMETERS',
      'GIT_CONFIG_COUNT',
      'GIT_CONFIG_KEY_0',
      'GIT_CONFIG_VALUE_0',
      'GIT_REPLACE_REF_BASE',
      'GIT_LITERAL_PATHSPECS',
      'GIT_GLOB_PATHSPECS',
      'GIT_NOGLOB_PATHSPECS',
      'GIT_ICASE_PATHSPECS',
      'git_diff_opts',
    ]) {
      expect(env).not.toHaveProperty(key);
    }
  });

  it('keeps the variables a hook needs and disables prompts and lazy fetches', () => {
    const env = sanitizeGitEnv(input);
    expect(env).toMatchObject({
      PATH: '/usr/bin',
      GIT_DIR: '/repo/.git',
      GIT_INDEX_FILE: '/repo/.git/index',
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1',
      // Not dropped: git would fall back to .git/info/grafts.
      GIT_GRAFT_FILE: '/dev/null',
    });
  });

  it('does not modify its input', () => {
    const copy = { ...input };
    sanitizeGitEnv(input);
    expect(input).toEqual(copy);
  });
});

describe('createGit', () => {
  let repo: TempRepo | undefined;

  afterEach(() => {
    repo?.cleanup();
    repo = undefined;
  });

  it('refuses an option before the subcommand, which could undo the pinned config', () => {
    repo = createTempRepo();
    const git = createGit(repo.dir, repo.env);
    expect(() => git.text(['-c', 'core.fsmonitor=x', 'status'])).toThrow(
      GateEnvError,
    );
  });

  it('runs git in the given directory and returns trimmed text', () => {
    repo = createTempRepo();
    const git = createGit(repo.dir, repo.env);
    expect(git.text(['rev-parse', '--is-inside-work-tree'])).toBe('true');
  });

  it('passes input on stdin', () => {
    repo = createTempRepo();
    const git = createGit(repo.dir, repo.env);
    const blob = git.text(['hash-object', '--stdin'], Buffer.from('hello\n'));
    expect(blob).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
  });

  it('returns raw bytes without trimming', () => {
    repo = createTempRepo();
    const git = createGit(repo.dir, repo.env);
    const bytes = git.bytes(['hash-object', '--stdin'], Buffer.from('hello\n'));
    expect(bytes.toString('utf8')).toBe(
      'ce013625030ba8dba906f756967f9e9ca394464a\n',
    );
  });

  it('overrides repository config that changes paths or runs commands', () => {
    repo = createTempRepo();
    repo.git('config', 'core.quotePath', 'false');
    repo.git('config', 'core.fsmonitor', '/no/such/monitor');
    const git = createGit(repo.dir, repo.env);
    expect(git.text(['config', 'core.quotePath'])).toBe('true');
    expect(git.text(['config', 'core.fsmonitor'])).toBe('false');
  });

  it("throws GateEnvError carrying git's message when git fails", () => {
    repo = createTempRepo();
    const git = createGit(repo.dir, repo.env);
    expect(() => git.text(['rev-parse', '--verify', 'no-such-ref'])).toThrow(
      GateEnvError,
    );
    expect(() => git.text(['no-such-command'])).toThrow(/no-such-command/);
  });

  it('names the system error when git cannot start', () => {
    repo = createTempRepo();
    const git = createGit(join(repo.root, 'missing-dir'), repo.env);
    expect(() => git.text(['status'])).toThrow(/ENOENT/);
  });
});
