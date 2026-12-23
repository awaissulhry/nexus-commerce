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
const NOW = Date.parse('2026-12-23T10:00:00Z')
const SETUP = { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/Factory:alex?secret=JBSWY3DPEHPK3PXP' }
const OWNER = setupOwnerOf({ user: { id: 'u-1' }, session: { createdAt: '2026-12-23T09:00:00Z' } })

describe('the set-up that waits for its code, over a reload', () => {
  it('ten minutes, for the session that began it; anything else is thrown away', () => {
    const memory = memoryOf()
    keepSetup(memory, OWNER, SETUP, NOW)
    expect(keptSetup(memory, OWNER, NOW + 9 * 60_000)).toEqual(SETUP)
    expect(keptSetup(memory, OWNER, NOW + 11 * 60_000)).toBeNull()
    expect(memory.text).toBeNull()
    // The same person signed in again, or another person: nothing.
    for (const other of [setupOwnerOf({ user: { id: 'u-1' }, session: { createdAt: '2026-12-23T09:30:00Z' } }), setupOwnerOf({ user: { id: 'u-2' }, session: { createdAt: '2026-12-23T09:00:00Z' } })]) {
      keepSetup(memory, OWNER, SETUP, NOW)
      expect(keptSetup(memory, other, NOW + 1)).toBeNull()
      expect(memory.text).toBeNull()
    }
    keepSetup(memory, OWNER, { ...SETUP, replace: true }, NOW)
    expect(keptSetup(memory, OWNER, NOW)).toEqual({ ...SETUP, replace: true })
    for (const broken of ['{', '{}', JSON.stringify({ owner: OWNER, at: NOW, secret: 'x', otpauthUri: 'https://example.com' })]) {
      memory.set(broken)
      expect(keptSetup(memory, OWNER, NOW), broken).toBeNull()
    }
  })

  it('the card has the link into the phone\'s app beside the key; the picture to scan is for another screen', () => {
    const setup = designScreen.cases.find((entry) => entry.id === 'setup')!.model
    for (const locale of ['en', 'it'] as const) {
      const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['me', 'ds-words']) }, createElement(MyProfileView, { model: setup })))
      expect(html, locale).toMatch(/<a class="nds-btn primary" href="otpauth:\/\/totp\/[^"]+">(Open in my app|Apri nella mia app)<\/a>/)
    }
    const css = readFileSync(new URL('./me.css', import.meta.url), 'utf8')
    expect(css).toMatch(/@media \(hover: none\) and \(pointer: coarse\) \{[\s\S]*\.fw-me-qr-key \.nds-qr-plate \{\s*display: none;/)
  })
})
