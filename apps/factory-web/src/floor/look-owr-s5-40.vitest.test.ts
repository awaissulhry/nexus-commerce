import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWords, useFloorWords } from '../lib/floor-words/FloorWords'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import type { FloorLocale } from '../lib/i18n/locales'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'

/**
 * owr-s5-40 — an Urdu floor draws each word on TWO lines, as the design (P/floor.js:7–8 FL / FW; R4 § 3 "the Urdu word above its small
 * English word"; look/S5.md S5-8 (2)): Me, the basket page, the Help window (Problem / Ask), the home, the bars — through the ONE part
 * lib/floor-words (FloorWords / useFloorWords), the English line from the en catalogue. The Italian and English floor stay one line, byte
 * for byte. Written, run at the end (Owner rule "checks only at the end").
 */

/** A floor screen drawn as the floor app draws it: the floor's language, the words of the base (Urdu = its drafts over English). */
const drawIn = (locale: FloorLocale, namespaces: readonly string[], node: ReactElement): string =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, [...namespaces]), children: node }) }))

describe('step 1 — the small English line is hidden from a screen reader (main\'s yes, 2026-12-02): one word read, never two', () => {
  it('FloorWords: the sub line carries aria-hidden; the Urdu word stays readable', () => {
    const html = renderToString(createElement(FloorWords, { words: 'مکمل', english: 'Done' }))
    expect(html).toContain('<span class="fw-fwords-sub" aria-hidden="true" lang="en" dir="ltr">Done</span>')
    expect(html).toContain('<span class="fw-fwords-main" lang="ur" dir="rtl">مکمل</span>')
    expect(html.match(/aria-hidden/g)).toHaveLength(1)
    // the older pin (urdu.vitest) still holds
    expect(html).toContain('lang="en" dir="ltr">Done<')
  })

  it('off Urdu nothing changes: the one word, no two-line part, no aria-hidden', () => {
    expect(renderToString(createElement(FloorWords, { words: 'Done', english: 'Done' }))).toBe('Done')
    expect(renderToString(createElement(FloorWords, { words: 'Fatto', english: null }))).toBe('Fatto')
    const Probe = () => createElement('span', null, useFloorWords('floor-basket')('dock.done'))
    for (const locale of ['it', 'en'] as const) {
      const html = drawIn(locale, ['floor-basket'], createElement(Probe))
      expect(html, locale).not.toContain('fw-fwords')
      expect(html, locale).not.toContain('aria-hidden')
    }
    expect(drawIn('ur', ['floor-basket'], createElement(Probe))).toContain('aria-hidden="true" lang="en" dir="ltr">Done</span>')
  })
})
