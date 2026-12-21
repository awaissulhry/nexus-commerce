import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { FLOOR_LOCALE_NAMES, type FloorLocale } from '../../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { phoneNavOf } from './phone-nav'
import { PhoneHead } from './view/PhoneBars'

/**
 * Fix round 21 Dec (FR-4, R3 #15): on the phone head, with two languages, the language button SHOWS the other language (what one tap
 * switches to: "Italiano" in an English session), but its accessible name said the current one ("Language: English"). Sighted people
 * and screen readers heard two different things (label in name). The one-tap switch stays; the name now says what the tap does —
 * "Switch to Italiano", with the visible word inside it. With more than two languages: the current one, "Language: English", and the
 * language window, as before.
 */
const nav = phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null })
const head = (locale: FloorLocale, locales: readonly FloorLocale[]): string =>
  renderToStaticMarkup(
    createElement(FloorWordsProvider, {
      locale,
      children: createElement(I18nProvider, {
        locale: locale === 'ur' ? 'en' : locale,
        messages: messagesFor(locale, ['floor', 'floor-basket']),
        children: createElement(PhoneHead, { nav, department: null, person: 'Omar Example', team: null, locale, locales, onBack: () => undefined, onDepartment: () => undefined, onLanguage: () => undefined }),
      }),
    }),
  )
/** The language button: the one whose class is fw-fhead-btn and that holds the Languages icon. */
const languageButton = (html: string): string => {
  const at = html.indexOf('lucide-languages')
  expect(at).toBeGreaterThan(-1)
  const start = html.lastIndexOf('<button', at)
  return html.slice(start, html.indexOf('</button>', at))
}
const nameOf = (button: string): string => /aria-label="([^"]*)"/.exec(button)?.[1] ?? ''
const visibleOf = (button: string): string => button.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim()

describe('FR-4 R3 #15 — the phone head\'s language button is named by what it does', () => {
  it('EN with [it, en]: visible "Italiano", accessible name "Switch to Italiano"; one tap, no window', () => {
    const button = languageButton(head('en', ['it', 'en']))
    expect(visibleOf(button)).toBe('Italiano')
    expect(nameOf(button)).toBe('Switch to Italiano')
    expect(nameOf(button)).toContain(visibleOf(button))
    expect(button).not.toContain('aria-haspopup')
  })

  it('IT with [it, en]: visible "English", name "Passa a English"', () => {
    const button = languageButton(head('it', ['it', 'en']))
    expect(visibleOf(button)).toBe(FLOOR_LOCALE_NAMES.en)
    expect(nameOf(button)).toBe(`Passa a ${FLOOR_LOCALE_NAMES.en}`)
  })

  it('more than two languages: the current one, "Language: English", and the window', () => {
    const button = languageButton(head('en', ['it', 'en', 'ur']))
    expect(visibleOf(button)).toBe('English')
    expect(nameOf(button)).toBe('Language: English')
    expect(button).toContain('aria-haspopup="dialog"')
  })

  it('the words in en, it and ur, with the {name} placeholder', () => {
    expect(CATALOGUE.en.floor!['nav.switchTo']).toBe('Switch to {name}')
    expect(CATALOGUE.it.floor!['nav.switchTo']).toBe('Passa a {name}')
    expect(URDU.floor!['nav.switchTo']).toContain('{name}')
    expect(URDU.floor!['nav.switchTo']).toMatch(/[\u0600-\u06FF]/)
  })
})
