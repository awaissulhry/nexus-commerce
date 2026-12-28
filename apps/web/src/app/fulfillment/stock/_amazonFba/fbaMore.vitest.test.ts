/** Stock › Amazon FBA: "Ask Amazon now", FBA vs Nexus, per centre, aged, unfulfillable — their words, and what is drawn (Node). */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AskAmazonButton, type AskAmazon } from './AskAmazon'
import { CentresSection } from './CentresViews'
import { CompareLead, Difference, Shipments, sendHref } from './CompareView'
import {
  agedWords, askHeld, bookCell, bookWords, centreWords, centresNote, compareCsv, compareEmpty, compareUrl, differenceParts, lastReadWords, nightWords, sendsWords, shipmentState, stateOptions,
  type CentresAnswer, type CompareAnswer, type CompareRow, type CompareShipment, type NightRead, type ReadNow,
} from './fbaMore'

const AT = { now: Date.parse('2026-12-28T10:00:00Z'), timeZone: 'Europe/Rome' }
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const now = (over: Partial<ReadNow> = {}): ReadNow => ({ configured: true, on: true, running: false, last: { at: '2026-12-28T09:45:00Z', byPerson: false, problem: null }, askedAt: null, askAgainAt: null, ...over })
const night = (over: Partial<NightRead> = {}): NightRead => ({ on: true, lastReadAt: '2026-12-28T05:41:00Z', problem: null, running: false, ...over })

describe('"Ask Amazon now"', () => {
  const held = (r: ReadNow | null, mayAsk = true, sending = false) => askHeld(r, { mayAsk, sending }, AT)
  it('may be pressed, or says why not: just asked, a read runs, no account, no right', () => {
    expect(held(now())).toBeNull()
    expect(held(now({ askedAt: '2026-12-28T09:50:00Z', askAgainAt: '2026-12-28T10:05:00Z' }))).toBe('Amazon was asked at 10:50. You can ask again from 11:05.')
    expect(held(now({ running: true }))).toBe('Nexus is asking Amazon right now.')
    expect(held(now({ configured: false }))).toMatch(/No Amazon account/)
    expect(held(now(), false)).toMatch(/Adjust inventory permission/)
  })
  it('the line says when Amazon was last read, by whom, and when that brought nothing', () => {
    expect(lastReadWords(now(), AT)).toBe('Read from Amazon today 10:45')
    expect(lastReadWords(now({ last: { at: '2026-12-28T09:45:00Z', byPerson: true, problem: null } }), AT)).toBe('Read from Amazon today 10:45, asked by a person')
    expect(lastReadWords(now({ last: { at: '2026-12-28T09:45:00Z', byPerson: false, problem: 'Amazon did not answer.' } }), AT)).toBe('The last read today 10:45 brought nothing: Amazon did not answer')
    expect(lastReadWords(now({ last: null }), AT)).toBeNull()
  })
  it('the button is held with its reason, never plain disabled', () => {
    const ask: AskAmazon = { read: now({ running: true }), sending: false, failed: null, ask: async () => undefined }
    const out = html(createElement(AskAmazonButton, { ask, mayAsk: true }))
    expect(out).toContain('aria-disabled="true"')
    expect(out).toContain('aria-description="Nexus is asking Amazon right now."')
  })
})

describe('a nightly read, in one sentence', () => {
  it('off, off with old rows, on, never, failed', () => {
    const w = (r: Partial<NightRead>, has = false) => nightWords(night(r), 'The book', has, AT)
    expect(w({ on: false, lastReadAt: null })).toBe('The book is not read: the nightly read is off on the server.')
    expect(w({ on: false }, true)).toBe('The book: as it was today 06:41. The nightly read is off on the server.')
    expect(w({}, true)).toBe('The book, read today 06:41')
    expect(w({ lastReadAt: null })).toBe('The book comes with the first nightly read.')
    expect(w({ lastReadAt: null, problem: { at: '2026-12-28T05:40:00Z', words: 'FATAL' } })).toBe('Amazon did not give it today 06:40: FATAL')
  })
})

const ship = (over: Partial<CompareShipment> = {}): CompareShipment => ({ id: 's1', planId: 'plan1', number: 'FBA15A', centre: 'MXP5', sent: 10, expected: 10, received: 7, closed: true, claim: null, ...over })
const row = (over: Partial<CompareRow> = {}): CompareRow => ({ productId: 'p', sku: 'BAG-1', name: 'Tank bag', variant: 'Green', imageUrl: null, sent: 14, expected: 14, received: 11, missing: 3, counting: 0, more: 0, shipments: [ship()], book: null, ...over })
const answer = (over: Partial<CompareAnswer> = {}): CompareAnswer => ({ sends: { days: 365, skus: 4, shipments: 2, notRead: 1 }, book: { ...night(), from: '2026-11-01', to: '2026-12-26' }, counts: { missing: 1, counting: 0, more: 0, book: 0 }, rows: [row()], total: 1, page: 1, pageSize: 50, ...over })

