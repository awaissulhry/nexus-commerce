import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { callsForMeSchema } from '../calls/api'
import { CallsStrip } from '../calls/view/CallsStrip'
import { NotSentYet } from '../calls/view/NotSentYet'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { keepSiteNumber, keptSiteNumber, siteNumberOf } from './site-number'

const memory = () => {
  const held = new Map<string, string>()
  return { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value) }
}
const at = (id: string, emergencyNumber?: string) => ({ device: { id }, site: { emergencyNumber } })
const draw = (element: React.ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', FLOOR_NAMESPACES) }, createElement(FloorWordsProvider, { locale: 'en', children: element }))).replace(/<!-- -->/g, '')

describe('the emergency number this device shows', () => {
  it('comes with the person\'s answer, else the device\'s own (nobody signed in), and no page has to be opened first', () => {
    expect(siteNumberOf(at('d', '1122'), at('d', '115'), memory())).toBe('1122')
    expect(siteNumberOf(null, at('d', '1122'), memory())).toBe('1122')
  })

  it('is kept on the device for a start with no network; never the one of a site the browser stood at before', () => {
    const storage = memory()
    keepSiteNumber('d', '1122', storage)
    expect(siteNumberOf(null, null, storage)).toBe('1122')
    expect(siteNumberOf(null, at('d'), storage)).toBe('1122')
    expect(keptSiteNumber('another device', storage)).toBeNull()
  })

  it('none is known: null, never the number of another country; storage that throws changes nothing', () => {
    const broken = { getItem: () => { throw new Error('shut') }, setItem: () => { throw new Error('full') } }
    expect(siteNumberOf(null, null, memory())).toBeNull()
    expect(siteNumberOf(null, at('d'), broken)).toBeNull()
    expect(() => keepSiteNumber('d', '1122', broken)).not.toThrow()
  })
})

describe('a phone that never opened Help hears a call for a person hurt', () => {
  // What the office answers a leader's phone at a site in Pakistan.
  const calls = callsForMeSchema.parse({ calls: [{ id: 'c', status: 'SENT', type: { code: 'SAFETY', kind: 'OTHER', labelIt: 'Sicurezza', labelEn: 'Safety', labelI18n: {} }, group: null, hurt: true, place: { told: 'NEAR', name: 'Stitching' }, basket: null, note: null, by: 'Seed Caller', sentAt: new Date().toISOString(), escalated: false, mine: false, emergency: '1122' }] }).calls
  const strip = (number: string | null) => draw(createElement(CallsStrip, { calls, sent: {}, cards: {}, onPress: () => undefined, onDrawn: () => undefined, onBasket: () => undefined, number, unsent: null }))

  it('shows the number of the site of the call, whatever the phone knows itself', () => {
    for (const known of [null, '112']) {
      expect(strip(known)).toContain('href="tel:1122"')
      expect(strip(known)).not.toContain('112 ')
    }
  })

  it('a call that brings no number, on a phone that knows none: words, no number', () => {
    const html = draw(createElement(CallsStrip, { calls: calls.map((call) => ({ ...call, emergency: null })), sent: {}, cards: {}, onPress: () => undefined, onDrawn: () => undefined, onBasket: () => undefined, number: null, unsent: null }))
    expect(html).toContain('Call the ambulance too.')
    expect(html).not.toMatch(/tel:|112/)
    expect(draw(createElement(NotSentYet, { number: null, ticks: 'saved' }))).toContain('Call the ambulance. Call out loud.')
  })
})
