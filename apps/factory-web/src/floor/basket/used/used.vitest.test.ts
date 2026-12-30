import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { apiErrorFrom, networkError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { CUTTING, STITCHING } from '../fixtures'
import { deptOf } from '../model'
import type { DoneEntry } from '../undo/store'
import { asksUsed, SAID_MS, UsedStore, type UsedState } from './store'
import { HOLDS, SAME_PLACE } from '../../frame/same-place'
import { hideOfScan, justCame, numbersOf, slipsOf, UsedCard } from './view/UsedCard'

/** "All used?" after a basket was cut: when it is asked, what a press sends, and that it never stands in the way. Made-up data. */

const DONE: DoneEntry = { kind: 'done', scanId: 'scan-1', bundleId: 'b-1', code: 'BN-0405', from: deptOf(CUTTING, 'en'), to: deptOf(STITCHING, 'en'), toReady: false }
const HIDES = [
  { hideId: 'h-1', code: 'HIDE-0001', quantity: '32.5000', lot: 'LOT-1', place: 'STORE' },
  { hideId: 'h-2', code: 'HIDE-0002', quantity: '31.0000', lot: 'LOT-1', place: 'STORE' },
  { hideId: 'h-3', code: 'HIDE-0003', quantity: '40.0000', lot: 'LOT-2', place: null },
]
const LEATHER = { itemId: 'i-1', itemColourId: 'c-1', name: 'Cowhide 1.2 mm', colour: 'Black', uom: 'FT2', planned: '60.2779', quantity: '63.5000', byHide: true, hideIds: ['h-1', 'h-2'], hides: HIDES }
const LINING = { itemId: 'i-2', itemColourId: null, name: 'Mesh lining', colour: null, uom: 'M', planned: '5.0000', quantity: '5.0000', byHide: false, hideIds: [], hides: [] }
const GONE = [
  { itemId: 'i-1', itemColourId: 'c-1', name: 'Cowhide 1.2 mm', colour: 'Black', uom: 'FT2', quantity: '63.5000', hides: 2, hideCodes: ['HIDE-0001', 'HIDE-0002'], short: '0.0000' },
  { itemId: 'i-2', itemColourId: null, name: 'Mesh lining', colour: null, uom: 'M', quantity: '3.0000', hides: 0, hideCodes: [], short: '2.0000' },
]
const ASK = { bundleId: 'b-1', code: 'BN-0405', asks: [LEATHER, LINING], answered: false }
const SAID = { actId: 'act-1', given: GONE, leftOut: [], before: false }

type Call = { readonly method: HttpMethod; readonly path: string; readonly body: unknown; readonly key: string | undefined }
function office(answer: (method: HttpMethod, path: string) => unknown) {
  const calls: Call[] = []
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    if (path === '/auth/csrf') return {} as T
    calls.push({ method, path, body: options.body, key: options.idempotencyKey })
    const out = answer(method, path)
    if (out instanceof Error) throw out
    return (options.schema ? options.schema.parse(out) : out) as T
  }
  const api = { request, get: (path: string, options: never) => request('GET', path, options), post: (path: string, options: never) => request('POST', path, options), bytes: async () => new Uint8Array() } as unknown as ApiClient
  return { api, calls }
}
const refusedByOffice = () => apiErrorFrom(409, { error: { code: 'conflict', message: 'This hide is not free here any more. Look again.', issues: [] } })
const answers = (method: HttpMethod, path: string) => (method === 'GET' ? ASK : path.endsWith('/back') ? { actId: 'act-1', kind: 'GIVEN', moves: 2 } : SAID)
async function asked(from = office(answers)) {
  const store = new UsedStore()
  await store.ask(from.api, 'me', DONE)
  return { store, ...from }
}

