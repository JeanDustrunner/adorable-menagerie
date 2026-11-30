import type { Metadata } from 'next';
import { DM_Sans, Lora } from 'next/font/google';
import type { ReactNode } from 'react';
import { DemoNotice } from '../components/shell/DemoNotice';
import { SiteFooter } from '../components/shell/SiteFooter';
import { SiteHeader } from '../components/shell/SiteHeader';
import { SkipLink } from '../components/shell/SkipLink';
import { VillageRow } from '../components/shell/VillageRow';
import { siteLanguage, siteMetadata } from '../lib/site';
import './global.css';

// Self-hosted by next/font, so the CSP (`font-src 'self'`) stays unchanged.
// latin-ext carries the Polish letters.
const headingFont = Lora({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-heading',
  display: 'swap',
});

const bodyFont = DM_Sans({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-body',
  display: 'swap',
});

export const metadata: Metadata = siteMetadata;

export default function RootLayout({ children }: { children: ReactNode }) {
  // data-theme names the active palette; a future [data-theme] block in tokens.css
  // can override the palette layer for another theme (ADR-0005).
  return (
    <html
      lang={siteLanguage}
      data-theme="menazeria"
      className={`${headingFont.variable} ${bodyFont.variable}`}
    >
      <body>
        <SkipLink />
        <DemoNotice />
        <SiteHeader />
        {/* Wide screens paint the side houses on this wrapper, so they run on
            behind the village row down to the footer. */}
        <div className="page-decor">
          <main id="main" tabIndex={-1}>
            {children}
          </main>
          <VillageRow />
        </div>
        <SiteFooter />
      </body>
    </html>
  );
}
