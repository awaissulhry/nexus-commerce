/** FBA v3 X07 — the urgent tag, its tooltip, the order, the chip, the Late tile and the supply-off words. */
import { describe, expect, it } from 'vitest'
import {
  compareUrgent, lateSubWords, urgentChipLabel, urgentReadOf, urgentReadWords, urgentSkusOf, urgentTag, urgentTitle, type UrgentSkus,
} from './urgentModel'

const OUT3: UrgentSkus = {
  out: 3, critical: 0,
  skus: [
    { productId: 'p1', sku: 'XAVIA-GLV-RED-L', level: 'OUT' },
    { productId: 'p2', sku: 'XAVIA-GLV-RED-M', level: 'OUT' },
    { productId: 'p3', sku: 'XAVIA-GLV-RED-S', level: 'OUT' },
  ],
}
const CRIT1: UrgentSkus = { out: 0, critical: 1, skus: [{ productId: 'p9', sku: 'GALE-GLV-BLK-M', level: 'CRITICAL' }] }
const CALM: UrgentSkus = { out: 0, critical: 0, skus: [] }

describe('urgent tag (board X07)', () => {
  it('"Urgent · 3 SKUs out" in red when a line SKU is Out; "1 critical" in amber when only Critical; nothing when calm', () => {
    expect(urgentTag(OUT3)).toMatchObject({ words: 'Urgent · 3 SKUs out', tone: 'danger' })
    expect(urgentTag({ ...CRIT1, out: 1, skus: [{ productId: 'p1', sku: 'A', level: 'OUT' }, ...CRIT1.skus] })).toMatchObject({ words: 'Urgent · 1 SKU out', tone: 'danger' })
    expect(urgentTag(CRIT1)).toMatchObject({ words: '1 critical', tone: 'warning' })
    expect(urgentTag(CALM)).toBeNull()
    expect(urgentTag(null)).toBeNull()
    expect(urgentTag(undefined)).toBeNull()
  })

  it('the tooltip names each SKU and its status (the ladder words)', () => {
    expect(urgentTitle(OUT3)).toBe('Supply status: XAVIA-GLV-RED-L Out, XAVIA-GLV-RED-M Out, XAVIA-GLV-RED-S Out')
    expect(urgentTag(CRIT1)?.title).toBe('Supply status: GALE-GLV-BLK-M Critical')
    expect(urgentTitle({ out: 2, critical: 0, skus: [{ productId: 'p1', sku: 'A', level: 'OUT' }] })).toBe('Supply status: A Out, 1 more')
  })

  it('reads the server row checked: broken or null → no tag, never a made-up 0', () => {
    expect(urgentSkusOf(OUT3)).toEqual(OUT3)
    expect(urgentSkusOf(null)).toBeNull()
    expect(urgentSkusOf({ out: -1, critical: 0, skus: [] })).toBeNull()
    expect(urgentSkusOf({ out: 1, critical: 0 })).toBeNull()
    expect(urgentSkusOf({ out: 1, critical: 0, skus: [{ sku: 'A', productId: 'p', level: 'LOW' }, null] })).toEqual({ out: 1, critical: 0, skus: [] })
  })
})

describe('urgent order, chip, Late tile', () => {
  it('more Out first, then more Critical; calm shipments keep their order (0)', () => {
    const list = [CALM, CRIT1, null, OUT3, { out: 1, critical: 2, skus: [] }]
    expect([...list].sort(compareUrgent)).toEqual([OUT3, { out: 1, critical: 2, skus: [] }, CRIT1, CALM, null])
    expect(compareUrgent(CALM, null)).toBe(0)
  })

  it('the chip says "Urgent 2"; "Urgent" while the count is unknown', () => {
    expect(urgentChipLabel(2)).toBe('Urgent 2')
    expect(urgentChipLabel(0)).toBe('Urgent 0')
    expect(urgentChipLabel(null)).toBe('Urgent')
  })

  it('the Late tile names the urgent ones: "oldest 5 d · 1 urgent"; null (supply off) or 0 says nothing', () => {
    expect(lateSubWords({ count: 2, oldestDays: 5 }, 1)).toBe('oldest 5 d · 1 urgent')
    expect(lateSubWords({ count: 2, oldestDays: 5 }, 0)).toBe('oldest 5 d')
    expect(lateSubWords({ count: 2, oldestDays: 5 }, null)).toBe('oldest 5 d')
    expect(lateSubWords({ count: 2, oldestDays: null }, 2)).toBe('2 urgent')
    expect(lateSubWords({ count: 0, oldestDays: null }, 0)).toBeUndefined()
  })
})

describe('supply status off or failed (urgentRead)', () => {
  it('shows the server\'s words; a read answer has none', () => {
    const off = urgentReadOf({ urgentRead: { state: 'OFF', words: 'The supply status is switched off on this server.' } })
    expect(off).toEqual({ state: 'OFF', words: 'The supply status is switched off on this server.' })
    expect(urgentReadWords(off!)).toBe('Urgent tags, the Urgent filter and the urgent sort are off: The supply status is switched off on this server.')
    expect(urgentReadOf({ urgentRead: { state: 'FAILED', words: '' } })).toEqual({ state: 'FAILED', words: 'The supply status could not be read.' })
    expect(urgentReadOf({ urgentRead: null })).toBeNull()
    expect(urgentReadOf({ urgentRead: { state: 'MAYBE' } })).toBeNull()
    expect(urgentReadOf(null)).toBeNull()
  })
})
