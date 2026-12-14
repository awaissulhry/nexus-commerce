/** Outbound v2 — a bulk result's words (boards O02d, O19b). */
import { describe, expect, it } from 'vitest'
import { bulkResultLine, bulkResultWords, failedIds, type BulkResultRow } from './bulkResult'

const rows: BulkResultRow[] = [
  { id: 's1', label: '402-6630112-7781045', ok: true, detail: 'DHL Paket · €6.20' },
  { id: 's2', label: '171-2210443-1180212', ok: false, detail: 'DHL Paket', reason: 'Shipment already exists' },
]

describe('bulk result words', () => {
  it('"<done> of <total> <noun> <verb>[ · spent]"', () => {
    expect(bulkResultWords(1, 2, { one: 'label', other: 'labels' }, 'bought', '€6.20')).toBe('1 of 2 labels bought · €6.20')
    expect(bulkResultWords(61, 64, { one: 'shipment', other: 'shipments' }, 'were created')).toBe('61 of 64 shipments were created')
    expect(bulkResultWords(1, 1, { one: 'label', other: 'labels' }, 'bought', null)).toBe('1 of 1 label bought')
  })
  it('Retry sends only the failed ids', () => {
    expect(failedIds(rows)).toEqual(['s2'])
    expect(failedIds([])).toEqual([])
  })
  it('a row line names the reason only when it failed', () => {
    expect(bulkResultLine(rows[0])).toBe('402-6630112-7781045 · DHL Paket · €6.20')
    expect(bulkResultLine(rows[1])).toBe('171-2210443-1180212 · DHL Paket · Shipment already exists')
  })
})
