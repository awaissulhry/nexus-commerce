import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { PhoneBar } from '../frame/view/PhoneBars'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import type { CallForMe } from './api'
import { agoOf, buttonsOf, comerSaid, minutesSince, placeKey, soundFor, toneOf, waitingOf, type Cards, type SentAnswers } from './model'
import { CallsStrip } from './view/CallsStrip'

const NOW = Date.now()
const call = (id: string, extra: Partial<CallForMe> = {}): CallForMe => ({
  id,
  status: 'SENT',
  type: { code: 'TEAM_LEADER', kind: 'SUPERVISOR', labelIt: 'Capo squadra', labelEn: 'Team leader', labelI18n: {} },
  group: null,
  hurt: false,
  place: { told: 'NEAR', name: 'Stitching', maybe: null },
  basket: null,
  note: null,
  by: 'Seed Caller',
  device: null,
  sentAt: new Date(NOW - 3 * 60_000).toISOString(),
  escalated: false,
  mine: false,
  here: false,
  comers: [],
  rung: 0, pressedAt: null,
  again: false,
  before: null,
  closed: null,
  emergency: null,
  ...extra,
})
const hurt = (id: string, extra: Partial<CallForMe> = {}) => call(id, { type: { code: 'SAFETY', kind: 'OTHER', labelIt: 'Sicurezza', labelEn: 'Safety', labelI18n: {} }, hurt: true, ...extra })
const ask = (id: string, code: string, extra: Partial<CallForMe> = {}) => call(id, { group: 'ASK', type: { code, kind: 'OTHER', labelIt: code, labelEn: code, labelI18n: {} }, ...extra })
const answered = (step: 'ON_THE_WAY' | 'SOLVED', ticks: SentAnswers[string]['ticks'] = 'saved'): SentAnswers[string] => ({ step, ticks, clientEventId: 'e' })
const draw = (calls: readonly CallForMe[], sent: SentAnswers = {}, locale: 'en' | 'it' | 'ur' = 'en', cards: Cards = {}, unsent: 'saved' | null = null) =>
  renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-calls', 'floor-help', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale, children: createElement(CallsStrip, { calls, sent, cards, onPress: () => undefined, onDrawn: () => undefined, onBasket: () => undefined, number: '1122', unsent }) }))).replace(/<!-- -->/g, '')

