import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../lib/i18n/provider'
import { messagesFor } from '../../lib/i18n/messages'
import { FloorWordsProvider } from '../../lib/floor-words/provider'
import type { FloorLocale } from '../../lib/i18n/locales'
import type { CallForMe } from '../calls/api'
import { phonesLineOf } from '../calls/heard'
import { drawnCard, firstOf, openedCard, PRESS_PAUSE_MS, pressCard, pressedTooSoon, savedCard, type Cards } from '../calls/model'
import { CallsStrip } from '../calls/view/CallsStrip'
import { HeardLine } from '../calls/view/HeardLine'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import type { PhoneAlarm } from './api'
import { ASKED_KEY, ASKED_OWN_KEY, asksOnHome, comesBySelf, isTheBigOne, ringsFor, standingOf, tellsOf, tileOf, type AlarmStanding, type PhoneFacts } from './model'
import type { AloneNotice } from './use-alone'
import { AlarmBody, type AlarmModel } from './view/AlarmView'
import { AloneNoticeCard } from './view/AloneNoticeCard'
import { AskCard } from './view/AskCard'
import { OpenedLine } from './view/OpenedLine'

/** "Ring this phone when somebody needs help": what a phone can do, what it tells the office, and the words of each moment. Every name is made up. */

const phone = (over: Partial<PhoneAlarm> = {}): PhoneAlarm => ({ ready: true, publicKey: 'k', own: true, called: true, alarm: null, ...over })
const alarm = (state: NonNullable<PhoneAlarm['alarm']>['state']) => ({ state, turnedOnAt: null, lastSentAt: null, lastShownAt: null })
const can: PhoneFacts = { browser: 'ready', permission: 'default' }
const granted: PhoneFacts = { browser: 'ready', permission: 'granted' }
const html = (node: ReturnType<typeof createElement>, locale: FloorLocale = 'en') =>
  renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor-alarm', 'floor-calls']) }, createElement(FloorWordsProvider, { locale, children: node }))).replace(/<!-- -->/g, '')

describe('what this phone can do', () => {
  it('is offered on an own phone, where the factory has it switched on; also to who answers no call: it rings when they called and nobody comes', () => {
    const of = (over: Partial<PhoneAlarm>, facts = can) => standingOf(phone(over), facts)
    expect(of({})).toBe('offer')
    expect(of({ own: false })).toBe('none')
    expect(of({ called: false })).toBe('offer')
    expect([ringsFor(phone()), ringsFor(phone({ called: false })), ringsFor(phone({ called: false, own: false })), ringsFor(null)]).toEqual(['HELP', 'OWN', 'HELP', 'HELP'])
    expect(of({ ready: false })).toBe('notReady')
    expect(of({}, { browser: 'ios-install', permission: null })).toBe('home')
    expect(of({}, { browser: 'unsupported', permission: null })).toBe('cannot')
    expect(of({}, { browser: 'ready', permission: 'denied' })).toBe('denied')
    expect(of({ alarm: alarm('ON') }, granted)).toBe('on')
    // On in the office's book, and the phone says no: it is not on.
    expect(of({ alarm: alarm('ON') }, can)).toBe('offer')
    expect(standingOf(null, granted)).toBe('none')
  })

  it('comes by itself once a day, and only where the person can do something', () => {
    const states: AlarmStanding[] = ['none', 'notReady', 'on', 'offer', 'denied', 'home', 'cannot']
    expect(states.filter((state) => comesBySelf(state, null, '2026-12-22'))).toEqual(['offer', 'denied', 'home'])
    expect(states.some((state) => comesBySelf(state, '2026-12-22', '2026-12-22'))).toBe(false)
    expect(comesBySelf('offer', '2026-12-21', '2026-12-22')).toBe(true)
  })

  it('who answers no call is asked on Home, once and never again, and only what one tap can do; a helper never is', () => {
    const states: AlarmStanding[] = ['none', 'notReady', 'on', 'offer', 'denied', 'home', 'cannot']
    expect(states.filter((state) => asksOnHome('OWN', state, false, false))).toEqual(['offer', 'home'])
    expect(states.some((state) => asksOnHome('HELP', state, false, false) || asksOnHome('OWN', state, false, true) || asksOnHome('OWN', state, true, false))).toBe(false)
    // Asked for their own call today, they become a first aider next month: that card is another one.
    expect(ASKED_OWN_KEY).not.toBe(ASKED_KEY)
  })

  it('tells the office why it cannot ring, once, and takes it back when it can', () => {
    expect(tellsOf(phone(), can)).toBeNull()
    expect(tellsOf(phone(), { browser: 'ready', permission: 'denied' })).toBe('BLOCKED')
    expect(tellsOf(phone({ alarm: alarm('BLOCKED') }), { browser: 'ready', permission: 'denied' })).toBeNull()
    expect(tellsOf(phone({ alarm: alarm('BLOCKED') }), can)).toBe('OFF')
    expect(tellsOf(phone(), { browser: 'ios-install', permission: null })).toBe('NEEDS_HOME_SCREEN')
    expect(tellsOf(phone(), { browser: 'unsupported', permission: null })).toBe('NOT_SUPPORTED')
    expect(tellsOf(phone({ alarm: alarm('ON') }), can)).toBe('OFF')
    expect(tellsOf(phone({ alarm: alarm('ON') }), granted)).toBeNull()
  })

  it('Me has a tile only where there is something to say', () => {
    expect((['none', 'notReady', 'on', 'offer', 'denied', 'home', 'cannot'] as const).map(tileOf)).toEqual([null, 'broken', 'on', 'off', 'broken', 'broken', 'broken'])
  })
})

