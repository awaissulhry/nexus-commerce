import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FLOOR_LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { CallType, HelpCall, HelpStation } from './api'
import { keepHelp, keptHelp } from './kept'
import { callAskWords } from '../../../lib/line-board/model'
import { askOf, askReasons, asksPlace, callOfPress, callTone, callWords, closePayload, comingOf, detailsHeld, detailsOf, followUpOf, freeIn, heldBy, looseCalls, newlyOnTheWay, ownQueued, progressOf, queuedCalls, reasonPicked, sendPayload, tilePress } from './model'
import { EmergencyNumber } from '../../frame/view/EmergencyLine'
import { designScreen } from './fixtures'

const type = { id: 'type-1', kind: 'MATERIAL', code: 'MATERIAL', labelIt: 'Materiale', labelEn: 'Material', labelI18n: { ro: 'Material' }, icon: null, colour: '#B87503' } as const
const person = (name: string | null, kind: 'WORKER' | 'USER' = 'WORKER') => ({ kind, name })
const call = (extra: Partial<HelpCall> = {}): HelpCall => ({ id: 'call-1', version: 1, status: 'SENT', open: true, type, station: { id: 's', code: 'SEW-01', name: 'Sew 1' }, line: null, responderTeam: null, note: null, reasonCode: null, requestedQuantity: null, sentAt: '2026-11-02T09:00:00.000Z', timeline: [{ step: 'SENT', at: '2026-11-02T09:00:00.000Z', by: null }], coming: null, ...extra })
const NOW = new Date('2026-11-02T09:00:30.000Z')
const tile = (open: HelpCall | null = null): HelpStation['tiles'][number] => ({ type, open })

