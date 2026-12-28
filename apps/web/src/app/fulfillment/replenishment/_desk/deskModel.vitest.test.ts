/**
 * FBA v3 FW-3 — the Supply desk's pure logic (boards X19, X20): the address, the reads, the At-risk words, the Where
 * chips, the cards by the page that acts, a row's words and the CSV.
 */
import { describe, expect, it } from 'vitest'
import type { SupplyLaneStatus, SupplyStatus } from '@nexus/shared/supply-status'
import {
  DEFAULT_DESK, DESK_COUNT_URL, actsInOptions, actsInWords, addressHasDeskKeys, brandOptions, amazonCoverWords, atRiskCount, atRiskSummary, deskAddress, deskCsv,
  deskListUrl, deskQuery, hasFilters, ownCoverWords, pageCards, pageCardsLine, whereChips, whereCountsOf, sendPress, shownSize, worstSize, worstWords,
} from './deskModel'

const lane = (over: Partial<SupplyLaneStatus> = {}): SupplyLaneStatus => ({
  lane: 'OWN', level: 'CRITICAL', rule: 'cover 4 d ≤ ½ lead time 9 d', basis: 'COVER', units: 12, coverDays: 4, leadTimeDays: 9, speed: 3, ...over,
})

const status = (over: Partial<SupplyStatus> = {}): SupplyStatus => ({
  productId: 'p1', sku: 'GALE-JKT-BLK-M', name: 'GALE jacket black M', level: 'CRITICAL', rule: 'cover 4 d ≤ ½ lead time 9 d',
  where: { which: 'OWN', own: lane(), fba: null },
  coverDays: { own: 4, fba: null },
  next: { words: 'Draft PO · 120', page: 'replenishment', href: '/fulfillment/replenishment?sku=GALE-JKT-BLK-M', waits: false, late: false },
  pipeline: {
    po: { onOrderUnits: 0, draftUnits: 0, first: null },
    inbound: { units: 0, first: null },
    fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null },
  },
  ads: null,
  ...over,
})

describe('the address', () => {
  it('reads the defaults from an empty address and writes nothing for them', () => {
    expect(deskAddress('')).toEqual(DEFAULT_DESK)
    expect(deskQuery(DEFAULT_DESK)).toBe('')
  })

  it('keeps only at-risk levels, a known lane, a known sort and a page size it offers', () => {
    expect(deskAddress('level=low,ok,OUT&where=fba&sort=cover&page=3&pageSize=100&q=gale')).toEqual({
      levels: ['OUT', 'LOW'], where: 'FBA', actsIn: [], brands: [], q: 'gale', sort: 'cover', page: 3, pageSize: 100,
    })
    expect(deskAddress('where=MARS&sort=price&page=-2&pageSize=7')).toEqual(DEFAULT_DESK)
  })

  it('round-trips', () => {
    const s = { levels: ['CRITICAL' as const], where: 'BOTH' as const, actsIn: ['inbound' as const, 'outbound' as const], brands: ['Gale, Sons & Co', ''], q: 'xavia', sort: 'sku' as const, page: 2, pageSize: 25 }
    expect(deskAddress(deskQuery(s))).toEqual(s)
  })

  it('knows when a link names its own filters (they win over the saved default view)', () => {
    expect(addressHasDeskKeys('sku=ABC&tab=overview')).toBe(false)
    expect(addressHasDeskKeys('where=OWN')).toBe(true)
    expect(hasFilters(DEFAULT_DESK)).toBe(false)
    expect(hasFilters({ ...DEFAULT_DESK, q: 'x' })).toBe(true)
  })
})

