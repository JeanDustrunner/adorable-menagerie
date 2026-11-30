import { describe, expect, it } from 'vitest';
import { GateEnvError } from '../src/git.mts';
import { isDeletion, parsePushLines } from '../src/push-check.mts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ZERO = '0'.repeat(40);

describe('parsePushLines', () => {
  it('returns nothing for empty input', () => {
    expect(parsePushLines('')).toEqual([]);
    expect(parsePushLines('\n')).toEqual([]);
  });

  it('parses one line per ref', () => {
    const text = `refs/heads/feat ${A} refs/heads/feat ${ZERO}\nrefs/tags/v1 ${B} refs/tags/v1 ${ZERO}\n`;
    expect(parsePushLines(text)).toEqual([
      {
        localRef: 'refs/heads/feat',
        localSha: A,
        remoteRef: 'refs/heads/feat',
        remoteSha: ZERO,
      },
      {
        localRef: 'refs/tags/v1',
        localSha: B,
        remoteRef: 'refs/tags/v1',
        remoteSha: ZERO,
      },
    ]);
  });

  it('accepts SHA-256 object names', () => {
    const long = 'c'.repeat(64);
    const [ref] = parsePushLines(`HEAD ${long} refs/heads/x ${'0'.repeat(64)}`);
    expect(ref.localSha).toBe(long);
  });

  it('keeps a source expression with spaces as the local ref', () => {
    // git prints the user's source text for a non-ref source (review finding).
    const [ref] = parsePushLines(
      `HEAD@{1 day ago} ${A} refs/heads/x ${ZERO}\n`,
    );
    expect(ref).toEqual({
      localRef: 'HEAD@{1 day ago}',
      localSha: A,
      remoteRef: 'refs/heads/x',
      remoteSha: ZERO,
    });
  });

  it.each([
    ['too few fields', `refs/heads/feat ${A} refs/heads/feat`],
    ['too many fields', `refs/heads/feat ${A} refs/heads/feat ${ZERO} x`],
    ['a short sha', `refs/heads/feat abc123 refs/heads/feat ${ZERO}`],
    ['an option as a sha', `refs/heads/feat --all refs/heads/feat ${ZERO}`],
    ['a blank line between refs', `x ${A} y ${ZERO}\n\nx ${A} y ${ZERO}`],
    ['a control character in a ref', `refs/heads/\u001b[2J ${A} y ${ZERO}`],
    ['a space in the remote ref', `x ${A} refs/heads/a b ${ZERO}`],
    ['an empty local ref', ` ${A} y ${ZERO}`],
  ])('rejects %s', (_, text) => {
    expect(() => parsePushLines(text)).toThrow(GateEnvError);
  });
});

describe('isDeletion', () => {
  it('is true only when the local side is all zeros', () => {
    expect(
      isDeletion({
        localRef: '(delete)',
        localSha: ZERO,
        remoteRef: 'refs/heads/old',
        remoteSha: A,
      }),
    ).toBe(true);
    expect(
      isDeletion({
        localRef: 'refs/heads/feat',
        localSha: A,
        remoteRef: 'refs/heads/feat',
        remoteSha: ZERO,
      }),
    ).toBe(false);
  });
});