describe('Call for help (SCR-172)', () => {
  it('says a tile in the person’s language and takes its tone from the code’s colour', () => {
    expect(callWords(type, 'it')).toBe('Materiale')
    expect(callWords(type, 'en')).toBe('Material')
    expect(callTone(type)).toBe('warning')
    expect(callTone({ colour: null })).toBe('neutral')
  })

  it('never sends a second call: the open one, then the one on this tablet, else a new one (MES-143)', () => {
    expect(tilePress(tile(call()), [], NOW)).toEqual({ kind: 'open', callId: 'call-1' })
    expect(tilePress(tile(), [{ clientEventId: 'q-1', typeId: 'type-1', at: 'x', workerId: 'worker-1' }], NOW)).toEqual({ kind: 'queued', clientEventId: 'q-1' })
    expect(tilePress(tile(), [{ clientEventId: 'q-1', typeId: 'other', at: 'x', workerId: 'worker-1' }], NOW)).toEqual({ kind: 'send', type })
  })

  it('finds the calls still waiting on this tablet, and only those', () => {
    const item = (kind: string, state: string, clientEventId: string) => ({ kind, state, clientEventId, payload: { typeId: 'type-1' }, occurredAt: 'at', workerId: 'worker-1' }) as never
    expect(queuedCalls([item('andon.call.send', 'waiting', 'a'), item('andon.call.send', 'recorded', 'b'), item('plant.report', 'waiting', 'c')])).toEqual([{ clientEventId: 'a', typeId: 'type-1', at: 'at', workerId: 'worker-1' }])
  })

  it('a call that another person saved on this tablet never holds the tile of who presses now, for SAFETY and from no station', () => {
    const safety: CallType = { ...type, id: 'type-s', code: 'SAFETY' }
    const saved = (typeId: string, workerId: string) => ({ clientEventId: `${typeId}-${workerId}`, typeId, at: 'x', workerId })
    const queued = [saved('type-1', 'worker-1'), saved('type-s', 'worker-1')]
    const at: HelpStation = { station: { id: 's', code: 'SEW-01', name: 'Sewing 1', line: null }, tiles: [tile(), { type: safety, open: null }], open: [] }
    // At a station every other kind is one call for the station; SAFETY is one for each person.
    expect(ownQueued(queued, at, 'worker-2').map((entry) => entry.typeId)).toEqual(['type-1'])
    expect(tilePress(at.tiles[1]!, ownQueued(queued, at, 'worker-2'), NOW)).toEqual({ kind: 'send', type: safety })
    expect(ownQueued(queued, at, 'worker-1')).toHaveLength(2)
    // At no station each person has their own.
    expect(ownQueued(queued, { ...at, station: null }, 'worker-2')).toEqual([])
    expect(ownQueued(queued, null, 'worker-1')).toHaveLength(2)
  })

  it('a SAFETY call that names nobody holds its tile for a minute only: later the next person sends their own, and the call stays in a list', () => {
    const safety: CallType = { ...type, id: 'type-s', code: 'SAFETY' }
    const open = call({ id: 'call-s', type: safety, caller: null })
    const at: HelpStation = { station: null, tiles: [{ type: safety, open }], open: [open] }
    const later = new Date('2026-11-02T09:01:01.000Z')
    expect(tilePress(at.tiles[0]!, [], NOW)).toEqual({ kind: 'open', callId: 'call-s' })
    expect([freeIn(at, NOW), looseCalls(at, NOW)]).toEqual([30_001, []])
    expect(tilePress(at.tiles[0]!, [], later)).toEqual({ kind: 'send', type: safety })
    expect([freeIn(at, later), looseCalls(at, later).map((one) => one.id)]).toEqual([null, ['call-s']])
    // One that names its person is theirs: it holds the tile as long as it is open.
    const named = { type: safety, open: { ...open, caller: person('Ada') } }
    expect(heldBy(named, later)?.id).toBe('call-s')
    expect(freeIn({ tiles: [named] }, NOW)).toBeNull()
  })

  it('after the press the card of that very call opens, never another one of the kind', () => {
    const calls = [call({ id: 'older' }), call({ id: 'mine' })]
    expect(callOfPress(calls, { type: 'HelpCall', id: 'mine' }, 'type-1')?.id).toBe('mine')
    // Solved meanwhile, so not open any more.
    expect(callOfPress(calls, { type: 'HelpCall', id: 'closed' }, 'type-1')).toBeNull()
    expect(callOfPress(calls, null, 'type-1')?.id).toBe('older')
  })

  it('queues the type alone and a close by its step', () => {
    expect(sendPayload(type)).toEqual({ typeId: 'type-1' })
    expect(closePayload(call(), 'CANCELLED')).toEqual({ callId: 'call-1', step: 'CANCELLED' })
    expect(closePayload({ id: 'call-1', pressedAt: '2026-01-05T08:00:00.000Z' }, 'SOLVED')).toEqual({ callId: 'call-1', step: 'SOLVED', sawPressAt: '2026-01-05T08:00:00.000Z' })
  })

  it('shows Sent → Seen → On the way → Solved with times, and who took each step', () => {
    const rows = progressOf(call({ timeline: [{ step: 'SENT', at: 'a', by: null }, { step: 'ON_THE_WAY', at: 'b', by: person('Paolo') }] }))
    expect(rows.map((row) => [row.step, row.at])).toEqual([['SENT', 'a'], ['SEEN', null], ['ON_THE_WAY', 'b'], ['SOLVED', null]])
    expect(rows[2]!.by).toEqual({ name: 'Paolo', office: false })
  })

  it('names a floor responder and says "the office" for an office one (the floor reads no user table)', () => {
    expect(comingOf(call())).toBeNull()
    expect(comingOf(call({ coming: { step: 'ON_THE_WAY', by: person('Paolo'), team: { id: 't', code: 'A', name: 'Line 1 team' } } }))).toEqual({ who: { name: 'Paolo', office: false }, team: 'Line 1 team', step: 'ON_THE_WAY' })
    expect(comingOf(call({ coming: { step: 'SEEN', by: person(null, 'USER'), team: null } }))?.who).toEqual({ name: null, office: true })
  })

  it('plays the sound once, when a helper turns to on the way', () => {
    const before = [{ id: 'a', status: 'SEEN' as const }]
    expect(newlyOnTheWay(before, [{ id: 'a', status: 'ON_THE_WAY' }])).toBe(true)
    expect(newlyOnTheWay([{ id: 'a', status: 'ON_THE_WAY' }], [{ id: 'a', status: 'ON_THE_WAY' }])).toBe(false)
    expect(newlyOnTheWay([], [{ id: 'a', status: 'ON_THE_WAY' }])).toBe(false)
  })

  it('follows a machine call with the machine problem and a safety call with the incident report', () => {
    expect(followUpOf({ kind: 'MACHINE', code: 'MACHINE' })).toBe('machine')
    expect(followUpOf({ kind: 'MAINTENANCE', code: 'MAINTENANCE' })).toBe('machine')
    expect(followUpOf({ kind: 'OTHER', code: 'SAFETY' })).toBe('incident')
    expect(followUpOf({ kind: 'MATERIAL', code: 'MATERIAL' })).toBeNull()
  })

  it('holds the words without the network or without words', () => {
    expect(detailsHeld('x', false)).toBe('offline')
    expect(detailsHeld('  ', true)).toBe('empty')
    expect(detailsHeld('x', true)).toBeNull()
  })

  it('a material call asks why, then how much; only what it has not said; any other call asks for words (MES-137)', () => {
    expect(askOf(call())).toEqual({ stage: 'reason', reason: null, quantity: null, askQuantity: true })
    expect(askOf(call({ reasonCode: 'MATERIAL_SHORT' }))).toEqual({ stage: 'quantity', reason: null, quantity: null, askQuantity: true })
    expect(askOf(call({ requestedQuantity: '2' }))).toEqual({ stage: 'reason', reason: null, quantity: null, askQuantity: false })
    expect(askOf(call({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '2' }))).toBeNull()
    expect(askOf(call({ type: { ...type, kind: 'QUALITY' } }))).toBeNull()
    expect(reasonPicked(askOf(call())!, 'MATERIAL_WRONG')).toMatchObject({ stage: 'quantity', reason: 'MATERIAL_WRONG' })
    expect(reasonPicked(askOf(call({ requestedQuantity: '2' }))!, 'OTHER')).toMatchObject({ stage: 'words', reason: 'OTHER' })
    expect(askReasons().map((tile) => tile.code)).toEqual(['MATERIAL_SHORT', 'MATERIAL_DAMAGED', 'MATERIAL_WRONG', 'MATERIAL_RECUT', 'OTHER'])
  })

  it('sends only what was told, and holds Other without words (words on the call count)', () => {
    const ask = { stage: 'quantity', reason: 'OTHER', quantity: 2.5, askQuantity: true } as const
    expect(detailsOf('  Fodera  ', ask)).toEqual({ note: 'Fodera', reasonCode: 'OTHER', requestedQuantity: '2.5' })
    expect(detailsOf('', { ...ask, reason: 'MATERIAL_SHORT', quantity: null })).toEqual({ reasonCode: 'MATERIAL_SHORT' })
    expect(detailsHeld('', true, ask)).toBe('needsWords')
    expect(detailsHeld('', true, ask, true)).toBeNull()
    expect(detailsHeld('x', true, ask)).toBeNull()
    expect(detailsHeld('', true, { ...ask, reason: null, quantity: null })).toBe('empty')
    expect(detailsHeld('', false, ask)).toBe('offline')
  })

  it('says what a call asks in the screen’s language, for the card, Help calls and the line view', () => {
    expect(callAskWords({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '4' }, 'it')).toBe('Materiale finito · 4')
    expect(callAskWords({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '2.5' }, 'en')).toBe('Ran out · 2.5')
    expect(callAskWords({ reasonCode: 'MATERIAL_SHORT', requestedQuantity: '2.5' }, 'it')).toBe('Materiale finito · 2,5')
    expect(callAskWords({ reasonCode: null, requestedQuantity: '4' }, 'en')).toBe('4')
    expect(callAskWords({ reasonCode: 'SOMETHING_OLD', requestedQuantity: null }, 'en')).toBe('SOMETHING_OLD')
    expect(callAskWords({ reasonCode: null, requestedQuantity: null }, 'en')).toBeNull()
  })

  it('has the design cases, with no money anywhere', () => {
    const ids = designScreen.cases.map((entry) => entry.id)
    for (const id of ['tiles', 'tiles-offline', 'tiles-open', 'call-coming', 'cancel-coming', 'details', 'details-offline', 'saved-offline', 'refused', 'problem', 'no-permission']) expect(ids).toContain(id)
    expect(JSON.stringify(designScreen.cases)).not.toMatch(/price|cost|margin|wage|€/i)
  })
})