describe('the reads', () => {
  it('lists the three at-risk levels unless some are pressed, with the sort and the page', () => {
    expect(deskListUrl(DEFAULT_DESK)).toBe('/api/fulfillment/supply?level=OUT%2CCRITICAL%2CLOW&brands=1&sort=level&page=1&pageSize=50')
    expect(deskListUrl({ ...DEFAULT_DESK, levels: ['LOW', 'OUT'], where: 'OWN', q: ' gale ', page: 2 }))
      .toBe('/api/fulfillment/supply?level=OUT%2CLOW&where=OWN&brands=1&q=gale&sort=level&page=2&pageSize=50')
  })

  it('Acts in and Brand go to the server (the list is paged there) and count as filters; a name may hold a comma', () => {
    const s = { ...DEFAULT_DESK, actsIn: ['inbound' as const], brands: ['Gale, Sons', ''] }
    const sent = new URL(deskListUrl(s), 'http://x').searchParams
    expect([sent.get('actsIn'), sent.getAll('brand')]).toEqual(['inbound', ['Gale, Sons', '']])
    expect(hasFilters({ ...DEFAULT_DESK, actsIn: ['stock'] })).toBe(true)
    expect(hasFilters({ ...DEFAULT_DESK, brands: [''] })).toBe(true)
    expect(addressHasDeskKeys('acts=stock')).toBe(true)
    expect(deskAddress('acts=mars,Stock&brand=A&brand=A').actsIn).toEqual(['stock'])
    expect(deskAddress('acts=mars,Stock&brand=A&brand=A').brands).toEqual(['A'])
  })

  it('the choices: each page with the count of its card; the brands at risk, and a chosen one that has none now', () => {
    const cards = pageCards({ countsByPage: { replenishment: 12, inbound: 5, stock: 2, outbound: 6 } })
    expect(actsInOptions(cards)[3]).toEqual({ value: 'outbound', label: 'Outbound › FBA', count: 6 })
    expect(brandOptions([{ name: 'Gale', count: 3 }, { name: '', count: 1 }], ['Norte'])).toEqual([
      { value: 'Gale', label: 'Gale', count: 3 }, { value: '', label: 'No brand', count: 1 }, { value: 'Norte', label: 'Norte', count: 0 },
    ])
    expect(brandOptions(undefined, ['Norte']), 'not read yet: no number').toEqual([{ value: 'Norte', label: 'Norte' }])
  })

  it('the menu count reads one row', () => {
    expect(DESK_COUNT_URL).toBe('/api/fulfillment/supply?pageSize=1')
  })
})

describe('the At-risk bar and the Where chips', () => {
  const counts = { OUT: 14, CRITICAL: 9, LOW: 21, OK: 130, OVER: 12 }

  it('counts Out + Critical + Low', () => {
    expect(atRiskCount(counts)).toBe(44)
    expect(atRiskCount(null)).toBeNull()
  })

  it('says "44 SKUs · 23 out or critical · own 26 · Amazon 9 · both 9"', () => {
    const where = { OWN: 26, FBA: 9, BOTH: 9 }
    expect(atRiskSummary(counts, where)).toEqual({ total: 44, outOrCritical: 23, lanes: 'own 26 · Amazon 9 · both 9' })
    expect(atRiskSummary(null, { OWN: 26, FBA: null, BOTH: 9 })).toEqual({ total: null, outOrCritical: null, lanes: null })
  })

  it('All is the sum of the lanes (a SKU has one `which`), and unknown while a lane is not read', () => {
    const lanes = whereCountsOf({ countsByWhere: { OWN: 26, FBA: 9, BOTH: 9 } })
    expect(whereCountsOf(null)).toEqual({ OWN: null, FBA: null, BOTH: null })
    expect(lanes).toEqual({ OWN: 26, FBA: 9, BOTH: 9 })
    expect(whereChips(lanes).map((c) => [c.label, c.count])).toEqual([['All', 44], ['Own only', 26], ['Amazon only', 9], ['Both', 9]])
    expect(whereChips({ OWN: 26, FBA: null, BOTH: 9 })[0]!.count).toBeNull()
  })
})

describe('the cards by the page that acts', () => {
  it('one card per page, in board order, with the Out ones and a link that opens that page', () => {
    const cards = pageCards({
      countsByPage: { replenishment: 12, inbound: 5, stock: 2, outbound: 6 },
      outByPage: { replenishment: 4, inbound: 2, stock: 0, outbound: 0 },
    })
    expect(cards.map((c) => [c.name, c.count, c.out])).toEqual([
      ['Replenishment', 12, 4], ['Inbound', 5, 2], ['Stock', 2, 0], ['Outbound › FBA', 6, 0],
    ])
    expect(cards.map((c) => c.href)).toEqual([
      '/fulfillment/replenishment', '/fulfillment/inbound?urgent=1', '/fulfillment/stock?supply=OUT%2CCRITICAL%2CLOW', '/fulfillment/outbound/fba?view=skus',
    ])
    expect(pageCardsLine(cards)).toBe('Replenishment 12 · Inbound 5 · Stock 2 · FBA 6')
  })

  it('shows no number before the read (never a fake 0)', () => {
    const cards = pageCards(null)
    expect(cards.every((c) => c.count === null && c.out === null)).toBe(true)
    expect(pageCardsLine(cards)).toBeNull()
  })
})

