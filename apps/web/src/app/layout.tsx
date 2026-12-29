import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

/**
 * The design system, loaded once for the whole app (Phase 9.3).
 *
 * Until now these arrived only where an individual file imported them: `primitives.css`
 * reached 46 files and `a11y.css` reached ONE, so a DS component rendered unstyled on any
 * route where nothing happened to pull its stylesheet in — `.nds-btn` did not resolve on
 * /design at all. Styling that works by coincidence of import graph is the same defect as the
 * Tailwind content-glob gap, and it blocked every remaining 9.3 tranche.
 *
 * ORDER IS THE CASCADE. This design system resolves conflicts by source order, not
 * specificity: tokens → primitives → components → patterns → a11y, with a11y LAST so its
 * focus-visible and reduced-motion rules win. Do not reorder these five lines.
 *
 * `tokens-global.css`, NOT `tokens.css`: the global file withholds the eleven platform-alias
 * names (--text-*, --surface-*, --border-*). That protected Tailwind while globals.css defined
 * them as RGB channels for `rgb(var(--x) / <alpha-value>)`. Since 2026-10-01 globals.css does not
 * define them and Tailwind's text-primary / bg-card / border-default read `--nds-*` instead; only
 * the ads shell (`_shared/shared-shell.css`) still pins them as channels. Pages that import
 * `tokens.css` get them as colours. Whether this file can now publish them is an open follow-up.
 * Phase 9.0b is what made a global token file possible: see docs/PHASE-9-0B-TOKEN-FORM.md.
 */
import "@/design-system/styles/tokens-global.css";
import "@/design-system/styles/primitives.css";
import "@/design-system/styles/components.css";
import "@/design-system/styles/patterns.css";
import "@/design-system/styles/a11y.css";

// P0 — Inter (variable) as the app body font, exposed as --font-sans.
// `display: swap` keeps text visible during load; Inter is metrically
// close to the old system stack so there's no layout shift.
/* The three fonts are files in ./fonts (built from Google Fonts' own files, latin + latin-ext; see fonts/README.md), so
   `next build` fetches nothing: a Google Fonts fetch that failed used to fail the web image. `weight` is each variable
   file's range — without it the browser treats the face as 400 only and fakes bold.
   DS fonts (Owner, 2026-09-26: "Arial … must never happen again") — `adjustFontFallback: false` drops next/font's
   metric fallback face, which is local("Arial") (for next/font/local it is "Arial" by default): with it, every glyph the
   files lack (→ ≤ ≥ ✓ ↕ …) and all text before the font arrived was drawn in Arial. The fallback is now the system UI
   font. `scripts/check-font-families.mjs` holds this. */
const inter = localFont({
  src: "./fonts/inter-latin-ext.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-sans",
  display: "swap",
  adjustFontFallback: false,
  fallback: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
});

