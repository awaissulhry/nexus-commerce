import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../i18n/provider'
import { OfficeSessionProvider } from './context'
import { usePrintedWhen } from './printed-when'
import type { OfficeSession } from './session'

/** The server draws the printed line for many companies at once: each reads its own clock, from its own session. */

const Line = () => createElement('p', null, usePrintedWhen()('2026-12-23T08:15:00.000Z'))
const drawn = (timeZone?: string): string => {
  const session = { company: timeZone === undefined ? null : { id: 'c', code: 'A', name: 'Demo', timeZone } } as unknown as OfficeSession
  return renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, createElement(OfficeSessionProvider, { session }, createElement(Line))))
}

describe('when a page was printed, drawn on the server', () => {
  it('is on the clock of the company whose page it is', () => {
    expect(typeof window).toBe('undefined')
    expect(drawn('Asia/Karachi')).toBe('<p>23/12/2026, 13:15</p>')
    expect(drawn('Europe/Rome')).toBe('<p>23/12/2026, 09:15</p>')
  })
  it('without a company, or with a clock nobody knows, the usual one', () => {
    expect([drawn(), drawn('Asia/Nowhere')]).toEqual(['<p>23/12/2026, 09:15</p>', '<p>23/12/2026, 09:15</p>'])
  })
})