describe('FBA vs Nexus', () => {
  it('says what was compared, and how Amazon’s own book stands; off, our own sends still answer', () => {
    expect(sendsWords(answer())).toBe('Compared: 2 shipments of the last 365 days with 4 SKUs. Amazon has not counted 1 more shipment.')
    expect(bookWords(answer(), AT)).toBe('Amazon’s own book of lost and found pieces, read today 06:41. It covers Sun 1 Nov to Sat 26 Dec.')
    const off = answer({ book: { ...night({ on: false, lastReadAt: null }), from: null, to: null } })
    expect(bookWords(off, AT)).toBe('Amazon’s own book of lost and found pieces is not read: the nightly read is off on the server.')
    expect(html(createElement(CompareLead, { answer: off }))).toContain('Compared: 2 shipments')
  })
  it('the difference, the claim and the book in words', () => {
    expect(differenceParts(row({ counting: 2, more: 1 })).map((p) => p.words)).toEqual(['3 missing', '2 still counting', '1 more'])
    expect(html(createElement(Difference, { data: row({ counting: 2, more: 1 }) }))).toMatch(/3 missing[^]*2 still counting · 1 more/)
    expect(shipmentState(ship())).toBe('Amazon has closed it, no claim made')
    expect(shipmentState(ship({ claim: { status: 'READY', words: 'Ready to file' } }))).toBe('Claim: ready to file')
    expect(shipmentState(ship({ closed: false }))).toBe('Amazon still counts')
    expect(bookCell({ lost: 3, found: 1, damaged: 2, disposed: 0, noReason: -1 })).toBe('lost 3, found 1, damaged 2, −1 without a reason')
    expect(bookCell(null)).toBeNull()
  })
  it('a shipment leads to its send; more than one stand behind "+1 more"', () => {
    const out = html(createElement(Shipments, { list: [ship(), ship({ id: 's2', number: 'FBA15B', planId: null })] }))
    expect(out).toContain(`href="${sendHref('plan1').replace(/&/g, '&amp;')}"`)
    expect(out).toContain('FBA15A · MXP5 · 7 of 10')
    expect(out).toContain('+1 more')
  })
  it('the server filters and pages; the CSV holds the rows of the page', () => {
    expect(compareUrl({ q: 'bag', state: 'missing', page: 2, pageSize: 25 })).toBe('/api/stock/fba-compare?q=bag&state=missing&page=2&pageSize=25')
    expect(stateOptions(answer().counts)[1]).toEqual({ value: 'missing', label: 'Missing', count: 1 })
    expect(compareCsv().map((c) => c.value(row()))).toEqual(['BAG-1', 'Tank bag', 'Green', 14, 14, 11, 3, 0, 0, 'FBA15A · MXP5 · 7 of 10, Amazon has closed it, no claim made', ''])
    expect(compareEmpty(answer(), { q: '', state: null }).title).toBe('No difference')
    expect(compareEmpty(answer({ sends: { days: 365, skus: 0, shipments: 0, notRead: 0 } }), { q: '', state: null }).title).toBe('Nothing to compare')
  })
})

describe('per centre, aged, unfulfillable', () => {
  const piece = { sku: 'BAG-1', productId: 'p', name: 'Tank bag', variant: null, imageUrl: null }
  const a = (over: Partial<CentresAnswer> = {}): CentresAnswer => ({
    read: night(), day: '2026-12-27', centres: [{ centre: 'MXP5', skus: 2, sellable: 10, cannotSell: 2, inTransit: 1 }], cannotSell: [{ ...piece, centre: 'MXP5', condition: 'Damaged by a buyer', pieces: 2 }],
    agedAt: '2026-12-28T05:41:00Z', aged: [{ ...piece, marketplaceId: 'APJ6JRA9NG5V4', days181to270: 2, days271to365: 0, days365plus: 3 }], ...over,
  })
  const draw = (part: 'centres' | 'aged' | 'unfulfillable', x: CentresAnswer) => html(createElement(CentresSection, { part, answer: x, hrefOf: (sku) => `/p/${sku}` }))
  it('the lists with their day', () => {
    expect(centreWords(a().centres[0]!)).toBe('10 to sell · 2 cannot be sold · 1 between centres')
    expect(agedWords(a().aged[0]!)).toBe('181–270 days: 2 · over a year: 3')
    expect(centresNote(a(), 'centres', AT)).toBe('Where our pieces lie at Amazon, at the end of Sun 27 Dec.')
    expect(draw('centres', a())).toMatch(/MXP5[^]*10 to sell/)
    expect(draw('unfulfillable', a())).toMatch(/Damaged by a buyer · MXP5[^]*>2</)
    expect(draw('aged', a())).toMatch(/Amazon IT[^]*over a year: 3/)
  })
  it('off: one sentence and no number, never "coming later"', () => {
    const off = a({ read: night({ on: false, lastReadAt: null }), day: null, centres: [], cannotSell: [], agedAt: null, aged: [] })
    for (const part of ['centres', 'aged', 'unfulfillable'] as const) {
      const out = draw(part, off)
      expect(out).toContain('the nightly read is off on the server.')
      expect(out).not.toMatch(/later|not connected|No piece/i)
    }
  })
})
