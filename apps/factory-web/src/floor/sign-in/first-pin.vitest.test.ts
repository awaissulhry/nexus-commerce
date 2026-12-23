import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesignScreen } from '../../lib/design/design-screen'
import { LOCALES } from '../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { FIRST_PIN_IDLE_MS, scanTurns, whenLeftAlone } from './first-pin'
import { designScreen } from './fixtures'

/** The pad where a badge chooses the first PIN: whose it is, only for the last badge scanned, and not for long. */

it('drops an answer that comes back for somebody who scanned before', () => {
  const turns = scanTurns()
  const ada = turns.begin()
  const ben = turns.begin()
  // On a slow line Ada's answer comes after Ben's scan: it opens nothing.
  expect(turns.isNow(ada)).toBe(false)
  expect(turns.isNow(ben)).toBe(true)
  turns.begin() // Ben goes back
  expect(turns.isNow(ben)).toBe(false)
})

describe('left alone', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('goes back after 30 seconds without a touch, once; every touch begins the time again', () => {
    const screen = new EventTarget()
    const away = vi.fn()
    whenLeftAlone(screen, away)
    vi.advanceTimersByTime(FIRST_PIN_IDLE_MS - 1)
    screen.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(FIRST_PIN_IDLE_MS - 1)
    expect(away).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(away).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(FIRST_PIN_IDLE_MS * 2)
    expect(away).toHaveBeenCalledTimes(1)
  })

  it('stops watching when the pad is gone', () => {
    const away = vi.fn()
    whenLeftAlone(new EventTarget(), away)()
    vi.advanceTimersByTime(FIRST_PIN_IDLE_MS * 2)
    expect(away).not.toHaveBeenCalled()
  })
})

it('says whose PIN it is, and what to do when it is not yours', () => {
  const screen = designScreen as unknown as DesignScreen<unknown>
  const model = screen.cases.find((item) => item.id === 'first-pin')!.model
  for (const locale of LOCALES) {
    const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'floor', 'ds-words']) }, createElement(screen.view as never, { model } as never)))
    const t = createTranslator(locale, messagesFor(locale, ['floor']).floor!)
    expect(html, locale).toContain('Luca Demo')
    expect(html, locale).toContain(t('signIn.first.notYou'))
  }
})

it('a sign-in refused after the first PIN was stored is said on the pad of every day, never asked on in silence', () => {
  const source = readFileSync(fileURLToPath(new URL('./SignIn.tsx', import.meta.url)), 'utf8')
  const stored = source.slice(source.indexOf('await chooseFirstPin('))
  const toPad = stored.indexOf("setStep({ kind: 'pin'")
  expect(toPad).toBeGreaterThan(0)
  expect(toPad).toBeLessThan(stored.indexOf('return send({ badgeCode, pin })'))
})
