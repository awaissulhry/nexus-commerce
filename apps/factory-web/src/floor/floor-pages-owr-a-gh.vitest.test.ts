import { readFileSync } from 'node:fs'
import { createElement, type ComponentType, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { designScreen as sdsScreen } from './tasks/sds/fixtures'
import { FLOOR_NAMESPACES } from './tasks/routes'

/**
 * owr-a-gh-floor-pages (glitch hunt, S2's visual review V15-P04, V15-P09, V15-P32, and the Urdu walk): a chain with no steps names its
 * chain; a device that is no line board never stays on the board's page; the cabinet reader's safety facts read at the floor's body
 * size and its cabinets are floor buttons; the worker notice names Urdu «اردو», never "UR".
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-a-gh-floor-pages', () => {
  it('a chain with no steps names its chain above "no steps yet"', () => {
    expect(read('./chains/view/ChainView.tsx')).toMatch(/if \(!step\)\s*return \(\s*<>\s*<h2 className="fw-fc-hero-name">\{chainNameOf\(chain\)\}<\/h2>\s*<FloorEmpty/)
  })

  it('a device that is no line board leaves the board\'s page: Home, or sign-in', () => {
    expect(read('./FloorApp.tsx')).toMatch(/if \(pathname === DISPLAY\) \{\s*router\.replace\(me \? HOME : SIGN_IN\)\s*return\s*\}/)
  })

  it('the notice names a floor language in its own words (Urdu «اردو»)', () => {
    const view = read('./notice/view/NoticeView.tsx')
    expect(view).toContain('isFloorLocale(language) ? FLOOR_LOCALE_NAMES[language] : language.toUpperCase()')
  })

  it('the cabinet reader: cabinets are floor buttons (one pressed), the safety facts at body size, in Italian and in Urdu', () => {
    const View = sdsScreen.view as ComponentType<{ model: unknown }>
    const model = sdsScreen.cases.find((entry) => entry.id === 'cabinet')!.model
    for (const spoken of ['it', 'ur'] as const) {
      const tree: ReactElement = createElement(I18nProvider, { locale: spoken === 'ur' ? 'en' : spoken, messages: messagesFor(spoken, FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: spoken }, createElement(View, { model })))
      const html = renderToString(tree)
      expect(html, spoken).not.toContain('<select')
      expect(html, spoken).toMatch(/class="fw-sds-cabinets"/)
      expect(html.match(/aria-pressed="true"/g)?.length, spoken).toBe(1)
      expect(html, spoken).toContain('fw-sds-fact')
    }
    expect(read('./tasks/sds/sds.css')).toMatch(/\.fw-sds-fact \{\s*margin: 0;\s*color: var\(--nds-text\);\s*font-size: var\(--nds-density-font-body\);/)
  })
})
