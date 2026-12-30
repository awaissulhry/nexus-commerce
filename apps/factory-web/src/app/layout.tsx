import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { cookies } from 'next/headers'
import { preload } from 'react-dom'
/*
 * The design system, once for the whole app, in the cascade order the DS resolves conflicts by (as Commerce's root
 * layout): tokens → primitives → components → patterns → a11y last (its focus and reduced-motion rules win). The full
 * `tokens.css`: this app has no Tailwind, so the platform alias names need no withholding.
 */
import '@nexus/ui/styles/tokens.css'
import '@nexus/ui/styles/primitives.css'
import '@nexus/ui/styles/components.css'
import '@nexus/ui/styles/patterns.css'
import '@nexus/ui/styles/a11y.css'
import '../shell/base.css'
import '../shell/finger.css' // a phone is used with a finger
import '../shell/grid-edges.css'
import '../lib/sum-line/sum-line.css'
import '../lib/going/going.css'
import '../lib/first-picture/first-picture.css'
import './fonts/fonts.css'
import interLatin from './fonts/inter/inter-latin-wght-normal.woff2'
import monoLatin from './fonts/jetbrains-mono/jetbrains-mono-latin-wght-normal.woff2'
import { WordLists } from '../lib/i18n/lists'
import { WordsLine } from '../lib/i18n/WordsLine'
import { NewVersion } from '../lib/new-version/NewVersion'
import { floorAppVersion } from '../floor/install'
import { wordsVersion } from '../lib/i18n/word-version'
import { LocaleSwitchHost } from '../lib/i18n/LocaleSwitchHost'
import { ErrorReporting } from '../observability/ErrorReporting'
import { RouterGuard } from '../lib/router-guard/RouterGuard' // fx-12
import { createTranslator, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { requestLocale } from '../lib/i18n/server'
import { PdfProvider } from '../lib/pdf/PdfProvider'
import { DetailsBoxes } from '../lib/details-box/DetailsBoxes'
import { SmallTables } from '../lib/small-tables/SmallTables'
import { RefusalInSight } from '../lib/refusal-in-sight/RefusalInSight'
import { HintFollows } from '../lib/hint-follows/HintFollows'
import { WholeText } from '../lib/whole-text/WholeText'
import { GoingLine } from '../lib/i18n/GoingLine'
import { LostPress } from '../lib/lost-press/LostPress'
import { SecondTap } from '../lib/second-tap/SecondTap'
import { CallFirst } from '../lib/call-first/CallFirst'
import { PaperTheme } from '../lib/theme/PaperTheme'
import { THEME_COOKIE, THEME_SCRIPT, themeModeOf } from '../lib/theme/theme'

export const metadata: Metadata = {
  title: 'Nexus Factory',
}

// The DS fonts, as Commerce: Inter for text, JetBrains Mono for figures (fonts/fonts.css). The letters every page needs are asked for with
// the page itself, so its text does not change face after it is drawn. English and Italian need these two; a name with a Polish or Turkish letter brings
// the file that has it (85 KB) by itself.
const EVERY_PAGE = [interLatin, monoLatin]

/**
 * The root of every view (Office, Floor, Portal, Links): the language (`<html lang>`; the office puts the person's own
 * over it), the theme (the cookie's explicit dark is rendered by the server; "system" is set before paint by the inline
 * script), the skip link, the UI text, and pdf.js for every PDF viewer.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await requestLocale()
  const theme = themeModeOf((await cookies()).get(THEME_COOKIE)?.value)
  const t = createTranslator(locale, messagesFor(locale, ['shell']).shell ?? {})
  for (const file of EVERY_PAGE) preload(file, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  return (
    <html lang={locale} className={theme === 'dark' ? 'dark' : undefined} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <a href="#main-content" className="fw-skip">
          {t('a11y.skipToContent')}
        </a>
        {/* B-W2a-42 (PLT-218): uncaught errors become redacted reports (fake sink; off in production). */}
        <ErrorReporting />
        {/* fx-12: the Next router never loops against a server of another build, nor on one address it cannot read. */}
        <RouterGuard />
        <I18nProvider locale={locale} messages={messagesFor(locale, ['shell'])}>
          <WordLists version={wordsVersion()}>
            <LocaleSwitchHost>
              <PdfProvider>{children}</PdfProvider>
            </LocaleSwitchHost>
          </WordLists>
        </I18nProvider>
        {/* A text that ends in dots is read whole when the mouse rests on it, on every page. */}
        <WholeText />
        {/* A hint that is open stays at its button when the page moves under it. */}
        <HintFollows />
        <RefusalInSight />
        {/* A details box whose words come after it opened is placed again, whole in the window. */}
        <DetailsBoxes />
        {/* A small table shows its words whole: beside each other when they fit its box, else as cards. */}
        <SmallTables />
        {/* A page prints light, also from a dark screen. */}
        <PaperTheme />
        {/* A second tap is no press on what came under the finger, on every page. */}
        <SecondTap />
        {/* A press belongs to the button the finger went down on, also when the page moved it meanwhile. */}
        <LostPress />
        {/* A number to call asks nothing, whatever is not saved on the page. */}
        <CallFirst />
        {/* Another page was asked for and is on its way: it moves at once. */}
        <GoingLine />
        <WordsLine />
        <NewVersion version={floorAppVersion()} />
      </body>
    </html>
  )
}
