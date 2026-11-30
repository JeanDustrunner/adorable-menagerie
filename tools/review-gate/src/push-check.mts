import { GateEnvError, parseSha } from './git.mts';

/** One line of pre-push stdin: what git is about to send for one ref. */
export interface PushRef {
  readonly localRef: string;
  readonly localSha: string;
  readonly remoteRef: string;
  readonly remoteSha: string;
}

/** A ref name as printed by git: no spaces and no control characters. */
const isRefNameChar = (char: string): boolean => {
  const code = char.charCodeAt(0);
  return code > 0x20 && code !== 0x7f;
};

/**
 * Parses pre-push stdin: one `<local-ref> <local-sha> <remote-ref> <remote-sha>`
 * line per ref (githooks(5)). Anything else is an error, so the gate never
 * guesses what is being pushed.
 */
export function parsePushLines(text: string): PushRef[] {
  const lines = text.endsWith('\n') ? text.slice(0, -1) : text;
  if (lines === '') return [];
  return lines.split('\n').map(parseLine);
}

/**
 * Read from the right: the last three fields (sha, ref, sha) never contain
 * spaces, but git prints a non-ref source such as `HEAD@{1 day ago}` verbatim
 * as the local ref. That field is only ever displayed, never passed to git.
 */
function parseLine(line: string): PushRef {
  const fields = line.split(' ');
  if (fields.length < 4) {
    throw new GateEnvError(
      `unexpected pre-push input line: ${JSON.stringify(line)}`,
    );
  }
  const [localSha, remoteRef, remoteSha] = fields.slice(-3);
  const localRef = fields.slice(0, -3).join(' ');
  return {
    localRef: parseLocalRef(localRef),
    localSha: parseSha(localSha),
    remoteRef: parseRefName(remoteRef),
    remoteSha: parseSha(remoteSha),
  };
}

/** The local side may contain spaces (see parseLine), never control characters. */
function parseLocalRef(value: string): string {
  return parseName(value, (char) => char === ' ' || isRefNameChar(char));
}

function parseRefName(value: string): string {
  return parseName(value, isRefNameChar);
}

function parseName(value: string, allowed: (char: string) => boolean): string {
  if (value === '' || !Array.from(value).every(allowed)) {
    throw new GateEnvError(`not a ref name: ${JSON.stringify(value)}`);
  }
  return value;
}

/** Git marks a deletion with an all-zero local object name. */
export function isDeletion(ref: PushRef): boolean {
  return /^0+$/.test(ref.localSha);
}