describe('when it is asked', () => {
  it('after a Done of the cutting step that the office wrote, and after no other', () => {
    expect(asksUsed(DONE)).toBe(true)
    expect(asksUsed({ ...DONE, from: deptOf(STITCHING, 'en') })).toBe(false)
    expect(asksUsed({ ...DONE, from: null })).toBe(false)
    expect(asksUsed({ ...DONE, scanId: null, kept: 'kept-1' })).toBe(false)
    expect(asksUsed({ ...DONE, repair: true })).toBe(false)
  })
  it('nothing to ask, or no answer from the office: no question and no word about it', async () => {
    expect((await asked(office(() => ({ ...ASK, asks: [], answered: false })))).store.getSnapshot()).toBeNull()
    expect((await asked(office(() => networkError(null)))).store.getSnapshot()).toBeNull()
  })
  it('the next basket takes its place; another person, or a Done taken back, ends it', async () => {
    const { store, api } = await asked()
    expect(store.getSnapshot()).toMatchObject({ code: 'BN-0405', step: 'ask', materials: [LEATHER, LINING] })
    store.forget('me')
    expect(store.getSnapshot()).not.toBeNull()
    store.unasked()
    expect(store.getSnapshot()).toBeNull()
    await store.ask(api, 'me', DONE)
    store.forget('other')
    expect(store.getSnapshot()).toBeNull()
  })
})