describe('a row', () => {
  it('own cover: "0 sellable" when Out, days, or units when nothing sells', () => {
    expect(ownCoverWords(status({ where: { which: 'OWN', own: lane({ level: 'OUT', units: 0, coverDays: 0 }), fba: null } }))).toBe('0 sellable')
    expect(ownCoverWords(status())).toBe('4 d')
    expect(ownCoverWords(status({ where: { which: 'OWN', own: lane({ level: 'LOW', coverDays: null, units: 3 }), fba: null } }))).toBe('3 u')
  })

  it('Amazon cover: "—" when not sold through FBA, "0" when Out, else days', () => {
    expect(amazonCoverWords(status())).toBe('—')
    expect(amazonCoverWords(status({ where: { which: 'BOTH', own: lane(), fba: lane({ lane: 'FBA', level: 'OUT', units: 0 }) } }))).toBe('0')
    expect(amazonCoverWords(status({ where: { which: 'FBA', own: lane({ level: 'OK' }), fba: lane({ lane: 'FBA', coverDays: 3.4 }) } }))).toBe('3 d')
  })

  it('acts in the page the server names, or nowhere (the row waits)', () => {
    expect(actsInWords(status())).toBe('Replenishment')
    expect(actsInWords(status({ next: { words: 'Send 24 to Amazon', page: 'outbound', href: '/fulfillment/outbound/fba?sku=X', waits: false, late: false } }))).toBe('Outbound › FBA')
    expect(actsInWords(status({ next: { words: 'Nothing to do', page: null, href: null, waits: false, late: false } }))).toBeNull()
  })

  it('a step to Amazon is one press, with the units the send opens with; other steps keep their page', () => {
    const fba = (over: Partial<SupplyStatus['pipeline']['fba']>, next: Partial<SupplyStatus['next']> = {}, level: SupplyStatus['level'] = 'CRITICAL') => {
      const s = status({ level, next: { words: 'Send 25 to Amazon', page: 'outbound', href: '/fulfillment/outbound/fba?sku=X', waits: false, late: false, ...next } })
      return sendPress({ ...s, pipeline: { ...s.pipeline, fba: { ...s.pipeline.fba, ...over } } })
    }
    expect(fba({ sendQty: 25 })).toEqual({ label: 'Send 25 units', shown: 25, productIds: ['p1'] })
    expect(fba({ sendQty: 4, inDrafts: 21 })).toEqual({ label: 'Continue the draft', shown: null, productIds: ['p1'] })
    expect(fba({ sendQty: 25, inPlans: 30 }, { waits: true })).toBeNull()
    expect(fba({ sendQty: null })).toBeNull()
    expect(fba({ sendQty: 0 }, {}, 'OVER')).toBeNull()
    expect(sendPress(status())).toBeNull()
  })

  it('exports words, quoting what needs it', () => {
    const csv = deskCsv([status({ name: 'GALE jacket, black M', next: { words: 'Chase PO-2026-0418 · 5 d late', page: 'inbound', href: '/fulfillment/inbound?shipment=s1', waits: true, late: true } })])
    const [head, row] = csv.split('\r\n')
    expect(head).toBe('SKU,Product,Level,Where,Own cover,Amazon cover,Next step,Late,Waits,Acts in,Rule')
    expect(row).toBe('GALE-JKT-BLK-M,"GALE jacket, black M",Critical,Own,4 d,—,Chase PO-2026-0418 · 5 d late,yes,yes,Inbound,cover 4 d ≤ ½ lead time 9 d')
  })
})

describe('sizes under their product (table rules R5)', () => {
  it('the family shows its worst size: the level first, then the shortest cover', () => {
    const low = status({ sku: 'LOW', level: 'LOW', coverDays: { own: 1, fba: null } })
    const late = status({ sku: 'CRIT-9', coverDays: { own: 9, fba: null } })
    const soon = status({ sku: 'CRIT-2', coverDays: { own: 20, fba: 2 } })
    expect(worstSize([low, late, soon]).sku).toBe('CRIT-2')
    expect(worstSize([low]).sku).toBe('LOW')
    const noCover = { own: null, fba: null }
    expect(worstSize([status({ sku: 'A', coverDays: noCover }), status({ sku: 'B', coverDays: noCover })]).sku).toBe('A')
  })
})

describe('a product\'s row (table rules R5) reads its worst size and says which one', () => {
  it('the out size speaks for the product; one SKU speaks for itself', () => {
    const size = (sku: string, level: SupplyStatus['level']) => ({ ...status({ productId: sku, sku, level }), thumbnailUrl: null, parent: null })
    const members = [size('GALE-JKT-BLK-M', 'LOW'), size('GALE-JKT-BLK-L', 'OUT')]
    const family = { kind: 'family' as const, id: 'family:G', head: { id: 'G', sku: 'GALE-JKT-BLK', name: 'GALE jacket', thumbnailUrl: null }, members }
    expect(shownSize(family).sku).toBe('GALE-JKT-BLK-L')
    expect(worstWords(family)).toBe('worst size L')
    expect(shownSize({ kind: 'sku', id: 'x', row: members[0]!, parentPhoto: null, child: true }).sku).toBe('GALE-JKT-BLK-M')
  })
})
