import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createApiClient, IDEMPOTENCY_HEADER, type ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { readUndo, undoDelivered, undoShipped, type UndoRead } from './api'
import { writeProblem } from './model'
import { undoAsked, undoDoneKey, undoDoorsOf, undoGoKey } from './record/doors'
import { DELIVERY_UNDO_RIGHT, footOf, undoMayOf } from './window/model'

/**
 * owr-b-69 — BLOCKS D44 "Undo shipped…" and D47 "Undo delivered / returned…" in the office web (the Owner 12-04: everything may be
 * overridden, with a reason). The record's More menu offers each undo only when the API's undo read offers it (the right) and the status
 * is the one it undoes, held with the act's own first stop in the API's words; the shipment window offers Undo delivered / returned
 * beside Close for who holds its right (its stops: the API's, after the press). The press sends the act without a reason; the API's 409
 * override/… opens "Do it anyway…"; its press sends the act again
 * with the override, a new key for each send. A hard stop is a plain 409: the page's refusal, never the window. Made-up data only.
 */

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8')
const door = (offered: boolean, held: string | null = null) => ({ offered, held })
const undo = (shipped: ReturnType<typeof door>, delivered: ReturnType<typeof door>): UndoRead => ({ shipped, delivered })
const NONE = door(false)

interface Call {
  method: string
  url: string
  body: unknown
  key: string | null
}
function mockApi(answers: Array<{ status: number; body: unknown }>): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ method: String(init.method), url, body: init.body ? JSON.parse(String(init.body)) : undefined, key: new Headers(init.headers).get(IDEMPOTENCY_HEADER) })
    const next = answers.shift() ?? { status: 500, body: { error: { code: 'internal_error', message: 'no answer left' } } }
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof globalThis.fetch
  return { api: createApiClient({ baseUrl: '/api', fetch, company: 'DEMO', csrfToken: () => 'csrf-demo' }), calls }
}
const answer = (status: string) => ({ shipment: { id: 'sh-1', number: 'SH-DEMO-0001', status, version: 5 }, words: 'Shipment SH-DEMO-0001 is packed again.' })

describe('the record\'s undo doors: each only for its offer and its status', () => {
  it('SHIPPED: Undo shipped… when offered; never the delivered door', () => {
    expect(undoDoorsOf('SHIPPED', undo(door(true), NONE))).toEqual([{ kind: 'shipped', label: 'action.undoShipped', held: null }])
    expect(undoDoorsOf('SHIPPED', undo(NONE, NONE))).toEqual([])
    expect(undoDoorsOf('SHIPPED', undo(NONE, door(true)))).toEqual([])
  })

  it('DELIVERED: Undo delivered…; RETURNED: Undo returned… — both the delivered door; never the shipped door', () => {
    expect(undoDoorsOf('DELIVERED', undo(NONE, door(true)))).toEqual([{ kind: 'delivered', label: 'action.undoDelivered', held: null }])
    expect(undoDoorsOf('RETURNED', undo(NONE, door(true)))).toEqual([{ kind: 'delivered', label: 'action.undoReturned', held: null }])
    expect(undoDoorsOf('DELIVERED', undo(door(true), NONE))).toEqual([])
    expect(undoDoorsOf('RETURNED', undo(NONE, NONE))).toEqual([])
  })

  it('any other status, or no read (not asked, or failed): no undo door', () => {
    for (const status of ['DRAFT', 'PACKED', 'CANCELLED'] as const) expect(undoDoorsOf(status, undo(door(true), door(true)))).toEqual([])
    expect(undoDoorsOf('SHIPPED', null)).toEqual([])
    expect(undoDoorsOf('DELIVERED', undefined)).toEqual([])
    expect(['DRAFT', 'PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED'].filter((status) => undoAsked(status as never))).toEqual(['SHIPPED', 'DELIVERED', 'RETURNED'])
  })

  it('held: the act\'s own first stop in the API\'s words is the door\'s description (it stays drawn, disabled)', () => {
    const late = 'Shipment SH-DEMO-0001 left on 2026-12-03: it is taken back only on the day it left.'
    expect(undoDoorsOf('SHIPPED', undo(door(true, late), NONE))[0]?.held).toBe(late)
    const received = 'The garments of shipment SH-DEMO-0001 came back into stock: its return is not undone.'
    expect(undoDoorsOf('RETURNED', undo(NONE, door(true, received)))[0]?.held).toBe(received)
    const view = read('./record/view/ShipmentRecordView.tsx')
    expect(view).toContain('...undoDoorsOf(shipment.status, model.undo).map((door) => ({')
    expect(view).toContain("label: t(door.label), disabled: !!door.held, description: door.held ?? undefined, onSelect: () => actions?.onUndo?.(door.kind)")
  })

  it('the act\'s own words in "Do it anyway…" and the done notice, by what it undoes', () => {
    expect(undoGoKey('shipped', 'SHIPPED')).toBe('undo.go.SHIPPED')
    expect(undoGoKey('delivered', 'DELIVERED')).toBe('undo.go.DELIVERED')
    expect(undoGoKey('delivered', 'RETURNED')).toBe('undo.go.RETURNED')
    expect(undoDoneKey('shipped')).toBe('notice.shipUndone')
    expect(undoDoneKey('delivered')).toBe('notice.deliveryUndone')
  })
})

