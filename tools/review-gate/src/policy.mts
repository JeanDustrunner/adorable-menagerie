export const CODE_REVIEWER = 'code-reviewer';
export const SECURITY_REVIEWER = 'security-reviewer';

/**
 * A floor, not the definition: changes here always need the security
 * reviewer. Other security triggers (input handling, file paths, external
 * calls) still need judgement; anyone can add the reviewer voluntarily.
 */
const SECURITY_PATHS: readonly RegExp[] = [
  /^\.githooks\//,
  /^\.github\//,
  /^tools\/review-gate\//,
  /(?:^|\/)package(?:-lock)?\.json$/,
  /(?:^|\/)next\.config\.[^/]+$/,
  // Files that define commands, checks or strictness (AGENTS.md: never weaken them).
  /(?:^|\/)(?:nx|project)\.json$/,
  /(?:^|\/)\.npmrc$/,
  /(?:^|\/)(?:eslint|vitest|vite)\.config\.[^/]+$/,
  /(?:^|\/)tsconfig[^/]*\.json$/,
  /(?:^|\/)\.git(?:modules|attributes)$/,
];

export function requiredReviewers(paths: readonly string[]): string[] {
  const touchesSecurity = paths.some((path) =>
    SECURITY_PATHS.some((pattern) => pattern.test(path)),
  );
  return touchesSecurity ? [CODE_REVIEWER, SECURITY_REVIEWER] : [CODE_REVIEWER];
}

export interface Evidence {
  readonly reviewers: readonly string[];
  readonly openCritical: number;
  readonly openHigh: number;
}

/** Why `evidence` does not cover the change; empty when it does. */
export function evidenceProblems(
  evidence: Evidence,
  required: readonly string[],
): string[] {
  const missing = required
    .filter((reviewer) => !evidence.reviewers.includes(reviewer))
    .map((reviewer) => `missing review by ${reviewer}`);
  const open = [
    evidence.openCritical > 0
      ? `${evidence.openCritical} CRITICAL finding(s) still open`
      : null,
    evidence.openHigh > 0
      ? `${evidence.openHigh} HIGH finding(s) still open`
      : null,
  ].filter((problem): problem is string => problem !== null);
  return [...missing, ...open];
}