describe('a call for help never waits for a question', () => {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  const drawn = (id: string, locale: 'en' | 'it' = 'en') =>
    renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'floor', 'floor-help', 'floor-tasks']) }, createElement(View, { model: designScreen.cases.find((entry) => entry.id === id)!.model })))
  /** The buttons on the page that cannot be pressed now. */
  const held = (html: string) => (html.match(/<button[^>]*aria-disabled="true"[^>]*>/g) ?? []).length

  it('on a phone where no department is picked every button works, as at a station; the words say the place is asked after', () => {
    expect(held(drawn('tiles-no-station'))).toBe(held(drawn('tiles')))
    expect(drawn('tiles-no-station')).toContain('We ask where you are after the call.')
    // The department they picked is said by the call: nothing is asked after it.
    expect(drawn('tiles-place-known')).not.toContain('We ask where you are')
    expect(drawn('tiles')).not.toContain('We ask where you are after the call.')
  })

  it('asks where the person is on the call that is out, until it is said; a call from a station never asks', () => {
    expect(asksPlace(call({ saidPlace: { name: null } }))).toBe(true)
    expect(asksPlace(call({ saidPlace: { name: 'Stitching' } }))).toBe(false)
    expect(asksPlace(call())).toBe(false)
    const asked = drawn('call-where')
    expect(asked).toContain('Where is the hurt person?')
    expect(asked).toContain('Your call is sent.')
    expect(asked).toContain('Stitching')
    expect(drawn('call-where-said')).not.toContain('Where is the hurt person?')
    // Any other call asks where who called is.
    expect(drawn('call-where-other')).toMatch(/Still at Cutting\?[^]*Yes, Cutting/)
    expect(drawn('call-where-other')).not.toContain('hurt person?')
    expect(drawn('call-sent')).not.toContain('Where is the hurt person?')
  })

  it('with no network and nothing kept it says to call out loud; what was kept brings the buttons back, with no call and no person', () => {
    // The call for a person hurt goes all the same, so its button stands first and nothing says that nobody can be called.
    expect(drawn('no-network')).toMatch(/data-hurt-button="true"[^]*Someone is hurt[^]*No network now[^]*goes out by itself when the network is back\. Call out loud too\./)
    expect(drawn('no-network')).not.toMatch(/nobody can be called/)
    expect(drawn('no-answer')).toContain('The office does not answer now')
    const store = new Map<string, string>()
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) }
    const read: HelpStation = { station: null, tiles: [tile(call({ note: 'words of a person' }))], open: [call({ note: 'words of a person' })] }
    keepHelp('device-1', read, new Date('2026-12-22T09:00:00.000Z'), storage)
    expect(keptHelp('device-1', storage)).toEqual({ asOf: '2026-12-22T09:00:00.000Z', value: { station: null, tiles: [tile()], open: [] } })
    expect([...store.values()].join('')).not.toContain('words of a person')
    // Another device's list, a broken one, no storage: nothing.
    expect(keptHelp('device-2', storage)).toBeNull()
    store.set('nexus-floor-help', '{broken')
    expect(keptHelp('device-1', storage)).toBeNull()
    expect(keptHelp('device-1', null)).toBeNull()
  })

  it('says that a call did not go out only with no network or at a site with no station, and then to call out loud now', () => {
    for (const locale of FLOOR_LOCALES) for (const key of ['queued.offline', 'refusal.NO_STATION.message', 'refusal.NO_STATION.fix']) expect(messagesFor(locale, ['floor-help'])['floor-help']?.[key], `${locale} ${key}`).toBeTruthy()
    const words = CATALOGUE.en['floor-help']!
    const said = Object.entries(words).filter(([, text]) => text.includes('did not go out')).map(([key]) => key)
    expect(said.sort()).toEqual(['queued.offline', 'refusal.NO_STATION.message'])
    expect(words['queued.offline']).toContain('Call out loud now')
    expect(words['refusal.NO_STATION.fix']).toContain('Call out loud now')
  })

  it('has its words in every floor language, and nobody signed in reads what to do now', () => {
    for (const locale of FLOOR_LOCALES) {
      const words = messagesFor(locale, ['floor-help', 'floor'])
      for (const key of ['tiles.placeAfter', 'place.title', 'place.lead', 'place.notSaid', 'place.done', 'place.offline', 'place.failed', 'place.inWords', 'noNetwork.title', 'noNetwork.noAnswer', 'noNetwork.body', 'queued.recorded', 'fact.place']) expect(words['floor-help']?.[key], `${locale} ${key}`).toBeTruthy()
      expect(words.floor?.['frame.helpDialog.body'], locale).toBeTruthy()
    }
    expect(CATALOGUE.en.floor?.['frame.helpDialog.body']).toBe('Call out loud now, or use the line lamp.')
  })
})

