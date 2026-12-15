/** ISR v2 IN-3 — Inbound › Arrivals extras (boards I06 Trash, I08 States, I40 / I40b phone). */
import { describe, expect, it } from 'vitest'
import { arrivalsApiQuery, parseArrivalsParams } from '../_lib/inboundParams'
import {
  ARRIVALS_CARD_SORTS, PURGE_WORD, arrivalsSortOf, binAnswerOf, cardSortOf, filteredWords, isNoAccess, moreCardsWords, purgeBlock,
  purgeKeptWords, readErrorOf, refusedSentence, trashedWords,
} from './arrivalsExtras'
import { emptyWords, type ArrivalLine, type ArrivalRow } from './arrivalsModel'

const NOW = Date.parse('2026-12-14T09:42:00Z')
const line = (sku: string, expected: number, over: Partial<ArrivalLine> = {}): ArrivalLine => ({
  id: `l-${sku}`, sku, quantityExpected: expected, quantityReceived: 0, ...over,
})
const row = (over: Partial<ArrivalRow> = {}): ArrivalRow => ({
  id: 'ship_0399', type: 'SUPPLIER', status: 'SUBMITTED', reference: null, expectedAt: null, updatedAt: '2026-12-10T10:00:00Z',
  warehouse: { code: 'IT-MAIN', name: 'Main' },
  purchaseOrder: { poNumber: 'PO-2026-0399', supplierId: 's1', supplier: { id: 's1', name: 'Dongguan Riders Gear Co.' } },
  items: [line('GALE-JKT-BLK-L', 90)],
  flags: { openProblems: 0, qcUnits: 0 },
  _count: { attachments: 0, discrepancies: 0 },
  ...over,
})

describe('a failed read (I08)', () => {
  it('words the status as Outbound does, and knows no permission', () => {
    expect(readErrorOf(null)).toBeNull()
    expect(readErrorOf('HTTP 503')).toEqual({ status: 503, words: 'Nexus answered 503.' })
    expect(readErrorOf('Failed to fetch')).toEqual({ status: null, words: 'Nexus did not answer.' })
    expect(isNoAccess(readErrorOf('HTTP 403'))).toBe(true)
    expect(isNoAccess(readErrorOf('HTTP 500'))).toBe(false)
  })
})

describe('the empty states (I08)', () => {
  it('Expected and Receiving say the board words; Trash its own', () => {
    const q = (s: string) => parseArrivalsParams(s)
    expect(emptyWords(q(''), false).title).toBe('Nothing expected right now')
    expect(emptyWords(q(''), false).hint).toBe('A purchase order shows here as soon as it is sent. Shipments without a PO: New inbound.')
    expect(emptyWords(q('stage=receiving'), false).title).toBe('Nothing is being counted')
    expect(emptyWords(q('trash=1'), false).title).toBe('Trash is empty')
  })
  it('filtered: names where and what is on', () => {
    expect(filteredWords(parseArrivalsParams('q=AIREON-HLM-BLK-62&type=MANUFACTURING'))).toBe('Nothing in Expected matches "AIREON-HLM-BLK-62" with Type: Manufacturing.')
    const names = { warehouses: new Map([['w1', 'IT-OVF']]) }
    expect(filteredWords(parseArrivalsParams('stage=receiving&warehouse=w1'), names)).toBe('Nothing in Receiving matches Warehouse: IT-OVF.')
    expect(filteredWords(parseArrivalsParams('trash=1&q=x'))).toBe('Nothing in the trash matches "x".')
  })
})

describe('Trash (I06)', () => {
  it('holds every binned shipment, whatever the stage or Late', () => {
    const q = new URLSearchParams(arrivalsApiQuery(parseArrivalsParams('stage=receiving&late=1&trash=1')))
    expect(q.get('deleted')).toBe('true')
    expect(q.has('status')).toBe(false)
    expect(q.has('eta')).toBe(false)
  })
  it('the When cell says the day it was trashed', () => {
    expect(trashedWords({ deletedAt: '2026-12-10T10:00:00Z' }, NOW)).toBe('Trashed 10 Dec')
    expect(trashedWords({ deletedAt: null }, NOW)).toBe('In trash')
  })
  it('Delete permanently is held for a shipment that received stock', () => {
    expect(purgeBlock(row())).toBeNull()
    expect(purgeBlock(row({ items: [line('A', 40, { quantityReceived: 12 })] }))).toBe('PO-2026-0399 received 12 units: it keeps its record. Restore it and close it short instead.')
  })
  it('reads the bin answers, the kept shipments included', () => {
    expect(binAnswerOf({ ok: true, changed: 1, skipped: 1, refused: [{ id: 'a', reference: 'DRG-INV-1', code: 'HAS_RECEIPTS' }] }))
      .toEqual({ changed: 1, skipped: 1, refused: [{ id: 'a', reference: 'DRG-INV-1' }] })
    expect(binAnswerOf({ ok: true, purged: 2, skipped: 0 })).toEqual({ changed: 2, skipped: 0, refused: [] })
    expect(binAnswerOf(null)).toEqual({ changed: 0, skipped: 0, refused: [] })
  })
  it('a shipment kept meanwhile is said in one banner, never hidden in a success toast', () => {
    const names = new Map([['a', 'PO-2026-0402']])
    expect(refusedSentence([], 2, names)).toBeNull()
    expect(refusedSentence([{ id: 'a', reference: null }], 1, names)).toBe('PO-2026-0402 received stock meanwhile, so it was not moved to trash. The other 1 moved to trash.')
    // IB-8: the server names who received the newest units and when.
    const kept = binAnswerOf({ changed: 0, refused: [{ id: 'a', reference: 'PO-2026-0402', code: 'HAS_RECEIPTS', receivedByName: 'Giulia R.', receivedAt: '2026-12-14T09:40:00Z' }] }).refused
    expect(kept).toEqual([{ id: 'a', reference: 'PO-2026-0402', receivedByName: 'Giulia R.', receivedAt: '2026-12-14T09:40:00Z' }])
    expect(refusedSentence(kept, 0, new Map(), NOW)).toMatch(/^PO-2026-0402 received stock meanwhile \(by Giulia R\. today \d\d:\d\d\), so it was not moved to trash\.$/)
    expect(purgeKeptWords(2, { changed: 2, skipped: 0, refused: [] })).toBeNull()
    expect(purgeKeptWords(3, { changed: 1, skipped: 2, refused: [] })).toBe('2 shipments kept: they received stock or left the trash meanwhile.')
    expect(PURGE_WORD).toBe('DELETE')
  })
})

describe('the phone cards (I40 / I40b)', () => {
  it('the cards sort is the page sort', () => {
    for (const c of ARRIVALS_CARD_SORTS) expect(arrivalsSortOf(cardSortOf(c.value))).toBe(c.value)
    expect(arrivalsSortOf(null)).toBe('eta')
  })
  it('five cards, then the rest of the page', () => {
    expect(moreCardsWords(4, 4)).toBeNull()
    expect(moreCardsWords(12, 5)).toBe('Show 7 more')
  })
})