describe('the refusals: the warning opens the window; a hard stop stays the page\'s refusal in the API\'s words', () => {
  it('a 409 override/SHIP_UNDO (or override/DELIVERY_UNDO) gives the window its warnings', () => {
    const words = 'Take shipment SH-DEMO-0001 back to packed: its garments come back into finished goods and the cost of sales is reversed; the DDT stays live.'
    expect(overrideWarningsOf(new ApiError('conflict', 409, 'conflict', 'Needs a reason', 'req-1', [{ path: 'override/SHIP_UNDO', message: words }]))).toEqual([{ code: 'SHIP_UNDO', words }])
    expect(overrideWarningsOf(new ApiError('conflict', 409, 'conflict', 'Needs a reason', 'req-1', [{ path: 'override/DELIVERY_UNDO', message: 'Take shipment SH-DEMO-0001 back to shipped.' }]))?.map((warning) => warning.code)).toEqual(['DELIVERY_UNDO'])
  })

  it('a plain conflict (a hard stop: no override/ issue) gives no warnings — its words are the refusal', () => {
    const stop = 'An invoice names the DDT of shipment SH-DEMO-0001: discard the draft (or credit the invoice) first.'
    const hard = new ApiError('conflict', 409, 'conflict', stop, 'req-2', [])
    expect(overrideWarningsOf(hard)).toBeNull()
    // the record's refusal (writeProblem): the state's words with the API's own sentence, and the page reads itself again
    expect(writeProblem(hard)).toEqual({ key: 'problem.write.state', reload: true, detail: stop })
    // over the credit limit: the page's own words, never the server's English ones
    const held = (path: string) => writeProblem(new ApiError('conflict', 409, 'conflict', 'Held for credit.', 'req-4', [{ path, message: 'Held for credit.' }]))
    expect([held('credit'), held('credit/ASKED')]).toEqual([{ key: 'problem.write.credit', reload: false }, { key: 'problem.write.creditAsked', reload: false }])
    // a warning beside a hard stop's issue is no passable refusal either
    expect(overrideWarningsOf(new ApiError('conflict', 409, 'conflict', stop, 'req-3', [{ path: 'override/SHIP_UNDO', message: 'x' }, { path: 'check/SHIP_UNDO_DAY', message: stop }]))).toBeNull()
    // no answer of the API: its own words, never a stop's
    expect(overrideWarningsOf(new Error('boom'))).toBeNull()
    expect(writeProblem(new Error('boom'))).toEqual({ key: 'problem.write.internal', reload: false })
  })
})

describe('the acts on the API: sent without a reason, then again with the override — a new key for each send', () => {
  it('Undo shipped: POST …/undo-shipped { version }, then { version, override }', async () => {
    const { api, calls } = mockApi([
      { status: 409, body: { error: { code: 'conflict', message: 'Needs a reason', issues: [{ path: 'override/SHIP_UNDO', message: 'Take it back to packed.' }] } } },
      { status: 200, body: answer('PACKED') },
    ])
    const refused = await undoShipped(api, 'sh-1', 4).catch((error: unknown) => error)
    expect(overrideWarningsOf(refused)).toEqual([{ code: 'SHIP_UNDO', words: 'Take it back to packed.' }])
    const done = await undoShipped(api, 'sh-1', 4, { reason: 'Loaded on the wrong van (made-up)', codes: ['SHIP_UNDO'] })
    expect(done.shipment).toEqual({ id: 'sh-1', number: 'SH-DEMO-0001', status: 'PACKED', version: 5 })
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/shipping/shipments/sh-1/undo-shipped', body: { version: 4 } })
    expect(calls[0]!.body).not.toHaveProperty('override')
    expect(calls[1]!.body).toEqual({ version: 4, override: { reason: 'Loaded on the wrong van (made-up)', codes: ['SHIP_UNDO'] } })
    expect(calls[0]!.key).toBeTruthy()
    expect(calls[1]!.key).toBeTruthy()
    expect(calls[1]!.key).not.toBe(calls[0]!.key)
  })

  it('Undo delivered / returned: POST …/undo-delivered with the override on the resend; the read is GET …/undo', async () => {
    const { api, calls } = mockApi([
      { status: 200, body: answer('SHIPPED') },
      { status: 200, body: { shipped: { offered: false, held: null }, delivered: { offered: true, held: null } } },
    ])
    await undoDelivered(api, 'sh-1', 7, { reason: 'The carrier scanned the wrong parcel (made-up)', codes: ['DELIVERY_UNDO'] })
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/shipping/shipments/sh-1/undo-delivered', body: { version: 7, override: { reason: 'The carrier scanned the wrong parcel (made-up)', codes: ['DELIVERY_UNDO'] } } })
    expect(await readUndo(api, 'sh-1')).toEqual({ shipped: { offered: false, held: null }, delivered: { offered: true, held: null } })
    expect(calls[1]).toMatchObject({ method: 'GET', url: '/api/shipping/shipments/sh-1/undo' })
  })

  it('pins: the record and the window send the act again as itself, with the override and a new key; the record reads the doors again with its parts', () => {
    const record = read('./record/ShipmentRecord.tsx')
    expect(record).toContain('const answer = kind === \'shipped\' ? await undoShipped(api, shipmentId, version(), override, newIdempotencyKey()) : await undoDelivered(api, shipmentId, version(), override, newIdempotencyKey())')
    expect(record).toContain('{ onRefused: askOverride(t(undoGoKey(kind, current.current?.status ?? null)), (next) => undoIt(kind, next)) }')
    expect(record).toContain("setNotice({ tone: 'success', words: { key: undoDoneKey(kind), params: { number: answer.shipment.number } } })")
    expect(record).toContain('loadUndo(value) // owr-b-69')
    expect(record).toContain("onUndo: (kind) => (kind === 'shipped' && value ? leaving.takeBack({ id: value.id, number: value.number, version: version() }) : undoIt(kind))")
    const window = read('./window/ShipmentWindow.tsx')
    expect(window).toContain('void run((row) => undoDelivered(api, row.id, row.version, override, newIdempotencyKey()), s(\'notice.deliveryUndone\', { number: reads?.shipment.number ?? \'\' }), { words: s(undoGoKey(\'delivered\', reads?.shipment.status ?? null)), run: (next) => undoIt(next) })')
    expect(window).toContain('undo: shipment ? undoMayOf(shipment.status, session.permissions) : null')
    expect(window).toContain('onUndo: () => undoIt()')
  })
})

