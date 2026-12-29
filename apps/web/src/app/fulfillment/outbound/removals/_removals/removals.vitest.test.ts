/**
 * Outbound › Removals, the page: its words, its address, its CSV, and the drawn cells and window (Node, no DOM). It reads; the one
 * thing it can write is a draft in Inbound, and nothing of it ever asks Amazon to take pieces out.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { toCsv } from '@/design-system/grid'
import {
  MADE_THERE, emptyWords, listUrl, notExpected, otherKindsWords, parcelCell, parcelSkus, parcelWords, parseRemovals, problemWords, readExpect, readWords, receivedWords, removalsCsv, removalsSearch, trackingHref,
  type Removal, type RemovalParcel, type RemovalsRead,
} from './removalsModel'
import { RemovalsLead } from './RemovalsScreen'
import { ParcelPart, RemovalBody, arrivalHref } from './RemovalWindow'
import { ParcelsCell, StateCell } from './removalsColumns'

const NOW = Date.parse('2026-12-28T09:00:00Z')
const AT = { now: NOW, timeZone: 'Europe/Rome' }
const parcel = (over: Partial<RemovalParcel> = {}): RemovalParcel => ({ id: 'p1', carrier: 'UPS_GROUND', tracking: '1ZTEST0001', shippedAt: '2026-12-18T09:00:00Z', pieces: 3, lines: [{ sku: 'BAG-1', condition: 'SELLABLE', qty: 2 }, { sku: 'BAG-1', condition: 'UNSELLABLE', qty: 1 }], arrival: null, ...over })
const removal = (over: Partial<Removal> = {}): Removal => ({
  id: 'r1', orderId: 'RM-1', type: 'RETURN', status: 'IN_PROGRESS', statusWords: 'In progress', askedAt: '2026-12-03T09:00:00Z', readAt: '2026-12-28T01:25:00Z', account: null,
  total: { asked: 4, shipped: 3, disposed: 0, cancelled: 1, inProcess: 0 }, received: 2,
  lines: [{ sku: 'BAG-1', fnsku: 'X1', productId: 'a', productSku: 'BAG-1', name: 'Tank bag', imageUrl: null, variant: 'Green', asked: 4, sellable: 3, unsellable: 1, shipped: 3, disposed: 0, cancelled: 1, inProcess: 0 }],
  parcels: [parcel()], ...over,
})
const read = (over: Partial<RemovalsRead> = {}): RemovalsRead => ({ on: true, lastReadAt: '2026-12-28T01:26:00Z', problem: null, running: false, otherKinds: [], ...over })
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)

describe('how the list stands, in one sentence', () => {
  const words = (r: Partial<RemovalsRead>, connected = true) => readWords({ read: read(r), connected }, AT)
  it('on, off, never read, not known, no account', () => {
    expect(words({})).toBe('Read from Amazon today 02:26 · every night.')
    expect(words({ on: false, lastReadAt: null })).toBe('Nexus does not read removals from Amazon: the nightly read is off on the server.')
    expect(words({ on: false })).toBe('The nightly read is off: the list is as Amazon gave it today 02:26.')
    expect(words({ lastReadAt: null })).toBe('Nexus reads this list from Amazon every night. The first one is not here yet.')
    expect(words({ on: null, lastReadAt: null })).toBe('This list was never read from Amazon.')
    expect(words({ on: null })).toBe('Read from Amazon today 02:26.')
    expect(words({ lastReadAt: null }, false)).toBe('No Amazon account is connected, so there is nothing to read.')
  })
  it('a night that failed, and removals of another kind, are told', () => {
    expect(problemWords(read({ problem: { at: '2026-12-28T01:25:00Z', words: 'FATAL' } }), AT)).toEqual({ title: 'Amazon did not give the whole list today 02:25', text: 'You see what came before. Nexus asks again tonight. Amazon’s answer: FATAL' })
    expect(otherKindsWords([{ word: 'Liquidations', orders: 2 }])).toBe('Amazon also lists 2 removals of another kind (Liquidations). They are only in Seller Central.')
  })
  it('off: one line and the way in, no wall of locked buttons', () => {
    const out = html(createElement(RemovalsLead, { answer: { connected: true, read: read({ on: false, lastReadAt: null }) } }))
    expect(out).toContain('the nightly read is off on the server.')
    expect(out).toContain(MADE_THERE.replace(/“/g, '“'))
    expect(out).not.toMatch(/aria-disabled|Coming later/)
    expect(emptyWords({ connected: true, read: read({ on: false, lastReadAt: null }), counts: { open: 0, done: 0 } }, parseRemovals(''))).toEqual({ title: 'No removals to show', text: 'You find them in Seller Central.' })
  })
})

describe('the address', () => {
  it('holds the tab, the filters, the page and the window; the read never asks for the window', () => {
    const s = parseRemovals('view=done&q=bag&type=dispose&arrive=1&page=2&pageSize=25&removal=r1&order=o1')
    expect(s).toEqual({ view: 'done', q: 'bag', type: 'DISPOSE', arrive: true, page: 2, pageSize: 25, removal: 'r1' })
    expect(removalsSearch(s, 'order=o1')).toBe('?order=o1&view=done&q=bag&type=DISPOSE&arrive=1&page=2&pageSize=25&removal=r1')
    expect(listUrl(s)).toBe('/api/fulfillment/fba/removals?view=done&q=bag&type=DISPOSE&arrive=1&page=2&pageSize=25')
    expect(removalsSearch(parseRemovals('view=x&type=x&page=-1&pageSize=7'))).toBe('')
  })
})

describe('a row', () => {
  it('parcels: what waits stands there; a disposal has none', () => {
    expect(parcelCell(removal())).toEqual({ words: '1 parcel', sub: 'not in Inbound', todo: true })
    expect(parcelCell(removal({ parcels: [parcel(), parcel({ id: 'p2' }), parcel({ id: 'p3', arrival: { id: 'i', status: 'DRAFT', expected: 3, received: 0 } })] }))).toEqual({ words: '3 parcels', sub: '2 not in Inbound', todo: true })
    expect(parcelCell(removal({ parcels: [] }))).toMatchObject({ words: 'None yet' })
    expect(parcelCell(removal({ type: 'DISPOSE' }))).toMatchObject({ words: '—', todo: false })
    expect(notExpected(removal({ type: 'DISPOSE' }))).toBe(0)
  })
  it('received by us is a part of what Amazon shipped', () => {
    expect(receivedWords(removal())).toBe('2 of 3')
    expect(receivedWords(removal({ type: 'DISPOSE' }))).toBe('—')
  })
  it('a parcel: its words, and the page of a carrier Nexus knows', () => {
    expect(parcelWords(parcel(), AT)).toBe('3 pieces · shipped Fri 18 Dec')
    expect(parcelSkus({ lines: [...parcel().lines, { sku: 'CAP-2', condition: 'SELLABLE', qty: 1 }] })).toBe('BAG-1 × 3 (1 not sellable), CAP-2 × 1')
    expect(trackingHref(parcel())).toBe('https://www.ups.com/track?tracknum=1ZTEST0001')
    expect(trackingHref(parcel({ carrier: 'AMZN_EU' }))).toBeNull()
  })
  it('the cells: the state is Amazon’s word, what waits is marked', () => {
    expect(html(createElement(StateCell, { data: removal({ statusWords: 'On hold', status: 'SENT' }) }))).toMatch(/On hold[^]*Back to us/)
    expect(html(createElement(ParcelsCell, { data: removal() }))).toMatch(/1 parcel[^]*not in Inbound/)
  })
})

describe('the window', () => {
  const body = (r: Removal) => html(createElement(RemovalBody, { removal: r, busy: null, onExpect: () => undefined }))
  it('pieces per SKU and the parcel with its one press; the fee only when the answer has it', () => {
    const out = body(removal())
    expect(out).toContain('1 of them not sellable')
    expect(out).toContain('Expect it in Inbound')
    expect(out).toContain('stock only when somebody receives them in Inbound')
    expect(out).not.toContain('Fee')
    expect(body(removal({ fee: { cents: 160, currency: 'EUR' } }))).toContain('€1.60')
    expect(body(removal({ type: 'DISPOSE', parcels: [] }))).not.toContain('Parcels')
  })
  it('a parcel that Inbound expects leads there; a press that runs holds the others', () => {
    const at = html(createElement(ParcelPart, { parcel: parcel({ arrival: { id: 'in-1', status: 'DRAFT', expected: 3, received: 2 } }), busy: null, onExpect: () => undefined }))
    expect(at).toContain('2 of 3 received')
    expect(arrivalHref('in-1')).toBe('/fulfillment/inbound?shipment=in-1')
    expect(at).not.toContain('Expect it in Inbound')
    expect(html(createElement(ParcelPart, { parcel: parcel(), busy: 'p2', onExpect: () => undefined }))).toContain('aria-disabled="true"')
    expect(readExpect({ shipmentId: 'x', made: true })).toEqual({ shipmentId: 'x', made: true })
    expect(readExpect({ error: 'no' })).toBeNull()
  })
})

describe('the CSV and the rule of the page', () => {
  it('holds the rows of the page; no fee and no account unless they are there', () => {
    const rows = [removal(), removal({ id: 'r2', orderId: 'RM-2', type: 'DISPOSE', parcels: [], received: 0 })]
    const lines = toCsv(rows, removalsCsv(rows, AT)).replace(/^\uFEFF/, '').trim().split(/\r?\n/)
    expect(lines[0]).toBe('Removal,Asked for on,What,State,SKUs,Asked,Shipped,Disposed of,Cancelled,Parcels,Received by us')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain('UPS_GROUND 1ZTEST0001')
    expect(removalsCsv([removal({ fee: null, account: 'Shop 2' })]).map((c) => c.header)).toEqual(expect.arrayContaining(['Account', 'Fee', 'Currency']))
  })
  it('no file of the page asks Amazon to take pieces out: the one address it writes to is Inbound’s draft', () => {
    const files = readdirSync(__dirname).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'))
    const text = files.map((f) => readFileSync(join(__dirname, f), 'utf8')).join('\n')
    expect(text.match(/method: 'POST'/g)).toHaveLength(1)
    expect(text).toMatch(/removals\/parcels\/[^\n]*\/expect`, \{ method: 'POST'/)
    expect(text).not.toMatch(/Coming later|CREATE_REMOVAL|buildFbaRemovalFlatFile/)
  })
})