describe('the ambulance stands on every page of Help', () => {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  // The design's cases stand on a tablet; a phone is asked for by name.
  const caseOf = (id: string, device: 'tablet' | 'phone') => {
    const model = designScreen.cases.find((entry) => entry.id === id)!.model as { readonly frame: object }
    return { ...model, frame: { ...model.frame, device } }
  }
  const drawn = (id: string, number: string | null = '1122', locale: 'en' | 'it' | 'ur' = 'en', device: 'tablet' | 'phone' = 'tablet') =>
    renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['shell', 'floor', 'floor-help', 'floor-tasks', 'floor-incident', 'floor-calls']) }, createElement(EmergencyNumber, { number, children: createElement(View, { model: { ...caseOf(id, device), number } }) })))
  const LINE = 'class="fw-emergency-line"'

  it('the number of the site, read on a tablet and one press on a phone: the pictures, a call that is out, one that waits here, one that was refused, no network', () => {
    for (const id of ['tiles', 'tiles-offline', 'call-sent', 'call-safety', 'saved', 'saved-offline', 'refused', 'no-network', 'problem', 'solved']) {
      const html = drawn(id)
      expect(html.split(LINE).length - 1, id).toBe(1)
      expect(html, id).toContain('1122')
      expect(html, id).not.toContain('tel:')
      expect(drawn(id, '1122', 'en', 'phone'), id).toContain('href="tel:1122"')
    }
    expect(drawn('tiles', '1122', 'ur', 'phone')).toContain('کوئی بری طرح زخمی ہے؟ پہلے 1122 پر فون کریں۔')
  })

  it('stands first where somebody is hurt or nobody can be called (after the red button only), else after what the page is for', () => {
    const first = (id: string, words: string) => drawn(id).indexOf(LINE) < drawn(id).indexOf(words)
    expect([first('call-safety', 'By mistake'), first('no-network', 'No network now'), first('no-answer', 'The office does not answer now'), first('saved-offline', 'line lamp')]).toEqual([true, true, true, true])
    // Nobody can be called: the red button keeps the call and sends it by itself, so it stands above the number, and nothing between them.
    for (const id of ['no-network', 'no-answer']) expect(drawn(id).split('data-hurt-button="true"')[1]!.split(/<[ap] class="fw-emergency-line"/)[0], id).not.toMatch(/<(button|h1|p)\b/)
    expect(first('tiles', 'Someone is hurt')).toBe(false)
  })

  it('a device that knows no number says to call the ambulance, never a guess', () => {
    for (const id of ['tiles', 'call-safety', 'no-network']) {
      expect(drawn(id, null), id).toContain('Call the ambulance')
      expect(drawn(id, null), id).not.toMatch(/tel:|112/)
    }
  })
})
