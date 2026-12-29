import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { ApiError } from '../../../../../lib/api/errors'
import { catalogueFor, createTranslator } from '../../../../../lib/i18n/messages'
import { chosenStartOf, newOrderWindowOf, readChosenCustomer, searches } from './new-order'

/**
 * FR-11 (fix round 2026-12-21, R2 #6) — `?new=1&party=<id>` (a customer's "New order", the draft start's "Type a catalogue order now") opens
 * the New order window with THAT customer chosen; the person presses "Start the order" to make the draft. Nothing is written before the
 * press: opening (or reloading) the address only reads the customer. A customer the person does not reach is not named: the read answers
 * 404 and the window says the customer could not be read, then searches as before (the brand wall stays the API's: GET /parties/:id and
 * POST /sales/order-requests are walled there). Written, not run (Owner rule: the end check runs it).
 */

const P1 = '0190a1b2-0000-7000-8000-0000000000c1'
const params = (query: string) => new URLSearchParams(query)
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const ROW = { id: P1, code: 'SEED-C1', legalName: 'Made-up Racing S.r.l.', tradeName: 'Made-up Racing', status: 'ACTIVE', country: 'IT', taxMode: null, vatNumber: null, city: 'Milano', vies: { state: 'VALID' } }

/** A made-up API: what it answers, and every call it got (method and path). */
function fakeApi(answer: unknown | Error) {
  const calls: Array<{ method: string; path: string }> = []
  const record = (method: string) => async (path: string, options?: { schema?: { parse: (value: unknown) => unknown } }) => {
    calls.push({ method, path })
    if (answer instanceof Error) throw answer
    return options?.schema ? options.schema.parse(answer) : answer
  }
  const api = { get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') } as unknown as ApiClient
  return { api, calls }
}

describe('FR-11 — ?new=1&party opens New order with that customer chosen', () => {
  it('opens the window with the address’s customer, for a person who may (orders.manage)', () => {
    expect(newOrderWindowOf(params(`new=1&party=${P1}`), true)).toEqual({ kind: 'pick', seed: { column: 'customer', value: '' }, party: P1 })
    // The upper-case form of the same id is the same customer.
    expect(newOrderWindowOf(params(`new=1&party=${P1.toUpperCase()}`), true)?.party).toBe(P1)
  })

  it('without a customer, or with a party that is no id: the window as before (the person picks)', () => {
    expect(newOrderWindowOf(params('new=1'), true)).toEqual({ kind: 'pick', seed: { column: 'customer', value: '' }, party: null })
    expect(newOrderWindowOf(params('new=1&party=SEED-C1'), true)?.party).toBeNull()
    // "Order it…" on a product's page: the product goes into the first line; a word that is no id is none.
    expect(newOrderWindowOf(params(`new=1&product=${P1}`), true)).toEqual({ kind: 'pick', seed: { column: 'customer', value: '' }, party: null, product: P1 })
    expect(newOrderWindowOf(params('new=1&product=SEED-JKT'), true)).not.toHaveProperty('product')
  })

  it('no window without new=1, and none for a person who may not start an order', () => {
    expect(newOrderWindowOf(params(`party=${P1}`), true)).toBeNull()
    expect(newOrderWindowOf(params(`new=1&party=${P1}`), false)).toBeNull()
    expect(newOrderWindowOf(null, true)).toBeNull()
  })

  it('the window starts by reading the chosen customer, and searches only with none (or one it could not read)', () => {
    expect(chosenStartOf(P1)).toEqual({ state: 'reading' })
    expect(chosenStartOf(null)).toEqual({ state: 'none' })
    expect([searches({ state: 'none' }), searches({ state: 'unread' }), searches({ state: 'reading' }), searches({ state: 'found', party: ROW as never })]).toEqual([true, true, false, false])
  })
})

describe('FR-11 — no POST until the press', () => {
  it('reading the chosen customer is ONE GET of that customer, never a write', async () => {
    const { api, calls } = fakeApi({ party: ROW })
    const chosen = await readChosenCustomer(api, P1)
    expect(chosen).toEqual({ state: 'found', party: expect.objectContaining({ id: P1, code: 'SEED-C1', tradeName: 'Made-up Racing' }) })
    expect(calls).toEqual([{ method: 'GET', path: `/parties/${P1}` }])
  })

  it('BRAND WALL: a customer the person does not reach (404) or may not read (403) is not named — "could not be read", and the search', async () => {
    for (const refusal of [new ApiError('not_found', 404, 'not_found', 'Not found.'), new ApiError('forbidden', 403, 'forbidden', 'Forbidden.'), new ApiError('unavailable', 503, 'network', 'Offline.')]) {
      const { api, calls } = fakeApi(refusal)
      const chosen = await readChosenCustomer(api, P1)
      expect(chosen).toEqual({ state: 'unread' })
      expect(searches(chosen!)).toBe(true)
      expect(calls.every((call) => call.method === 'GET')).toBe(true)
    }
  })

  it('a window closed while it reads says nothing (an aborted read is no answer)', async () => {
    const control = new AbortController()
    control.abort()
    const { api } = fakeApi(new Error('aborted'))
    expect(await readChosenCustomer(api, P1, control.signal)).toBeNull()
  })

  it('the window makes the draft only from a press: startOrderOf (createOfficeDraft) is called in `start` alone, and `start` only from a button or Enter', () => {
    const source = read('./windows/PickCustomerWindow.tsx')
    expect(source.match(/startOrderOf\(/g)).toHaveLength(1)
    const body = source.slice(source.indexOf('const start = async'))
    expect(body.indexOf('startOrderOf(')).toBeLessThan(body.indexOf('\n  }\n'))
    // Every call of start is a press: a button's onClick (the chosen customer's "Start the order" and a searched row), or Enter with one customer found.
    const enter = source.slice(source.indexOf('const onEnter = '), source.indexOf('const footer ='))
    expect(enter).toContain("if (event.key !== 'Enter' || event.repeat")
    expect(enter).toContain('void start(only)')
    const calls = [...source.replace(enter, '').matchAll(/(.{0,40})\bstart\((?!customer)/g)].map((match) => match[1])
    expect(calls.length).toBeGreaterThanOrEqual(2)
    for (const before of calls) expect(before).toMatch(/onClick=\{\(\) => void $/)
    // The read on open is the GET helper (./new-order.ts readChosenCustomer), in an effect that writes nothing.
    const from = source.indexOf("// FR-11: the door's customer")
    expect(from).toBeGreaterThan(0)
    const effect = source.slice(from, source.indexOf('}, [api, party])'))
    expect(effect).toContain('readChosenCustomer(api, party')
    expect(effect).not.toMatch(/createOfficeDraft|start\(/)
  })

  it('the hook opens the window from the address (party included), and the page hands the party to the window', () => {
    const hook = read('./use-office-sheet.ts')
    expect(hook).toContain('useState<OfficeWindowState | null>(() => newOrderWindowOf(params, manage))')
    expect(read('./OfficeSheetPage.tsx')).toContain('party={shown.party ?? null}')
    // Started from the button, the person goes on in the order's lines; who typed the first words in a row of the sheet stays in the sheet.
    expect(read('./OfficeSheetPage.tsx')).toContain("&tab=lines${shown.product ? '' : '&add=1'}")
    expect(read('./windows/PickCustomerWindow.tsx')).toContain("if (onStarted && (product || seed.value.trim() === '')) return onStarted(id)")
  })
})

describe('FR-11 — the window’s words, English and Italian', () => {
  it('Start the order, Pick another customer, the chosen customer, and the customer that could not be read', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, catalogueFor(locale, 'orders-sheet', 'office'))
      for (const key of ['office.pick.start', 'office.pick.another', 'office.pick.chosen', 'office.pick.notRead']) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
    const en = createTranslator('en', catalogueFor('en', 'orders-sheet', 'office'))
    expect(en('office.pick.start')).toBe('Start the order')
    expect(en('office.pick.another')).toBe('Pick another customer')
  })
})
