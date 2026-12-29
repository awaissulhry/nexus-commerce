import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { networkError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { CUTTING, STITCHING } from '../fixtures'
import { deptOf } from '../model'
import type { DoneEntry } from '../undo/store'
import { asksUsed, SAID_MS, UsedStore, type UsedState } from './store'
import { UsedCard } from './view/UsedCard'

/** "All used?" after a basket was cut: when it is asked, what a press sends, and that it never stands in the way. Made-up data. */

const DONE: DoneEntry = { kind: 'done', scanId: 'scan-1', bundleId: 'b-1', code: 'BN-0405', from: deptOf(CUTTING, 'en'), to: deptOf(STITCHING, 'en'), toReady: false }
const LEATHER = { itemId: 'i-1', itemColourId: 'c-1', name: 'Cowhide 1.2 mm', colour: 'Black', uom: 'FT2', quantity: '60.2779', hides: 2 }
const LINING = { itemId: 'i-2', itemColourId: null, name: 'Mesh lining', colour: null, uom: 'M', quantity: '5.0000', hides: 0 }
const ASK = { bundleId: 'b-1', code: 'BN-0405', asks: [LEATHER, LINING] }
const SAID = { actId: 'act-1', given: [{ ...LEATHER, quantity: '63.5000' }, LINING], leftOut: [], before: false }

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
    expect((await asked(office(() => ({ ...ASK, asks: [] })))).store.getSnapshot()).toBeNull()
    expect((await asked(office(() => networkError()))).store.getSnapshot()).toBeNull()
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
  it('yes sends no number; what left the stock is said, and goes back in one press', async () => {
    const { store, api, calls } = await asked()
    await store.say(api, null)
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/production/baskets/b-1/used', body: {} })
    expect(store.getSnapshot()).toMatchObject({ step: 'said', actId: 'act-1', materials: SAID.given.map((row) => expect.objectContaining({ quantity: row.quantity })) })
    // A Done taken back after it: what was answered stands, with its own way back.
    store.unasked()
    expect(store.getSnapshot()?.step).toBe('said')
    await store.undo(api)
    expect(calls.at(-1)).toMatchObject({ path: '/inventory/now/acts/act-1/back' })
    expect(store.getSnapshot()).toBeNull()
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
    const { store, api, calls } = await asked(office((method, path) => (method === 'POST' && lost ? networkError() : answers(method, path))))
    await store.say(api, null)
    expect(store.getSnapshot()).toMatchObject({ step: 'ask', busy: false, failed: 'say' })
    lost = false
    await store.say(api, null)
    const [first, second] = calls.filter((call) => call.method === 'POST')
    expect(second!.key).toBe(first!.key)
    expect(store.getSnapshot()?.step).toBe('said')
  })
  it('answered on another tablet: it closes without a word', async () => {
    const { store, api } = await asked(office((method) => (method === 'GET' ? ASK : { actId: null, given: [], leftOut: [], before: true })))
    await store.say(api, null)
    expect(store.getSnapshot()).toBeNull()
  })
})

const state = (over: Partial<UsedState> = {}): UsedState => ({ bundleId: 'b-1', code: 'BN-0405', personId: 'me', step: 'ask', materials: [LEATHER, LINING], actId: null, busy: false, failed: null, ...over })
const drawn = (used: UsedState, locale: 'en' | 'it') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-issue', 'floor-warehouse']) } as never, createElement(UsedCard, { used, locale, onAct: () => undefined })))
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('the card', () => {
  it('says the basket, each material with its number, and one Yes', () => {
    const words = drawn(state(), 'it')
    expect(words).toContain('Tutto usato?')
    expect(words).toContain('2 pelli, 60,28 ft²')
    expect(words).toContain('5 m')
    expect(words).toMatch(/Altro… .*Sì/)
    expect(drawn(state(), 'en')).toContain('2 hides, 60.28 ft²')
  })
  it('after the answer: what left, and Undo', () => {
    const words = drawn(state({ step: 'said', actId: 'act-1' }), 'it')
    expect(words).toContain('usato, tolto dal magazzino')
    expect(words).toContain('Rimetti in magazzino')
    expect(words).not.toContain('Sì')
  })
})