describe('the answer', () => {
  it('yes sends the hides it named, and no number; what left the stock is said, and goes back in one press', async () => {
    const { store, api, calls } = await asked()
    await store.say(api, null)
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/production/baskets/b-1/used', body: { materials: [{ itemId: 'i-1', itemColourId: 'c-1', hideIds: ['h-1', 'h-2'] }] } })
    expect(store.getSnapshot()).toMatchObject({ step: 'said', actId: 'act-1', gone: GONE, left: [] })
    // A Done taken back after it: what was answered stands, with its own way back.
    store.unasked()
    expect(store.getSnapshot()?.step).toBe('said')
    await store.undo(api)
    expect(calls.some((call) => call.path === '/inventory/now/acts/act-1/back')).toBe(true)
  })
  it('what was said goes with the next Done, or when its way back is over; an open question stays', async () => {
    const STITCHED: DoneEntry = { ...DONE, from: deptOf(STITCHING, 'en') }
    const { store, api } = await asked()
    await store.ask(api, 'me', STITCHED)
    expect(store.getSnapshot()?.step).toBe('ask')
    await store.say(api, null)
    await store.ask(api, 'me', STITCHED)
    expect(store.getSnapshot()).toBeNull()
    vi.useFakeTimers()
    await store.ask(api, 'me', DONE)
    await store.say(api, null)
    vi.advanceTimersByTime(SAID_MS - 1)
    expect(store.getSnapshot()?.step).toBe('said')
    vi.advanceTimersByTime(1)
    expect(store.getSnapshot()).toBeNull()
    vi.useRealTimers()
  })
  it('an answer that was lost is sent again as the same press', async () => {
    let lost = true
    const { store, api, calls } = await asked(office((method, path) => (method === 'POST' && lost ? networkError(null) : answers(method, path))))
    await store.say(api, null)
    expect(store.getSnapshot()).toMatchObject({ step: 'ask', busy: false, failed: 'say' })
    lost = false
    await store.say(api, null)
    const [first, second] = calls.filter((call) => call.method === 'POST')
    expect(second!.key).toBe(first!.key)
    expect(store.getSnapshot()?.step).toBe('said')
  })
  it('the hide it named is gone: nothing is written, the question is read again and says so', async () => {
    const FRESH = { ...ASK, asks: [{ ...LEATHER, hideIds: ['h-3'], quantity: '40.0000' }] }
    let gone = false
    const { store, api } = await asked(office((method) => (method === 'POST' ? ((gone = true), refusedByOffice()) : gone ? FRESH : ASK)))
    await store.say(api, null)
    expect(store.getSnapshot()).toMatchObject({ step: 'ask', failed: 'changed', materials: [{ hideIds: ['h-3'] }] })
  })
  it('answered on another tablet, or by a press whose answer was lost: the first one stands, and it is said', async () => {
    const { store, api } = await asked(office((method) => (method === 'GET' ? ASK : { actId: null, given: [], leftOut: [], before: true })))
    await store.say(api, null)
    expect(store.getSnapshot()).toMatchObject({ step: 'before', actId: null })
    const words = drawn(store.getSnapshot()!, 'it')
    expect(words).toContain('ha già la sua risposta')
    expect(words).not.toContain('Sì')
    // Another hide said since: the office refuses it, for the basket has its answer.
    let answered = false
    const late = await asked(office((method) => (method === 'POST' ? ((answered = true), refusedByOffice()) : answered ? { ...ASK, asks: [], answered: true } : ASK)))
    await late.store.say(late.api, [{ itemId: 'i-1', itemColourId: 'c-1', hideIds: ['h-3'] }])
    expect(late.store.getSnapshot()?.step).toBe('before')
    await late.store.ask(late.api, 'me', { ...DONE, from: deptOf(STITCHING, 'en') })
    expect(late.store.getSnapshot()).toBeNull()
  })
  it('put back: the question comes again, for who said yes to the wrong hide', async () => {
    const { store, api } = await asked()
    await store.say(api, null)
    await store.undo(api)
    expect(store.getSnapshot()).toMatchObject({ step: 'ask', materials: [LEATHER, LINING], gone: [], actId: null, failed: null })
  })
  it('a second yes has its whole minutes: those of the first one ended with the put-back', async () => {
    vi.useFakeTimers()
    const { store, api } = await asked()
    await store.say(api, null)
    vi.advanceTimersByTime(180_000)
    await store.undo(api)
    vi.advanceTimersByTime(60_000)
    await store.say(api, null)
    vi.advanceTimersByTime(SAID_MS - 1)
    expect(store.getSnapshot()?.step).toBe('said')
    vi.advanceTimersByTime(1)
    expect(store.getSnapshot()).toBeNull()
    vi.useRealTimers()
  })
  it('put back, and the answer is lost: the same press again, never "tell the warehouse"', async () => {
    let lost = true
    const { store, api, calls } = await asked(office((method, path) => (path.endsWith('/back') && lost ? networkError(null) : answers(method, path))))
    await store.say(api, null)
    await store.undo(api)
    expect(store.getSnapshot()).toMatchObject({ step: 'said', busy: false, failed: 'say' })
    lost = false
    await store.undo(api)
    const [first, second] = calls.filter((call) => call.path.endsWith('/back'))
    expect(second!.key).toBe(first!.key)
    expect(store.getSnapshot()?.step).toBe('ask')
  })
})

const state = (over: Partial<UsedState> = {}): UsedState => ({ bundleId: 'b-1', code: 'BN-0405', personId: 'me', step: 'ask', materials: [LEATHER, LINING], gone: [], left: [], actId: null, busy: false, failed: null, ...over })
const drawn = (used: UsedState, locale: 'en' | 'it') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-issue', 'floor-warehouse']) } as never, createElement(UsedCard, { used, locale, onAct: () => undefined })))
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('the card', () => {
  it('says the basket, each material with its number, and one Yes', () => {
    const words = drawn(state(), 'it')
    expect(words).toContain('Tutto usato?')
    expect(words).toContain('2 pelli intere, HIDE-0001, HIDE-0002: 63,5 ft² (in piano 60,28 ft²)')
    expect(words).toContain('5 m')
    expect(words).toMatch(/Altro… .*Sì/)
    expect(drawn(state(), 'en')).toContain('2 whole hides, HIDE-0001, HIDE-0002: 63.5 ft² (planned 60.28 ft²)')
  })
  it('after the answer: what left, and Undo', () => {
    const words = drawn(state({ step: 'said', actId: 'act-1', gone: GONE }), 'it')
    expect(words).toContain('usato, tolto dal magazzino')
    expect(words).toContain('Rimetti in magazzino')
    expect(words).not.toContain('Sì')
    // What the books did not have is said to who can put it right.
    expect(words).toContain('Altri 2 m non risultavano in magazzino.')
  })
})

