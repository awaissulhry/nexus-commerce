import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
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
