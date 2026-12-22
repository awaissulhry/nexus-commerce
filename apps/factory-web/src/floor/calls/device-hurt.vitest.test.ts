import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { DeviceHurt, DeviceHurtState } from './use-device-hurt'
import { DeviceHurtCard } from './view/DeviceHurtCard'

/** The red button where nobody is signed in, and what it says after the press: never more than is true, and no name of anybody. */
const draw = (hurt: Partial<DeviceHurt>, locale: 'en' | 'it' | 'ur' = 'en') =>
  renderToString(
    createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-calls', 'floor-help', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale, children: createElement(DeviceHurtCard, { number: '1122', hurt: { state: null, unsent: null, failed: false, press: () => undefined, ...hurt } }) })),
  ).replace(/<!-- -->/g, '')
const state = (extra: Partial<DeviceHurtState>): DeviceHurtState => ({ emergency: '1122', call: null, closed: null, ...extra })
const call = (extra: object = {}): NonNullable<DeviceHurtState['call']> => ({ id: 'c', status: 'SENT', minutes: 0, heard: true, comers: [], ...extra })

describe('a person is hurt and nobody is signed in', () => {
  it('the red button and the number are there with nothing read and no network', () => {
    const html = draw({})
    expect(html).toMatch(/<button[^>]*danger[^>]*>[^]*A person is hurt: call for help/)
    expect(html).toContain('Call 1122 too.')
    expect(html).not.toMatch(/Help is called/)
  })

  it('pressed and not at the office yet, or not kept at all: NOT SENT YET, never that help is called', () => {
    for (const hurt of [{ unsent: 'saved' as const }, { unsent: 'sending' as const }, { failed: true }]) {
      const html = draw(hurt)
      expect(html).toContain('NOT SENT YET')
      expect(html).toContain('Call 1122. Call out loud.')
      expect(html).not.toMatch(/Help is called/)
    }
    // One that could not even be kept does not go by itself.
    expect(draw({ failed: true })).toContain('It did not go. Press again.')
    expect(draw({ failed: true })).not.toContain('goes by itself')
  })

  it('out: who comes is counted and not named; nobody has it: it says so; pressed again it calls again', () => {
    expect(draw({ state: state({ call: call() }) })).toMatch(/Help is called\.[^]*Sent to people who can help[^]*Call again: everybody hears it/)
    expect(draw({ state: state({ call: call({ heard: false }) }) })).toContain('Nobody has this on the phone now.')
    const html = draw({ state: state({ call: call({ comers: [{ minutes: 3, here: false }, { minutes: 5, here: true }] }) }) })
    expect(html).toContain('Somebody is coming, since 3 min. Not there yet.')
    expect(html).toContain('Somebody is there.')
  })

  it('closed by somebody: who, as a role, and the red button again; in the three languages', () => {
    expect(draw({ state: state({ closed: { id: 'c', by: 'LEADER' } }) })).toMatch(/A team leader closed this call\.[^]*A person is hurt: call for help/)
    expect(draw({ state: state({ call: call() }) }, 'it')).toContain('L’aiuto è stato chiamato.')
    expect(draw({ state: state({ call: call() }) }, 'ur')).toContain('مدد بلا لی گئی ہے۔')
  })

  it('stands on every page of the floor while nobody is signed in', () => {
    const app = readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toContain('const alone = device !== null && me === null')
    expect(app).toContain('deviceHurt: alone ?')
    expect(readFileSync(new URL('../frame/view/FloorFrameView.tsx', import.meta.url), 'utf8')).toContain('<DeviceHurtCard')
  })
})
