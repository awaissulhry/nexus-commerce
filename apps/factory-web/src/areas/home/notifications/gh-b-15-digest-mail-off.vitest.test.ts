import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { digestSchema, digestSwitchHeld } from './model'

/**
 * gh-b-15 (B10, glitch hunt 2026-12-07): mail is off on this server (no sender ready) — Preferences › the daily digest says
 * so, its switch is held from turning the digest on (why on hover, focus and to a screen reader), and a digest that is on can
 * still be switched off. The API's `mailReady` is the digest run's own sender check (digestSender, collab.pg).
 */

// The DS Modal draws in a portal in the browser; on the server render of a test it is drawn in place.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) =>
    open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title as never), children as never, footer as never) : null
  return { ...actual, Modal }
})

const render = (id: string, locale: (typeof LOCALES)[number]) => {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  const model = designScreen.cases.find((entry) => entry.id === id)!.model
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
}
const switchOf = (html: string) => html.match(/<button[^>]*role="switch"[^>]*>/)?.[0] ?? ''
const mailOffWords = (locale: (typeof LOCALES)[number]) => createTranslator(locale, CATALOGUE[locale]['home-notifications']!)('digest.mailOff')

describe('the daily digest when mail is off on this server (gh-b-15)', () => {
  it('the rule: held from turning on while mail is off; a digest that is on may be switched off; ready or not said: never held', () => {
    expect(digestSwitchHeld({ mailReady: false }, false)).toBe('digest.mailOff')
    expect(digestSwitchHeld({ mailReady: false }, true)).toBeNull()
    expect(digestSwitchHeld({ mailReady: true }, false)).toBeNull()
    expect(digestSwitchHeld({}, false)).toBeNull()
    expect(digestSwitchHeld(null, false)).toBeNull()
  })

  it('the read carries mailReady; an answer without it still parses (additive)', () => {
    const answer = { on: false, sendTime: '08:00', weekdays: [1], categories: ['MENTION'], locale: null, lastSentAt: null, version: 0 }
    expect(digestSchema.parse({ digest: { ...answer, mailReady: false } }).digest.mailReady).toBe(false)
    expect(digestSchema.parse({ digest: answer }).digest.mailReady).toBeUndefined()
  })

  for (const locale of LOCALES) {
    it(`mail off, digest off: the words, and the switch held with them (${locale})`, () => {
      const words = mailOffWords(locale)
      expect(words).not.toBe('digest.mailOff')
      const html = render('preferences-mail-off', locale)
      expect(html).toContain(words)
      const toggle = switchOf(html)
      expect(toggle).toContain('aria-checked="false"')
      expect(toggle).toContain('aria-disabled="true"')
      expect(toggle).toContain(`aria-description="${words}"`)
      // Held, never `disabled`: it keeps its focus, so the reason is heard.
      expect(toggle).not.toMatch(/\sdisabled=/)
    })

    it(`mail off, digest still on: the same words; the switch is not held, so it can be switched off (${locale})`, () => {
      const html = render('preferences-mail-off-on', locale)
      expect(html).toContain(mailOffWords(locale))
      const toggle = switchOf(html)
      expect(toggle).toContain('aria-checked="true"')
      expect(toggle).not.toContain('aria-disabled')
    })
  }

  it('mail ready (or not said): no mail-off words, the switch free', () => {
    const html = render('preferences', 'en')
    expect(switchOf(html)).toContain('role="switch"')
    expect(html).not.toContain(mailOffWords('en'))
    expect(switchOf(html)).not.toContain('aria-disabled')
  })
})
