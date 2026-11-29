import { describe, expect, it } from 'vitest';
import {
  CODE_REVIEWER,
  SECURITY_REVIEWER,
  evidenceProblems,
  requiredReviewers,
} from '../src/policy.mts';

describe('requiredReviewers', () => {
  it('asks for the code reviewer on ordinary changes', () => {
    expect(
      requiredReviewers(['apps/storefront/src/page.tsx', 'docs.md']),
    ).toEqual([CODE_REVIEWER]);
  });

  it.each([
    '.githooks/pre-push',
    '.github/workflows/ci.yml',
    'tools/review-gate/src/git.mts',
    'package.json',
    'package-lock.json',
    'apps/storefront/package.json',
    'apps/storefront/next.config.js',
    'nx.json',
    'apps/storefront/project.json',
    '.npmrc',
    'eslint.config.mjs',
    'apps/storefront/vitest.config.mts',
    'apps/x/vite.config.ts',
    'tsconfig.base.json',
    'apps/storefront/tsconfig.spec.json',
    '.gitmodules',
    '.gitattributes',
  ])('also asks for the security reviewer when %s changes', (path) => {
    expect(requiredReviewers(['README.md', path])).toEqual([
      CODE_REVIEWER,
      SECURITY_REVIEWER,
    ]);
  });

  it.each([
    'apps/github/x.ts',
    'mypackage.json',
    'next.config.d/x',
    'tools/other/a.ts',
  ])('does not treat %s as a security path', (path) => {
    expect(requiredReviewers([path])).toEqual([CODE_REVIEWER]);
  });
});

describe('evidenceProblems', () => {
  const clean = { reviewers: [CODE_REVIEWER], openCritical: 0, openHigh: 0 };

  it('accepts complete, clean evidence', () => {
    expect(evidenceProblems(clean, [CODE_REVIEWER])).toEqual([]);
  });

  it('names each missing reviewer', () => {
    expect(
      evidenceProblems({ ...clean, reviewers: [] }, [
        CODE_REVIEWER,
        SECURITY_REVIEWER,
      ]),
    ).toEqual([
      'missing review by code-reviewer',
      'missing review by security-reviewer',
    ]);
  });

  it('refuses open CRITICAL or HIGH findings', () => {
    expect(
      evidenceProblems({ ...clean, openCritical: 1, openHigh: 2 }, [
        CODE_REVIEWER,
      ]),
    ).toEqual([
      '1 CRITICAL finding(s) still open',
      '2 HIGH finding(s) still open',
    ]);
  });
});
