import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPageTimeZone } from '../i18n/clock'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { ClockNote, meetsAbroad } from './ClockNote'

const drawn = (locale: 'en' | 'it', from: string | null, to: string | null): string =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(ClockNote, { from, to }))).replaceAll('<!-- -->', '')

beforeEach(() => vi.stubGlobal('window', {}))
afterEach(() => {
  setPageTimeZone(null)
  vi.unstubAllGlobals()
})

describe('whose clock it is, where goods cross a border', () => {
  it('says it once, in the reader’s language, with the clock of the page', () => {
    setPageTimeZone('Asia/Karachi')
    expect(drawn('en', 'PK', 'IT')).toContain('Times here are Karachi time (GMT+5).')
    expect(drawn('it', 'PK', 'IT')).toContain('Gli orari qui sono di Karachi (GMT+5).')
  })

  it('says nothing inside one country, or while one end is not known', () => {
    for (const [from, to] of [['IT', 'IT'], ['it', 'IT'], ['PK', null], [null, 'IT']] as const) {
      expect(meetsAbroad(from, to)).toBe(false)
      expect(drawn('en', from, to)).toBe('')
    }
  })
})