describe('the words of each moment', () => {
  it('says what is true: it came, came without sound, or did not come', () => {
    const body = (model: AlarmModel) => html(createElement(AlarmBody, { model }))
    expect(body({ standing: 'offer', step: { kind: 'standing' } })).toContain('Only while you are at work')
    expect(body({ standing: 'on', step: { kind: 'rang' } })).toContain('Did you hear it?')
    expect(body({ standing: 'on', step: { kind: 'noSound' } })).toContain('Do not disturb')
    expect(body({ standing: 'on', step: { kind: 'silent' } })).toContain('No ring came to this phone')
    expect(body({ standing: 'notReady', step: { kind: 'standing' } })).toContain('Alarms on sleeping phones are not switched on yet')
    expect(body({ standing: 'home', step: { kind: 'standing' } })).toContain('Add to Home Screen')
  })

  it('who answers no call reads what it rings for: their own call, when nobody comes; never that somebody calls them', () => {
    const body = (standing: AlarmStanding, rings: AlarmModel['rings']) => html(createElement(AlarmBody, { model: { standing, step: { kind: 'standing' }, rings } }))
    expect(body('offer', 'OWN')).toContain('Ring this phone when you called for help and nobody comes')
    expect(body('on', 'OWN')).toContain('This phone rings when you called for help and nobody comes')
    for (const standing of ['offer', 'on', 'cannot', 'notReady'] as const) {
      expect(body(standing, 'OWN'), standing).not.toMatch(/when somebody needs help|the calls show here/)
      expect(body(standing, 'HELP'), standing).toMatch(/when somebody needs help|the calls show here/)
    }
    // It could not be read: nothing is said about whom calls go to.
    expect(body('none', 'HELP')).toContain('It did not work. Try again.')
  })

  it('the card on Home: one sentence and two answers, in the three languages', () => {
    const card = (locale: FloorLocale) => html(createElement(AskCard, { onAnswer: () => undefined }), locale)
    expect(card('en')).toMatch(/If you call for help and nobody comes, this phone can ring\.[^]*>Not now<[^]*>Yes, ring</)
    expect(card('en').match(/<button/g)).toHaveLength(2)
    expect(card('it')).toContain('Se chiami aiuto e non arriva nessuno, questo telefono può suonare.')
    expect(card('ur')).toContain('کوئی نہ آئے تو یہ فون بج سکتا ہے')
  })

  it('it stands in the frame of Home, under everything about a call, and the next page takes it away', () => {
    const app = readFileSync(new URL('../FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/useAlarmAsk\(\{ api, sessionEnded \}, me !== null && pathname === HOME && online && !arriving && !me\.notice\.due && !redHere && hurtWaits === null && callsForMe\.calls\.length \+ callsForMe\.own\.length === 0/)
    const view = readFileSync(new URL('../frame/view/FloorFrameView.tsx', import.meta.url), 'utf8')
    expect(view.indexOf('<CallsHere')).toBeLessThan(view.indexOf('<AskCard'))
    expect(view.indexOf('<OwnHurtLines')).toBeLessThan(view.indexOf('<AskCard'))
    expect(view.indexOf('<AskCard')).toBeLessThan(view.indexOf('        {children}'))
    expect(readFileSync(new URL('./use-ask.tsx', import.meta.url), 'utf8')).toContain('if (stood && !quiet) setAsks(false)')
  })

  it('a touched notice of a call that somebody else has: who comes, or that it is over', () => {
    const line = (over: object) => html(createElement(OpenedLine, { call: { id: 'c', status: 'ON_THE_WAY', hurt: true, place: { told: 'NEAR', name: 'Stitching', maybe: null }, comes: 'Seed Tariq', mine: false, ...over }, onClose: () => undefined }))
    expect(line({})).toContain('Seed Tariq is coming.')
    expect(line({})).toContain('Place: Stitching')
    expect(line({ comes: null })).toContain('Somebody is coming.')
    expect(line({ status: 'SOLVED' })).toContain('It is over.')
    // Perhaps by mistake: whoever is near goes and looks.
    expect(line({ status: 'CANCELLED' })).toContain('Go and look if you are near.')
    expect(line({ status: 'CANCELLED', replaced: true })).toContain('Look at the newest call.')
  })

  it('has every word in the three languages, and the floor loads them', () => {
    expect(FLOOR_NAMESPACES).toContain('floor-alarm')
    const keys = (locale: 'en' | 'it' | 'ur') => Object.keys(messagesFor(locale, ['floor-alarm'])['floor-alarm'] ?? {}).sort()
    expect(keys('it')).toEqual(keys('en'))
    expect(keys('ur')).toEqual(keys('en'))
  })
})

describe('what the caller reads of the phones', () => {
  const call = (phones: { sent: number; shown: number; office?: number; nobody: boolean } | undefined, status = 'SENT') => ({ status, heard: { at: 'FLOOR' as const, now: true, names: [], ...(phones ? { phones } : {}) } })
  it('"sent to" until a phone says itself that it shows the call; nobody: no phone was reached; nothing where nothing rang', () => {
    expect(phonesLineOf(call({ sent: 2, shown: 0, nobody: false }))).toMatchObject({ key: 'heard.rung', count: 2 })
    expect(phonesLineOf(call({ sent: 2, shown: 1, nobody: false }))).toMatchObject({ key: 'heard.rang', count: 1 })
    expect(phonesLineOf(call({ sent: 0, shown: 0, nobody: true }))).toMatchObject({ key: 'heard.noPhone', tone: 'danger' })
    expect(phonesLineOf(call(undefined))).toBeNull()
    expect(phonesLineOf(call({ sent: 2, shown: 1, nobody: false }, 'ON_THE_WAY'))).toBeNull()
    expect(html(createElement(HeardLine, { call: call({ sent: 2, shown: 0, nobody: false }) }))).toContain('Sent to 2 phones in pockets. None has answered yet.')
  })
  it('is one line with the names, never "not seen yet" beside "2 phones show it"', () => {
    const named = (phones: { sent: number; shown: number; office?: number; nobody: boolean }, more?: number) => html(createElement(HeardLine, { call: { status: 'SENT', heard: { at: 'FLOOR' as const, now: true, names: ['Omar', 'Tariq'], ...(more ? { more } : {}), phones } } }))
    const shown = named({ sent: 2, shown: 2, nobody: false })
    expect(shown).toContain('Sent to Omar, Tariq. 2 phones show your call. Nobody has said yet that they come.')
    expect(shown).not.toContain('Not seen yet')
    expect(named({ sent: 2, shown: 0, nobody: false }, 3)).toContain('Sent to Omar, Tariq and 3 more. 2 phones in pockets have not answered yet.')
    // A device of the office is said for itself: it may be a computer in an empty room.
    expect(named({ sent: 2, shown: 1, office: 1, nobody: false })).toContain('Sent to Omar, Tariq. 1 phone shows your call. 1 device in the office shows it. Nobody has said yet that they come.')
    expect(named({ sent: 0, shown: 0, office: 1, nobody: false })).toContain('No phone on the floor could be reached. 1 device in the office shows it. Nobody has said yet that they come.')
    // Only phones in pockets have it, nobody has it on a screen: never "nobody has this" beside "2 phones show it".
    const pockets = html(createElement(HeardLine, { call: { status: 'SENT', heard: { at: 'FLOOR' as const, now: false, names: ['Omar'], phones: { sent: 1, shown: 1, office: 0, nobody: false } } } }))
    expect(pockets).toContain('Sent to Omar. 1 phone shows your call.')
    expect(pockets).not.toContain('Nobody has this on the phone')
    // No phone was reached: the call still stands on their open pages, so both are said.
    const none = named({ sent: 0, shown: 0, nobody: true })
    expect(none).toContain('Sent to Omar, Tariq. Not seen yet.')
    expect(none).toContain('No phone could be reached.')
  })
  it('a person hurt, and only phones of people whose shift is over ring: what to do stands first, in red, at once; those phones last and apart', () => {
    const nobodyHere = 'Nobody here has this on the phone. Shout for help now, and call 112.'
    const said = (heard: object, hurt = true) =>
      html(createElement(HeardLine, { call: { status: 'SENT', heard: { at: 'FLOOR' as const, now: false, names: [], more: 0, ...heard } as never }, hurtSince: hurt ? new Date().toISOString() : null, emergency: '112' }))
    const four = said({ phones: { sent: 0, shown: 0, office: 0, nobody: true, home: 4 } })
    expect(four).toContain('Sent also to 4 phones of people whose shift is over.')
    expect(four.indexOf(nobodyHere)).toBeGreaterThan(-1)
    expect(four.indexOf(nobodyHere)).toBeLessThan(four.indexOf('Sent also'))
    // One red line, not three; and never "no phone could be reached".
    expect(four.match(/data-tone="danger"/g)).toHaveLength(1)
    expect(four).not.toContain('could be reached')
    // A device of the office shows it: the floor has nobody all the same.
    const office = said({ phones: { sent: 0, shown: 0, office: 1, nobody: false, home: 1 } })
    for (const words of ['Shout for help now, and call 112.', 'No phone on the floor could be reached.', '1 device in the office shows it.', 'Sent also to 1 phone of a person whose shift is over.']) expect(office).toContain(words)
    // Nobody is here: never "sent to people who are here now", with phones at home or without.
    for (const home of [{}, { home: 1 }]) expect(said({ phones: { sent: 0, shown: 0, office: 1, nobody: false, ...home } })).not.toContain('are here now')
    expect(said({ phones: { sent: 0, shown: 0, office: 1, nobody: false } }, false)).toContain('Nobody has this on the phone now. Go to the office, or call out loud.')
    // A phone at work has it: nothing of the phones at home.
    const atWork = said({ now: true, names: ['Omar'], phones: { sent: 1, shown: 0, office: 0, nobody: false, home: 1 } })
    expect(atWork).toContain('Sent to Omar. 1 phone in a pocket has not answered yet.')
    expect(atWork).not.toContain('shift is over')
    // No phone at all: as before.
    const none = said({ phones: { sent: 0, shown: 0, office: 0, nobody: true } })
    for (const words of ['Shout for help now, and call 112.', 'Nobody has this on the phone now.', 'No phone could be reached.']) expect(none).toContain(words)
  })
})

it('the call of a touched notice stands first, but never before a person who is hurt', () => {
  const one = (id: string, hurt = false) => ({ id, hurt }) as unknown as CallForMe
  const calls = [one('hurt', true), one('a'), one('b')]
  expect(firstOf(calls, 'b').map((call) => call.id)).toEqual(['hurt', 'b', 'a'])
  expect(firstOf([one('h1', true), one('h2', true)], 'h2').map((call) => call.id)).toEqual(['h2', 'h1'])
  expect(firstOf(calls, 'gone')).toBe(calls)
  expect(firstOf(calls, null)).toBe(calls)
})

describe('the first press on a call that was opened from its notice', () => {
  const call = { id: 'c', group: null, hurt: true, mine: false, type: { code: 'SAFETY' } } as unknown as CallForMe
  const press = (cards: Cards, at: number) => pressCard(cards, call, undefined, 'coming', at)
  it('counts at once, however often the page was drawn; on a card that came by itself only after the pause (the tap was meant for what stood there before)', () => {
    expect(press(openedCard({}, 'c', 10_000), 10_050)?.send).toBe('ON_THE_WAY')
    expect(press(openedCard(openedCard({}, 'c', 10_000), 'c', 10_020), 10_050)?.send).toBe('ON_THE_WAY')
    expect(press(drawnCard({}, 'c', 10_000), 10_050)).toBeNull()
    expect(press(drawnCard({}, 'c', 10_000), 10_000 + PRESS_PAUSE_MS)?.send).toBe('ON_THE_WAY')
  })
  it('and still two taps are one', () => {
    const first = press(openedCard({}, 'c', 10_000), 10_050)!
    expect(press(savedCard(first.cards, 'c'), 10_300)).toBeNull()
    // Drawn once more while the answer is being kept: the pause holds.
    expect(press(openedCard(first.cards, 'c', 10_100), 10_300)).toBeNull()
  })
  it('a press that comes too soon on a card that came by itself is never silent: the card says "Press once more"', () => {
    const drawn = drawnCard({}, 'c', 10_000)
    expect(pressedTooSoon(drawn, 'c', 10_050)).toBe(true)
    expect(pressedTooSoon(drawn, 'c', 10_000 + PRESS_PAUSE_MS)).toBe(false)
    // While the answer is being kept, a second tap is the first one's.
    expect(pressedTooSoon(press(openedCard({}, 'c', 10_000), 10_050)!.cards, 'c', 10_060)).toBe(false)
    const card = (onceMore: string | null) => html(createElement(CallsStrip, { calls: [{ id: 'c', status: 'SENT', group: null, hurt: true, mine: false, here: false, comers: [], rung: 0, closed: null, escalated: false, by: null, note: null, basket: null, minutes: 0, sentAt: new Date().toISOString(), place: { told: 'UNKNOWN', name: null }, type: { code: 'SAFETY', kind: 'OTHER', labelIt: 'x', labelEn: 'x', labelI18n: {} } } as unknown as CallForMe], sent: {}, cards: {}, onPress: () => undefined, onDrawn: () => undefined, onBasket: () => undefined, number: '112', onceMore }))
    expect(card('c')).toContain('Press once more')
    expect(card(null)).not.toContain('Press once more')
  })
})

it('a person who said no is never asked again by itself: it is their own phone', () => {
  expect(comesBySelf('offer', '2026-12-21', '2026-12-22')).toBe(true)
  for (const standing of ['offer', 'home', 'denied'] as const) expect(comesBySelf(standing, null, '2026-12-22', true)).toBe(false)
  // In Me the tile stays, so the yes is one tap away.
  expect(tileOf('offer')).toBe('off')
})

describe('a touched notice where nobody is signed in', () => {
  const card = (over: Partial<AloneNotice['call']> = {}, more: Partial<AloneNotice> = {}, locale: FloorLocale = 'en') =>
    html(createElement(AloneNoticeCard, { number: '112', notice: { call: { id: 'c', status: 'SENT', hurt: true, replaced: false, place: { told: 'NEAR', name: 'Stitching', maybe: null }, minutes: 0, mine: false, here: false, comers: [], ...over }, busy: false, failed: false, press: () => undefined, ...more } }), locale)
  it('after their shift a second button: "I am not in the factory"; pressed, it says that the alarm stays on, and "I am coming" stays', () => {
    expect(card()).not.toContain('I am not in the factory')
    const over = card({ past: true })
    for (const words of ['I am coming', 'I am not in the factory']) expect(over).toContain(words)
    const away = card({ past: true, away: true })
    expect(away).toContain('This call rings no more on this phone. Your alarm stays on.')
    expect(away).toContain('I am coming')
    expect(away).not.toContain('I am not in the factory')
    // Who comes takes that back first.
    expect(card({ status: 'ON_THE_WAY', mine: true, past: true })).not.toContain('I am not in the factory')
  })
  it('says what and where, with one button before the PIN: "I am coming", then "I am here"', () => {
    const first = card()
    for (const words of ['A person is hurt', 'Near Stitching', 'I am coming', '112']) expect(first).toContain(words)
    expect(first).not.toContain('I am here')
    const coming = card({ status: 'ON_THE_WAY', mine: true })
    expect(coming).toContain('They read: you are coming.')
    expect(coming).toContain('I am here')
    expect(coming).not.toContain('Yes, I am with them')
    // Who said it may take it back at any time, also when they are there.
    expect(first).not.toContain('I cannot come')
    for (const here of [false, true]) expect(card({ status: 'ON_THE_WAY', mine: true, here })).toContain('I cannot come')
    expect(card({ status: 'ON_THE_WAY', mine: true, here: true })).not.toContain('I am here')
    expect(card({ place: { told: 'UNKNOWN', name: null, maybe: null } })).toContain('Place not said yet')
    // Two places: each on its own line, never cut.
    const both = card({ place: { told: 'STATION', name: 'SEW-01 · Sewing 1', maybe: 'Who called is near Packing now' } })
    expect(both).toMatch(/At SEW-01 · Sewing 1<[^]*<p[^>]*>Who called is near Packing now</)
    expect(card({}, { failed: true })).toContain('It did not go. Press again.')
  })
  it('only an open call for a person hurt has the one big button: under every other notice the red button of the phone stands in full, with the number', () => {
    expect(isTheBigOne({ hurt: true, status: 'SENT' })).toBe(true)
    expect(isTheBigOne({ hurt: false, status: 'SENT' })).toBe(false)
    expect(isTheBigOne({ hurt: true, status: 'SOLVED' })).toBe(false)
    expect(readFileSync(new URL('../frame/view/FloorFrameView.tsx', import.meta.url), 'utf8')).toContain('hurtCard(frame.aloneNotice != null && isTheBigOne(frame.aloneNotice.notice.call))')
  })
  it('another kind of call says what and where and has no button; a closed one says so', () => {
    expect(card({ hurt: false })).not.toContain('<button')
    expect(card({ status: 'SOLVED' })).toContain('It is over.')
    expect(card({ status: 'CANCELLED' })).toContain('Go and look if you are near.')
    expect(card({ status: 'CANCELLED', replaced: true })).toContain('Look at the newest call.')
  })
})