// P0-FC — Space Grotesk (geometric display) for headings + hero
// numerals, and JetBrains Mono for tabular data/metrics. The
// "command-center" type pairing of the futuristic console language.
// Exposed as --font-display / --font-mono (tailwind fontFamily.display
// / .mono). Loaded globally but only applied via the display/mono
// utility classes, so body text stays Inter.
const display = localFont({
  src: "./fonts/space-grotesk-latin-ext.woff2",
  weight: "300 700",
  style: "normal",
  variable: "--font-display",
  display: "swap",
  adjustFontFallback: false,
  fallback: ['ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
});
const mono = localFont({
  src: "./fonts/jetbrains-mono-latin-ext.woff2",
  weight: "100 800",
  style: "normal",
  variable: "--font-mono",
  display: "swap",
  adjustFontFallback: false,
  fallback: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
});
import { AppNavRail } from "@/app/_shared/AppNavRail";
import AppShell from "@/components/layout/AppShell";
import CommandPalette from "@/components/CommandPalette";
import { GlobalDlqBanner } from "@/components/dashboard/GlobalDlqBanner";
import { GlobalAccountHealthBanner } from "@/components/dashboard/GlobalAccountHealthBanner";
import { CompetitiveAlertWatcher } from "@/components/dashboard/CompetitiveAlertWatcher";
import { ToastProvider } from "@/components/ui/Toast";
import { ConfirmProvider } from "@/components/ui/ConfirmProvider";
import { AuthProvider } from "@/lib/auth/AuthProvider";
import { ProfileScopeProvider } from "@/app/_shared/ProfileScope";
import { ProfileNavigationGuard } from '@/app/_shared/ProfileNavigationGuard';
import { PageGuard } from "@/lib/auth/PageGuard";
import CopilotMount from "@/components/CopilotMount";
import { CutWords } from "./_shared/cut-words/CutWords";
import { TypedWords } from "./_shared/typed-words/TypedWords";
import { getServerLocale, getServerT } from "@/lib/i18n/server";
import { requireWebPage } from '@/lib/workspaces/server';

export const metadata: Metadata = {
  title: "Nexus Commerce",
  description: "Master catalog and multi-channel listing platform",
};

// PERF (Phase 1) — pin SSR functions to Frankfurt (EU), co-located with the
// Railway API + DB in europe-west4. Default was US-East (iad1), so every server
// render did a transatlantic round trip to the API on each fetch. Operators are
// EU-based, so this speeds up the whole app, not just advertising. Cascades to
// all nested routes.
export const preferredRegion = "fra1";

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireWebPage();
  // W5.13 — Read locale from the cookie that use-translations.ts
  // mirrors on every setLocale() call. Used for the html `lang`
  // attribute (screen readers use it for pronunciation + voice
  // selection — hardcoded "en" was wrong for Italian operators)
  // and for the skip-link text.
  const locale = await getServerLocale();
  const t = await getServerT();
  return (
    <html lang={locale} className={`${inter.variable} ${display.variable} ${mono.variable}`}>
      <body>
        {/* U.13 — skip-to-content link (WCAG 2.4.1 Bypass Blocks).
            Visually hidden until keyboard-focused, then anchors at
            the top of the viewport so screen-reader/keyboard users
            can jump past the sidebar nav on every page load. */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:bg-blue-600 focus:text-white focus:px-3 focus:py-2 focus:rounded focus:shadow-lg focus:font-medium"
        >
          {t('a11y.skipToContent')}
        </a>
        <AuthProvider>
        <ProfileScopeProvider>
        <ProfileNavigationGuard />
        <ToastProvider>
          <ConfirmProvider>
            {/* AppShell renders the full Nexus chrome for normal routes and a
                bare full-screen surface for standalone routes (Trading Desk).
                Slots are server components rendered identically to before. */}
            <AppShell
              sidebar={<AppNavRail />}
              banners={
                <>
                  {/* RT.16 — account-health banner FIRST (top of stack). */}
                  <GlobalAccountHealthBanner />
                  {/* RT.2 — global DLQ alert (hidden when depth=0). */}
                  <GlobalDlqBanner />
                </>
              }
              overlays={
                <>
                  {/* TB.2 — NotificationsBell and the MAP.1 account chip have MOVED into
                      AppTopBar. They were `fixed` elements here because this slot was the
                      desktop top-right chrome; with a real bar that is no longer true, and
                      leaving them would render a second bell beside the one in the bar.
                      CommandPalette stays: it is a keyboard surface with no resting UI, and
                      the bar's search field triggers it by event. */}
                  <CommandPalette />
                  {/* RT.13 — Buy Box loss alert listener (no visual UI). */}
                  <CompetitiveAlertWatcher />
                </>
              }
            >
              <PageGuard>{children}</PageGuard>
            </AppShell>
            {/* ACP.7b — page-aware copilot on EVERY route (incl. standalone
                surfaces); excludes public customer pages. One mount, no
                per-page edits. */}
            <CopilotMount />
            {/* Every text that is cut with "…" tells all of it, on hover and by keyboard. One mount, no per-page edits. */}
            <CutWords />
            {/* Esc or a press beside a window never throws away what was typed: the window says it once. One mount, no per-page edits. */}
            <TypedWords />
          </ConfirmProvider>
        </ToastProvider>
        </ProfileScopeProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