describe('somebody calls me', () => {
  it('says who, what, where and how long, with one button; pressed: "Solved", and the tab counts it no more', () => {
    const html = draw([call('a')])
    for (const words of ['Seed Caller needs you', 'Team leader', 'Near Stitching', '3 min ago', 'I am coming']) expect(html, words).toContain(words)
    expect(html).not.toContain('Solved')
    expect(waitingOf([call('a')], {})).toBe(1)
    const pressed = { a: answered('ON_THE_WAY') }
    expect(draw([call('a')], pressed)).toContain('Solved')
    expect(waitingOf([call('a')], pressed)).toBe(0)
    expect(waitingOf([call('a', { mine: true })], {})).toBe(0)
  })

  it('"I am coming" is said to the caller only when the office has it; kept on the phone, the card says so', () => {
    const coming = 'They read: you are coming.'
    expect(draw([hurt('h', { mine: true })])).toContain(coming)
    expect(draw([hurt('h')], { h: answered('ON_THE_WAY', 'recorded') })).toContain(coming)
    for (const ticks of ['saved', 'sending'] as const) {
      const html = draw([hurt('h')], { h: answered('ON_THE_WAY', ticks) })
      expect(html, ticks).not.toContain(coming)
      expect(html, ticks).toContain('They do not know yet that you are coming.')
    }
  })

  it('two calls for a person hurt: each card says the other one, also when that one stands small beside it; never of another kind, nor of one that is over', () => {
    const two = [hurt('a', { place: { told: 'NEAR', name: 'Packing', maybe: null } }), hurt('b', { place: { told: 'NEAR', name: 'Cutting', maybe: null } })]
    const both = draw(two).replace(/<!-- -->/g, '')
    for (const words of ['Another call: Cutting, 3 min ago. Perhaps the same person.', 'Another call: Packing, 3 min ago. Perhaps the same person.']) expect(both, words).toContain(words)
    const whole = (among: readonly CallForMe[]) =>
      renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-calls', 'floor-help', 'floor-tasks']) }, createElement(FloorWordsProvider, { locale: 'en', children: createElement(CallsStrip, { calls: [two[0]!], among, sent: {}, cards: {}, onPress: () => undefined, onDrawn: () => undefined, onBasket: null, number: '112' }) }))).replace(/<!-- -->/g, '')
    expect(whole(two)).toContain('Another call: Cutting, 3 min ago.')
    expect(whole([two[0]!, hurt('c', { place: { told: 'UNKNOWN', name: null, maybe: null } })])).toMatch(/Another call: [^,<]{3,}, 3 min ago\./)
    for (const other of [call('d'), hurt('e', { closed: { by: 'OFFICE' } as unknown as CallForMe['closed'] })]) expect(whole([two[0]!, other])).not.toContain('Another call')
  })

  it('the question before the call of a hurt person is closed', () => {
    const html = draw([hurt('h', { mine: true, here: true })], {}, 'en', { h: { stage: 'asking', saving: false, at: 0 } })
    for (const words of ['Is the person helped?', 'No, not yet', 'Yes, helped']) expect(html).toContain(words)
    expect(html.indexOf('No, not yet')).toBeLessThan(html.indexOf('Yes, helped'))
    expect(html).not.toContain('Solved')
  })

  it('the question before "I am here" is said to anybody', () => {
    const html = draw([hurt('h', { mine: true })], {}, 'en', { h: { stage: 'arriving', saving: false, at: 0 } })
    for (const words of ['Are you with the hurt person now?', 'No, not yet', 'Yes, I am with them']) expect(html).toContain(words)
    expect(html.indexOf('No, not yet')).toBeLessThan(html.indexOf('Yes, I am with them'))
    for (const words of ['I am here<', 'I cannot come', 'Solved']) expect(html).not.toContain(words)
  })

  it('a call that names nobody says the device it came from, so that they can be found', () => {
    const html = draw([hurt('h', { by: null, device: 'Seed tablet 3', place: { told: 'UNKNOWN', name: null, maybe: null } })])
    for (const words of ['A person is hurt', 'Place not said yet', 'From the device “Seed tablet 3”']) expect(html).toContain(words)
    expect(draw([hurt('h')])).not.toContain('From the device')
  })

  it('called again from a phone whose department was picked before: the station, and under it where they may be too', () => {
    const html = draw([hurt('h', { place: { told: 'STATION', name: 'SEW-01 · Sewing 1', maybe: 'Who called is near Packing now' } })])
    expect(html).toMatch(/At SEW-01 · Sewing 1<[^]*Who called is near Packing now/)
  })

  it('they called again after I said that I am there: it asks me to say it anew, and sounds for me too', () => {
    const html = draw([hurt('h', { mine: true, here: false, again: true, rung: 1 })])
    expect(html).toContain('They called again.')
    expect(html).toContain('I am here')
    expect(html).not.toContain('They read: you are here.')
    expect(soundFor([hurt('h', { mine: true, here: true })], [hurt('h', { mine: true, again: true, rung: 1 })])).toBe('error')
  })

  it('the person went to another place: who was coming reads the new one and the one of before, and it sounds', () => {
    const moved = hurt('new', { place: { told: 'NEAR', name: 'Warehouse', maybe: null }, before: 'SEW-01 · Sewing 1' })
    const html = draw([moved])
    for (const words of ['Near Warehouse', 'They are in another place now, not at SEW-01 · Sewing 1 any more.', 'I am coming']) expect(html).toContain(words)
    expect(soundFor([hurt('old', { mine: true })], [moved])).toBe('error')
  })

  it('a ring is live on every page that shows calls, not only on the next beat', () => {
    for (const file of ['./use-calls.ts', '../tasks/help/Help.tsx', '../tasks/lineview/LineView.tsx', '../basket/home/live.ts']) expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).toContain("'help_call.rung'")
  })

  it('the caller\'s own "It\'s solved" and the line view ask the same before they close it', () => {
    for (const file of ['../tasks/help/Help.tsx', '../tasks/lineview/LineView.tsx']) expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).toMatch(/case 'solved':[^]{0,220}SAFETY_CODE\) return set/)
    for (const file of ['../tasks/help/view/HelpView.tsx', '../tasks/lineview/view/LineViewScreen.tsx']) expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).toContain('<HelpedWindow open={')
  })

  it('my own call for a person hurt that nobody has yet is said on every page, first, with the number of the site', () => {
    const html = draw([call('a')], {}, 'en', {}, 'saved')
    for (const words of ['NOT SENT YET', 'Call 1122. Call out loud.', 'Nobody knows of it.']) expect(html).toContain(words)
    expect(html.indexOf('NOT SENT YET')).toBeLessThan(html.indexOf('needs you'))
    expect(draw([], {}, 'it', {}, 'saved')).toContain('NON ANCORA INVIATO')
    expect(draw([], {}, 'ur', {}, 'saved')).toContain('ابھی نہیں گیا')
    expect(draw([], {}, 'en', {}, null)).toBe('')
    // Who comes to a hurt person reads the number too; who comes to a machine does not.
    expect(draw([hurt('h')])).toContain('Badly hurt? Call 1122 too.')
    expect(draw([call('a')])).not.toContain('1122')
    const app = readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/isHurt\(item\) && item\.state === 'waiting' && \(item\.workerId === me\.worker\.id \|\| item\.workerId === NOBODY\)/)
  })

  it('how long: minutes, then hours, then days, never fifty thousand minutes', () => {
    expect([agoOf(3), agoOf(59), agoOf(60), agoOf(119), agoOf(1439), agoOf(50496)]).toEqual([
      { key: 'since', count: 3 }, { key: 'since', count: 59 }, { key: 'sinceHours', count: 1 }, { key: 'sinceHours', count: 1 }, { key: 'sinceHours', count: 23 }, { key: 'sinceDays', count: 35 },
    ])
    expect(draw([call('a', { sentAt: new Date(NOW - 50_496 * 60_000).toISOString() })])).toContain('35 days ago')
  })
  it('who is coming: the same words, in every language of the floor', () => {
    for (const locale of ['en', 'it', 'ur'] as const) {
      const words = messagesFor(locale, ['floor-calls'])['floor-calls']!
      for (const key of ['comingHours_one', 'comingHours_other', 'comingDays_one', 'comingDays_other']) expect(words[`comer.${key}`], `${locale} ${key}`).toMatch(/\{name\}.*\{count\}/)
    }
    const t = (key: string, values?: Record<string, unknown>) => `${key} ${JSON.stringify(values)}`
    expect([5, 60, 1608].map((minutes) => comerSaid(t as never, 'Tilde', { here: null, minutes }))).toEqual(['comer.coming {"name":"Tilde","count":5}', 'comer.comingHours {"name":"Tilde","count":1}', 'comer.comingDays {"name":"Tilde","count":1}'])
    expect(comerSaid(t as never, 'Tilde', { here: '2030-01-01T00:00:00Z', minutes: 1608 })).toBe('comer.here {"name":"Tilde"}')
  })

  it('every person of the floor asks for their calls: a first aider hears a person hurt whatever their role answers', () => {
    const hook = readFileSync(new URL('./use-calls.ts', import.meta.url), 'utf8')
    expect(hook).toContain("input.permissions.includes('floor.work')")
    expect(hook).not.toContain('answersCalls')
  })

  it('a word of a button is never cut inside', () => {
    const css = readFileSync(new URL('../floor.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.nds-floor-btn-label \{\s*min-width: min-content;\s*overflow-wrap: break-word;\s*hyphens: manual;/)
  })

  it('a person hurt is red and always on the screen, also the third one; other calls wait behind one press', () => {
    expect(toneOf(hurt('h'))).toBe('danger')
    const html = draw([hurt('h1'), hurt('h2', { by: null }), hurt('h3'), call('a'), call('b')])
    expect(html.match(/data-hurt="true"/g)).toHaveLength(3)
    expect(html).toContain('A person is hurt: Seed Caller calls')
    expect(html).toContain('aria-live="assertive"')
    expect(html).toContain('2 more calls')
    expect(html).not.toContain('needs you')
    expect(draw([call('a')])).toContain('aria-live="polite"')
  })

  it('the words of a call that names nobody, about a basket, with no place said', () => {
    const html = draw([call('a', { by: null, place: { told: 'BASKET', name: null, maybe: null }, basket: { id: 'b', code: 'WO-1-01', name: 'B-0001J2' } })])
    expect(html).toContain('Somebody needs you')
    expect(html).toContain('With basket B-0001J2')
    expect(placeKey(call('a', { place: { told: 'BASKET', name: null, maybe: null }, basket: null }))).toBe('place.UNKNOWN')
    expect(draw([call('a', { place: { told: 'UNKNOWN', name: null, maybe: null } })])).toContain('Place not said yet')
  })

  it('a question of a basket: I take it or Answered; the ask for a locked basket is only answered', () => {
    expect(buttonsOf(ask('q', 'ASK_OTHER'), undefined, null).map((button) => button.word)).toEqual(['takeIt', 'answered'])
    expect(buttonsOf(ask('q', 'ASK_OTHER', { mine: true }), undefined, null).map((button) => button.word)).toEqual(['answered'])
    expect(buttonsOf(ask('q', 'ASK_ACCESS'), undefined, null).map((button) => button.word)).toEqual(['answered'])
  })

  it('solved here it goes at once; the office did not take it: it is back and says so', () => {
    expect(draw([call('a')], { a: answered('SOLVED') })).toBe('')
    const back = draw([call('a')], { a: answered('SOLVED', 'refused') })
    expect(back).toContain('It did not go. Press again.')
    expect(back).toContain('I am coming')
  })

  it('a person hurt stays on the card with who comes, since when, and that they are not there yet', () => {
    const html = draw([hurt('h', { comers: [{ name: 'Seed Line', office: false, minutes: 3, here: false }, { name: null, office: true, minutes: 1, here: false }, { name: 'Seed Green', office: false, minutes: 5, here: true }] })])
    for (const words of ['Seed Line is coming, since 3 min. Not there yet.', 'The office is coming, since 1 min. Not there yet.', 'Seed Green is there.', 'I am coming']) expect(html).toContain(words)
    expect(draw([hurt('h', { mine: true, here: true })])).toContain('They read: you are here.')
    const closed = draw([hurt('h', { mine: true, status: 'CANCELLED', closed: 'HERE' })])
    expect(closed).toMatch(/Somebody closed this call here\.[^]*Go and look if you are near\./)
    expect(closed).not.toContain('I am here')
  })

  it('rung again it sounds again, for who comes too, until I am there', () => {
    expect(soundFor([hurt('h', { rung: 0 })], [hurt('h', { rung: 1 })])).toBe('error')
    expect(soundFor([hurt('h', { rung: 0, pressedAt: null, mine: true })], [hurt('h', { rung: 1, mine: true })])).toBe('error')
    expect(soundFor([hurt('h', { rung: 0, pressedAt: null, mine: true, here: true })], [hurt('h', { rung: 1, mine: true, here: true })])).toBeNull()
    expect(soundFor([hurt('h', { rung: 1 })], [hurt('h', { rung: 1 })])).toBeNull()
  })

  it('what is new sounds, a person hurt as an alarm, also at the first look; what is known is quiet', () => {
    expect(soundFor(null, [call('a')])).toBeNull()
    expect(soundFor(null, [hurt('h')])).toBe('error')
    expect(soundFor([call('a')], [call('a')])).toBeNull()
    expect(soundFor([call('a')], [call('a'), call('b')])).toBe('warning')
    expect(soundFor([call('a')], [hurt('h'), call('a')])).toBe('error')
    expect(minutesSince(new Date(NOW + 5_000).toISOString(), NOW)).toBe(0)
  })

  it('the number stands on Baskets in the bar, with its words', () => {
    const bar = (calls: number) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-calls']) }, createElement(PhoneBar, { nav: { tabs: ['home', 'me'], bar: ['home', 'me'], current: 'me', back: false }, onPage: () => undefined, calls }))).replace(/<!-- -->/g, '')
    expect(bar(2)).toContain('2 calls for you')
    expect(bar(2).indexOf('2 calls for you')).toBeLessThan(bar(2).indexOf('Me'))
    expect(bar(0)).not.toContain('fw-fnb')
  })

  it('its words are loaded on every floor page, in the three languages', () => {
    expect(FLOOR_NAMESPACES).toContain('floor-calls')
    const keysOf = (locale: 'en' | 'it' | 'ur') => Object.keys(messagesFor(locale, ['floor-calls'])['floor-calls'] ?? {}).sort()
    const keys = keysOf('en')
    expect(keys.length).toBeGreaterThan(20)
    for (const locale of ['it', 'ur'] as const) expect(keysOf(locale), locale).toEqual(keys)
    expect(draw([hurt('h')], {}, 'ur')).toContain('کوئی زخمی ہے')
  })
})
