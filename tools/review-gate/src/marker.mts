import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { GateEnvError } from './git.mts';

/** Review evidence for one exact change set, named after its digest. */
export interface Marker {
  readonly version: 1;
  readonly digest: string;
  /** The fork point with origin/main when the review was recorded. */
  readonly base: string;
  readonly head: string | null;
  readonly branch: string | null;
  readonly reviewers: readonly string[];
  readonly openCritical: number;
  readonly openHigh: number;
  readonly report: string | null;
  readonly session: string | null;
  readonly recordedAt: string;
}

export type ReadResult =
  | { readonly status: 'ok'; readonly marker: Marker }
  | { readonly status: 'missing' | 'invalid'; readonly reason: string };

const HEX_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The marker file for `digest`; only a hex digest can become a file name. */
export function markerPath(dir: string, digest: string): string {
  if (!HEX_ID.test(digest)) {
    throw new GateEnvError(`not a digest: ${JSON.stringify(digest)}`);
  }
  return join(dir, `${digest}.json`);
}

/** Writes atomically: a reader never sees a half-written marker. */
export function writeMarker(dir: string, marker: Marker): void {
  const path = markerPath(dir, marker.digest);
  const temporary = `${path}.${process.pid}.tmp`;
  let created = false;
  try {
    mkdirSync(dir, { recursive: true });
    // 'wx' refuses anything already at the path, a symlink included.
    writeFileSync(temporary, `${JSON.stringify(marker, null, 2)}\n`, {
      flag: 'wx',
      mode: 0o600,
    });
    created = true;
    renameSync(temporary, path);
  } catch (error) {
    if (created) rmSync(temporary, { force: true });
    throw new GateEnvError(
      `cannot write review marker ${path}: ${(error as Error).message}`,
    );
  }
}

/** Reviewer names are short lowercase slugs such as `code-reviewer`. */
export const isReviewerName = (value: unknown): boolean =>
  typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value);

export function readMarker(dir: string, digest: string): ReadResult {
  const path = markerPath(dir, digest);
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    const missing = (error as { code?: unknown }).code === 'ENOENT';
    return missing
      ? { status: 'missing', reason: `no marker at ${path}` }
      : { status: 'invalid', reason: `cannot read ${path}: ${String(error)}` };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { status: 'invalid', reason: `${path} is not valid JSON` };
  }
  return isMarker(value, digest)
    ? { status: 'ok', marker: value }
    : { status: 'invalid', reason: `${path} is not a valid marker` };
}

function isMarker(value: unknown, digest: string): value is Marker {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const m = value as Record<string, unknown>;
  return (
    m.version === 1 &&
    m.digest === digest &&
    isHex(m.base) &&
    (m.head === null || isHex(m.head)) &&
    isNullableString(m.branch) &&
    Array.isArray(m.reviewers) &&
    m.reviewers.every(isReviewerName) &&
    isCount(m.openCritical) &&
    isCount(m.openHigh) &&
    isNullableString(m.report) &&
    isNullableString(m.session) &&
    isIsoInstant(m.recordedAt)
  );
}

const isHex = (value: unknown): boolean =>
  typeof value === 'string' && HEX_ID.test(value);
const isNullableString = (value: unknown): boolean =>
  value === null || typeof value === 'string';
const isIsoInstant = (value: unknown): boolean =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
  !Number.isNaN(Date.parse(value));
const isCount = (value: unknown): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
