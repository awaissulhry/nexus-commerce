import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../lib/i18n/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { designScreen } from './fixtures'
import { keepSetup, keptSetup, setupOwnerOf, type SetupMemory } from './setup-kept'
import { MyProfileView } from './view/MyProfileView'

const memoryOf = (): SetupMemory & { text: string | null } => ({
  text: null,
  get() {
    return this.text
  },
  set(value) {
    this.text = value
  },
  remove() {
    this.text = null
  },
})
const OFF = { enabled: false, setupWaits: true }
const ON = { enabled: true, setupWaits: true }
const NOW = Date.parse('2026-12-23T10:00:00Z')
const OWNER = setupOwnerOf({ user: { id: 'u-1' }, session: { createdAt: '2026-12-23T09:00:00Z' } })

describe('the set-up that waits for its code, over a reload', () => {
  it('ten minutes, for the session that began it, and never the key; anything else is thrown away', () => {
    const memory = memoryOf()
    keepSetup(memory, OWNER, { replace: false }, NOW)
    expect(Object.keys(JSON.parse(memory.text!)).sort()).toEqual(['at', 'owner', 'replace'])
    expect(keptSetup(memory, OWNER, OFF, NOW + 9 * 60_000)).toEqual({ replace: false })
    expect(keptSetup(memory, OWNER, OFF, NOW + 11 * 60_000)).toBeNull()
    expect(memory.text).toBeNull()
    // The same person signed in again, or another person: nothing.
    for (const other of [setupOwnerOf({ user: { id: 'u-1' }, session: { createdAt: '2026-12-23T09:30:00Z' } }), setupOwnerOf({ user: { id: 'u-2' }, session: { createdAt: '2026-12-23T09:00:00Z' } })]) {
      keepSetup(memory, OWNER, { replace: false }, NOW)
      expect(keptSetup(memory, other, OFF, NOW + 1)).toBeNull()
      expect(memory.text).toBeNull()
    }
    // The app is on: a first set-up waits no more (its answer got lost); only a new phone's app does.
    keepSetup(memory, OWNER, { replace: false }, NOW)
    expect([keptSetup(memory, OWNER, ON, NOW), memory.text]).toEqual([null, null])
    keepSetup(memory, OWNER, { replace: true }, NOW)
    expect(keptSetup(memory, OWNER, ON, NOW)).toEqual({ replace: true })
    // The new app was accepted and the answer got lost: nothing waits any more.
    expect([keptSetup(memory, OWNER, { enabled: true, setupWaits: false }, NOW), memory.text]).toEqual([null, null])
    for (const broken of ['{', '{}', JSON.stringify({ owner: OWNER, at: NOW })]) {
      memory.set(broken)
      expect(keptSetup(memory, OWNER, OFF, NOW), broken).toBeNull()
    }
  })

  it('the card has the link into the phone\'s app beside the key; the picture to scan is for another screen', () => {
    const setup = designScreen.cases.find((entry) => entry.id === 'setup')!.model
    for (const locale of ['en', 'it'] as const) {
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['me', 'ds-words']) }, createElement(MyProfileView, { model: setup })))
      expect(html, locale).toMatch(/<a class="nds-btn primary" href="otpauth:\/\/totp\/[^"]+">(Open in my app|Apri nella mia app)<\/a>/)
    }
    const css = readFileSync(new URL('./me.css', import.meta.url), 'utf8')
    // Only on a phone: on a tablet the app may be on the person's phone, which scans it.
    expect(css).toMatch(/@media \(hover: none\) and \(pointer: coarse\) and \(max-width: 719px\) \{[\s\S]*\.fw-omine-qr-key \.nds-qr-plate \{\s*display: none;/)
  })
})