describe('the shipment window: Undo delivered… / Undo returned… beside Close', () => {
  const input = { held: false, rights: { plan: true, send: true }, toOurWarehouse: false, arrivedMay: false, deliveredMay: true, warnings: null }
  const MAY = ['shipping.view', DELIVERY_UNDO_RIGHT]

  it('its OWN right and a delivered or returned shipment: the door beside Close, by the status it undoes — not pack and send', () => {
    expect(undoMayOf('DELIVERED', MAY)).toBe('DELIVERED')
    expect(undoMayOf('RETURNED', MAY)).toBe('RETURNED')
    expect(footOf('done', { ...input, undo: 'DELIVERED' })).toEqual({ act: null, more: 'undoDelivered', planner: false })
    expect(footOf('done', { ...input, undo: 'RETURNED' })).toEqual({ act: null, more: 'undoReturned', planner: false })
    expect(footOf('done', { ...input, rights: { plan: false, send: false }, undo: 'DELIVERED' })).toEqual({ act: null, more: 'undoDelivered', planner: false })
  })

  it('the right is the domain\'s own (a module the browser does not load: pinned equal here)', async () => {
    const { SHIPPING_DELIVERY_UNDO } = await import('@nexus/factory-domain/shipping/overrides/permissions')
    expect(DELIVERY_UNDO_RIGHT).toBe(SHIPPING_DELIVERY_UNDO)
  })

  it('without the right, or another status: nothing beside Close; a shipped foot keeps its own act', () => {
    expect(undoMayOf('DELIVERED', ['shipping.view', 'shipping.manage', 'shipping.ship.undo'])).toBeNull()
    expect(undoMayOf('SHIPPED', MAY)).toBeNull()
    expect(undoMayOf('CANCELLED', MAY)).toBeNull()
    expect(footOf('done', { ...input, undo: null })).toEqual({ act: null, more: null, planner: false })
    expect(footOf('done', input)).toEqual({ act: null, more: null, planner: false })
    expect(footOf('shipped', { ...input, undo: 'DELIVERED' })).toEqual({ act: { kind: 'delivered' }, more: null, planner: false })
  })
})

describe('the words: every new key in English and Italian', () => {
  const words = (locale: string, file: string) => JSON.parse(readFileSync(new URL(`../../../../messages/${locale}/${file}.json`, import.meta.url), 'utf8')) as Record<string, Record<string, unknown>>
  it.each(['en', 'it'])('%s', (locale) => {
    const shipments = words(locale, 'shipments')
    const action = shipments.action as Record<string, string>
    for (const key of ['undoShipped', 'undoDelivered', 'undoReturned']) expect(action[key]).toMatch(/…$/)
    expect(Object.keys((shipments.undo as { go: Record<string, string> }).go)).toEqual(['SHIPPED', 'DELIVERED', 'RETURNED'])
    const notice = shipments.notice as Record<string, string>
    expect(notice.shipUndone).toContain('{number}')
    expect(notice.deliveryUndone).toContain('{number}')
    const foot = words(locale, 'shipment-window').foot as Record<string, string>
    expect(foot.undoDelivered).toMatch(/…$/)
    expect(foot.undoReturned).toMatch(/…$/)
  })
})
