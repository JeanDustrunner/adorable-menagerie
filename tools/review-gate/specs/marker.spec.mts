import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GateEnvError } from '../src/git.mts';
import {
  type Marker,
  markerPath,
  readMarker,
  writeMarker,
} from '../src/marker.mts';

const DIGEST = 'c'.repeat(40);
const marker: Marker = {
  version: 1,
  digest: DIGEST,
  base: 'a'.repeat(40),
  head: 'b'.repeat(40),
  branch: 'feat/x',
  reviewers: ['code-reviewer'],
  openCritical: 0,
  openHigh: 0,
  report: null,
  session: null,
  recordedAt: '2026-11-29T12:00:00.000Z',
};

let dir: string;

beforeEach(() => {
  dir = join(
    mkdtempSync(join(tmpdir(), 'review-gate-marker-')),
    'review-markers',
  );
});

afterEach(() => rmSync(join(dir, '..'), { recursive: true, force: true }));

describe('markerPath', () => {
  it('names the file after the digest', () => {
    expect(markerPath(dir, DIGEST)).toBe(join(dir, `${DIGEST}.json`));
  });

  it.each(['empty', '../../etc/passwd', 'C'.repeat(40), ''])(
    'refuses the digest %s',
    (digest) => {
      expect(() => markerPath(dir, digest)).toThrow(GateEnvError);
    },
  );
});

describe('writeMarker and readMarker', () => {
  it('round-trips a marker and leaves no temporary file', () => {
    writeMarker(dir, marker);
    expect(readMarker(dir, DIGEST)).toEqual({ status: 'ok', marker });
    expect(readdirSync(dir)).toEqual([`${DIGEST}.json`]);
  });

  it('reports a missing marker', () => {
    expect(readMarker(dir, DIGEST).status).toBe('missing');
  });

  it('treats a file that is not JSON as invalid', () => {
    writeMarker(dir, marker);
    writeFileSync(markerPath(dir, DIGEST), '{not json');
    expect(readMarker(dir, DIGEST).status).toBe('invalid');
  });

  it.each([
    ['another digest', { digest: 'd'.repeat(40) }],
    ['another version', { version: 2 }],
    ['reviewers that are not strings', { reviewers: [1] }],
    ['a negative count', { openHigh: -1 }],
    ['a fractional count', { openCritical: 0.5 }],
    ['a base that is not a sha', { base: 'main' }],
    ['a missing date', { recordedAt: 7 }],
    ['a date that is not ISO-8601', { recordedAt: 'yesterday' }],
    ['an empty reviewer name', { reviewers: [''] }],
    ['a reviewer name with spaces', { reviewers: ['code-reviewer '] }],
  ])('treats a marker with %s as invalid', (_label, change) => {
    writeMarker(dir, marker);
    writeFileSync(
      markerPath(dir, DIGEST),
      JSON.stringify({ ...marker, ...change }),
    );
    expect(readMarker(dir, DIGEST).status).toBe('invalid');
  });

  it('does not write through a symlink at the temporary path', () => {
    const target = join(dir, '..', 'target.txt');
    writeFileSync(target, 'untouched');
    mkdirSync(dir, { recursive: true });
    symlinkSync(target, `${markerPath(dir, DIGEST)}.${process.pid}.tmp`);
    expect(() => writeMarker(dir, marker)).toThrow(GateEnvError);
    expect(readFileSync(target, 'utf8')).toBe('untouched');
  });

  it('turns a file-system failure into GateEnvError and leaves no temporary file', () => {
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o500);
    try {
      expect(() => writeMarker(dir, marker)).toThrow(GateEnvError);
    } finally {
      chmodSync(dir, 0o700);
    }
    expect(readdirSync(dir)).toEqual([]);
  });

  it('treats a JSON value that is not an object as invalid', () => {
    writeMarker(dir, marker);
    writeFileSync(markerPath(dir, DIGEST), '[]');
    expect(readMarker(dir, DIGEST).status).toBe('invalid');
  });
});