describe('a finger that was on its way', () => {
  it('answers nothing in the moment the card comes; after it, every press counts', () => {
    expect([justCame(null, 5_000), justCame(5_000, 5_000 + SAME_PLACE.bounceMs - 1), justCame(5_000, 5_000 + SAME_PLACE.bounceMs)]).toEqual([true, true, false])
  })
  it('"Yes" pressed twice does not put it back: the card holds a second tap wherever it stands', () => {
    expect(HOLDS.split(', ')).toContain('.fw-bk-used')
  })
})

describe('which hide', () => {
  const ASKED = { ...LEATHER, quantity: '0.0000', hideIds: [] }
  it('of several lots nobody guesses: the card asks which hide, and offers no yes', () => {
    const words = drawn(state({ materials: [ASKED, LINING] }), 'it')
    expect(words).toContain('quale pelle? (in piano 60,28 ft²)')
    expect(words).toContain('Quale pelle…')
    expect(words).not.toContain('Sì')
  })
  it('a material that did not leave is named, and nothing is there to take back', () => {
    const words = drawn(state({ step: 'said', left: [LEATHER] }), 'it')
    expect(words).toContain('non tolto dal magazzino')
    expect(words).toContain('Dillo al magazzino.')
    expect(words).not.toContain('Rimetti')
  })
  it('its label or its number finds it, whatever stands before the number', () => {
    expect(hideOfScan(HIDES, 'hide-0002')?.hideId).toBe('h-2')
    expect(hideOfScan(HIDES, ' HIDE 0003 ')?.hideId).toBe('h-3')
    expect(hideOfScan(HIDES, 'NF:HIDE:HIDE-0001')?.hideId).toBe('h-1')
    expect(hideOfScan(HIDES, 'HIDE-0009')).toBeNull()
    expect(hideOfScan(HIDES, '  ')).toBeNull()
  })
  it('a leather is always sent by its hides, a length only when it is not as planned', () => {
    expect(numbersOf([LEATHER, LINING], { 'i-1|c-1': ['h-2', 'h-1'], 'i-2|': 5 })).toEqual([{ itemId: 'i-1', itemColourId: 'c-1', hideIds: ['h-2', 'h-1'] }])
    expect(numbersOf([LEATHER, LINING], { 'i-1|c-1': ['h-3'], 'i-2|': 4.5 })).toEqual([
      { itemId: 'i-1', itemColourId: 'c-1', hideIds: ['h-3'] },
      { itemId: 'i-2', itemColourId: null, quantity: '4.5' },
    ])
    expect(numbersOf([LEATHER], { 'i-1|c-1': [] })).toEqual([{ itemId: 'i-1', itemColourId: 'c-1', hideIds: [] }])
  })
})

describe('a comma that slipped', () => {
  it('more than twice the plan is asked once more; what stood there is not', () => {
    expect(slipsOf([LEATHER, LINING], { 'i-1|c-1': ['h-1'], 'i-2|': 50 }).map((row) => row.itemId)).toEqual(['i-2'])
    expect(slipsOf([LINING], { 'i-2|': 9 })).toEqual([])
    expect(slipsOf([{ ...LINING, planned: '1.0000' }], { 'i-2|': 5 })).toEqual([])
  })
  it('the yes goes with it', async () => {
    const { store, api, calls } = await asked()
    await store.say(api, [{ itemId: 'i-2', itemColourId: null, quantity: '50' }], true)
    expect(calls.at(-1)?.body).toEqual({ materials: [{ itemId: 'i-2', itemColourId: null, quantity: '50' }], sure: true })
  })
})
