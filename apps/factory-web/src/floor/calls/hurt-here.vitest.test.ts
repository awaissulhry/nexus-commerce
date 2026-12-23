import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { hurtStands } from './hurt-here'
import { HurtHere, type HurtHereModel } from './view/HurtHere'

/** Help is not on this device and there is no network: the number and the red button stand on the page the person is on. */
const draw = (model: Partial<HurtHereModel>, locale: 'en' | 'it' | 'ur' = 'en') =>
  renderToString(
    createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-calls', 'floor-help', 'floor-incident', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale, children: createElement(HurtHere, { model: { number: '112', waits: null, failed: false, ...model }, onPress: () => undefined }) })),
  ).replace(/<!-- -->/g, '')
const long = new Date(Date.now() - 60_000).toISOString()

describe('a person hurt never waits for a page', () => {
  it('the number, as a link that calls, and the red button', () => {
    const html = draw({})
    expect(html).toContain('href="tel:112"')
    expect(html).toMatch(/<button[^>]*danger[^>]*>[^]*A person is hurt: call for help/)
    expect(html).not.toMatch(/when the network|Help is called/)
  })

  it('pressed: NOT SENT YET, how many wait, and the button for another person; never that help is called', () => {
    const html = draw({ waits: { ticks: 'saved', count: 2, pressedAt: long } })
    expect(html).toMatch(/NOT SENT YET[^]*Call 112\. Call out loud\.[^]*2 calls wait here, one for each person\.[^]*Another person is hurt: call for them too/)
    expect(html).not.toMatch(/Help is called/)
    expect(draw({ waits: { ticks: 'sending', count: 1, pressedAt: long } })).not.toContain('Another person is hurt')
  })

  it('a device that could keep nothing says so, and the red button stays', () => {
    expect(draw({ failed: true })).toMatch(/It did not go\. Press again\.[^]*A person is hurt: call for help/)
  })

  it.each(['en', 'it', 'ur'] as const)('in %s no word is a key', (locale) => {
    for (const model of [{}, { failed: true }, { number: null }, { waits: { ticks: 'saved' as const, count: 2, pressedAt: long } }]) expect(draw(model, locale)).not.toMatch(/>[a-zA-Z]+\.[a-zA-Z.]+</)
  })
})

describe('until when it stands there', () => {
  const now = (over: Partial<Parameters<typeof hurtStands>[0]> = {}) => hurtStands({ asked: { failed: false, known: [] }, moveHeld: false, online: true, waits: false, own: [], ...over })
  const own = (...ids: string[]) => ids.map((id) => ({ id }))

  it('a tap on Help always shows the button and the words, also with an open call of my own, while the browser says there is a network and the office does not answer', () => {
    expect(now({ asked: { failed: false, known: ['before'] }, own: own('before') })).toBe(true)
    expect(now({ asked: { failed: false, known: ['before'] }, own: own('before'), online: false })).toBe(true)
  })

  it('it goes once my call is out: a new one, or after a press the one that was rung again', () => {
    expect(now({ asked: { failed: false, known: ['before'] }, own: own('new', 'before') })).toBe(false)
    expect(now({ asked: { failed: false, known: [] }, own: own('before') })).toBe(false)
    // Not while it still waits here, nor when the device could keep nothing.
    expect(now({ own: own('before'), waits: true })).toBe(true)
    expect(now({ asked: { failed: true, known: [] }, own: own('before') })).toBe(true)
  })

  it('any other page that did not open: only without an open call of my own; nothing asked, nothing there', () => {
    expect([now({ asked: null, moveHeld: true }), now({ asked: null, moveHeld: true, own: own('before') }), now({ asked: null })]).toEqual([true, false, false])
  })
})
