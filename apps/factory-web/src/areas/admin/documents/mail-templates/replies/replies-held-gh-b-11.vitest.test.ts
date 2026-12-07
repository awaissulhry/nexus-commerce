import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { repliesHeld } from './model'

/**
 * gh-b-11 (glitch hunt 2026-12-07, BASE B23): a person without the right to send e-mail who opened Admin › Documents › E-mails ›
 * Saved replies saw the list fail: its read (GET /templates/replies, email.send in factory-api platform/templates/manifest.ts) was
 * sent and the 403 shown as a load failure with Try again. Now nothing is read and the section says why. Made-up rights.
 */

const source = readFileSync(new URL('./SavedRepliesSection.tsx', import.meta.url), 'utf8')
const View = designScreen.view as ComponentType<{ model: unknown }>
const readOnly = designScreen.cases.find((item) => item.id === 'read-only')!.model
const draw = (model: unknown, locale: (typeof LOCALES)[number]) => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model }))).replace(/<!-- -->/g, '')
const LEFT_KEY = /\b(?:tpl|docs|problem|common|list|held)\.[a-zA-Z]+(?:\.[a-zA-Z_]+)*\b/

describe('gh-b-11 — Saved replies read nothing without the right to send e-mail', () => {
  it('held without email.send (the right GET /templates/replies asks), read with it', () => {
    expect(repliesHeld(['documents.view'])).toBe('tpl.replies.held.noRead')
    expect(repliesHeld([])).toBe('tpl.replies.held.noRead')
    expect(repliesHeld(['documents.view', 'email.send'])).toBeNull()
  })

  it('the section sends no read and follows no live change while held', () => {
    expect(source).toMatch(/const held = repliesHeld\(session\.permissions\)/)
    expect(source).toMatch(/const load = useCallback\(async \(\) => \{\s*if \(held\) return/)
    expect(source).toMatch(/onReconnect: \(\) => void load\(\),\s*\},\s*!held,\s*\)/)
    expect(source).toMatch(/read, mayWrite, held, filter/)
  })

  for (const locale of LOCALES) {
    it(`the section says why, with no failure and no Try again (${locale})`, () => {
      const words = CATALOGUE[locale]['admin-templates']!
      const title = words['tpl.replies.held.noReadTitle']!
      const body = words['tpl.replies.held.noRead']!
      expect(title.length).toBeGreaterThan(10)
      expect(body.length).toBeGreaterThan(20)
      const html = draw({ ...(readOnly as object), held: 'tpl.replies.held.noRead', read: { status: 'loading' }, asOf: null }, locale)
      expect(html).toContain(title)
      expect(html).toContain(body)
      expect(html).not.toContain(CATALOGUE[locale].admin!['list.failedTitle']!)
      expect(html.match(LEFT_KEY)?.[0] ?? null).toBeNull()
    })
  }
})
