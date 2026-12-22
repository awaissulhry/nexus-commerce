import { describe, expect, it } from 'vitest'
import { fbaBand } from './fba-send-qty.js'
import {
  FBA_BAND_TO_SUPPLY_LEVEL, SUPPLY_OVER_DAYS, URGENCY_TO_SUPPLY_LEVEL, combineLanes, isAtRisk, levelOfFbaBand, levelOfUrgency,
  familyWorst, supplyHref, supplyLevel, supplyNext, supplyOtherPoolsWords, supplyPoolName, worstLevel,
  type SupplyLaneStatus, type SupplyOrderGap, type SupplyStatus, type SupplyLevel, type SupplyNextFacts, type SupplyPipeline,
} from './supply-status.js'

const lane = (l: Partial<SupplyLaneStatus> & Pick<SupplyLaneStatus, 'lane' | 'level'>): SupplyLaneStatus => ({
  rule: `${l.level} rule`, basis: 'COVER', units: 10, coverDays: 10, leadTimeDays: 14, speed: 1, ...l,
})
const emptyPipeline = (): SupplyPipeline => ({
  po: { onOrderUnits: 0, draftUnits: 0, first: null },
  inbound: { units: 0, first: null },
  fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null },
})

describe('supplyLevel — the ladder and each boundary', () => {
  const L = 14
  it('Out: 0 sellable (and below 0), whatever the cover', () => {
    expect(supplyLevel({ sellable: 0, coverDays: 40, leadTimeDays: L })).toEqual({ level: 'OUT', rule: '0 sellable', basis: 'UNITS' })
    expect(supplyLevel({ sellable: -2, coverDays: null, leadTimeDays: L }).level).toBe('OUT')
  })
  it('Critical: cover ≤ ½ lead time (7 is Critical, 8 is Low)', () => {
    expect(supplyLevel({ sellable: 5, coverDays: 7, leadTimeDays: L })).toEqual({ level: 'CRITICAL', rule: 'cover 7 d ≤ ½ lead time 14 d', basis: 'COVER' })
    expect(supplyLevel({ sellable: 5, coverDays: 4, leadTimeDays: 9 }).rule).toBe('cover 4 d ≤ ½ lead time 9 d')
    expect(supplyLevel({ sellable: 5, coverDays: 4.5, leadTimeDays: 9 }).level).toBe('CRITICAL')
    expect(supplyLevel({ sellable: 5, coverDays: 8, leadTimeDays: L }).level).toBe('LOW')
  })
  it('Low: cover ≤ lead time (14 is Low, 15 is OK)', () => {
    expect(supplyLevel({ sellable: 5, coverDays: 14, leadTimeDays: L })).toMatchObject({ level: 'LOW', rule: 'cover 14 d ≤ lead time 14 d' })
    expect(supplyLevel({ sellable: 5, coverDays: 15, leadTimeDays: L }).level).toBe('OK')
  })
  it('Low: stock ≤ reorder point even when the cover is past the lead time', () => {
    expect(supplyLevel({ sellable: 30, coverDays: 30, leadTimeDays: L, stock: 35, reorderPoint: 35 })).toMatchObject({ level: 'LOW', rule: 'stock 35 ≤ reorder point 35' })
    expect(supplyLevel({ sellable: 30, coverDays: 30, leadTimeDays: L, stock: 36, reorderPoint: 35 }).level).toBe('OK')
  })
  it('Low: cover ≤ a reorder point in days (FBA: L + SD)', () => {
    expect(supplyLevel({ sellable: 5, coverDays: 16, leadTimeDays: 9, reorderCoverDays: 16 })).toMatchObject({ level: 'LOW', rule: 'cover 16 d ≤ reorder point 16 d' })
    expect(supplyLevel({ sellable: 5, coverDays: 17, leadTimeDays: 9, reorderCoverDays: 16 }).level).toBe('OK')
  })
  it('Over: cover > 120 d (120 is OK, 121 is Over)', () => {
    expect(supplyLevel({ sellable: 5, coverDays: SUPPLY_OVER_DAYS, leadTimeDays: L }).level).toBe('OK')
    expect(supplyLevel({ sellable: 5, coverDays: 121, leadTimeDays: L })).toEqual({ level: 'OVER', rule: 'cover 121 d > 120 d', basis: 'COVER' })
  })
  it('OK says why', () => {
    expect(supplyLevel({ sellable: 50, coverDays: 41, leadTimeDays: L }).rule).toBe('cover 41 d > lead time 14 d')
  })
  it('no speed → the unit fallback: ≤ low line Low, above it OK, 0 Out', () => {
    expect(supplyLevel({ sellable: 3, coverDays: null, leadTimeDays: L, lowLine: 5 })).toEqual({ level: 'LOW', rule: 'no sales · 3 u ≤ low line 5 u', basis: 'UNITS' })
    expect(supplyLevel({ sellable: 5, coverDays: null, leadTimeDays: L, lowLine: 5 }).level).toBe('LOW')
    expect(supplyLevel({ sellable: 6, coverDays: null, leadTimeDays: L, lowLine: 5 }).level).toBe('OK')
    expect(supplyLevel({ sellable: 6, coverDays: null, leadTimeDays: L }).level).toBe('OK')
  })
})

describe('old words → the ladder (Owner: High/Medium → Low, old Low → OK)', () => {
  it('replenishment urgency tiers', () => {
    expect(URGENCY_TO_SUPPLY_LEVEL).toEqual({ CRITICAL: 'CRITICAL', HIGH: 'LOW', MEDIUM: 'LOW', LOW: 'OK' })
    expect(levelOfUrgency('MEDIUM')).toBe('LOW')
  })
  it('FBA send bands, and the band boundaries match the ladder', () => {
    expect(FBA_BAND_TO_SUPPLY_LEVEL).toEqual({ CRITICAL: 'CRITICAL', HIGH: 'LOW', REORDER: 'LOW', OK: 'OK' })
    expect(levelOfFbaBand(null)).toBeNull()
    const s = { daysToAmazon: 9, safetyDays: 7 }
    for (const cover of [0, 4, 4.5, 5, 9, 10, 16, 17, 60]) {
      const viaBand = levelOfFbaBand(fbaBand(cover, s))
      const viaLadder = supplyLevel({ sellable: 1, coverDays: cover, leadTimeDays: 9, reorderCoverDays: 16 }).level
      expect(viaLadder, `cover ${cover}`).toBe(viaBand)
    }
  })
})

describe('worst lane and where', () => {
  it('worstLevel orders Out, Critical, Low, Over, OK', () => {
    expect(worstLevel(['OK', 'OVER'])).toBe('OVER')
    expect(worstLevel(['OVER', 'LOW'])).toBe('LOW')
    expect(worstLevel([null, 'CRITICAL', 'OUT'])).toBe('OUT')
    expect(worstLevel([])).toBe('OK')
    expect((['OUT', 'CRITICAL', 'LOW'] as SupplyLevel[]).every(isAtRisk)).toBe(true)
    expect(isAtRisk('OVER') || isAtRisk('OK')).toBe(false)
  })
  it('Both when both lanes are below OK; the SKU takes the worst rule', () => {
    const r = combineLanes(lane({ lane: 'OWN', level: 'OUT', rule: '0 sellable' }), lane({ lane: 'FBA', level: 'CRITICAL' }))
    expect(r).toEqual({ level: 'OUT', which: 'BOTH', rule: '0 sellable' })
  })
  it('one lane at risk names that lane; OK names every lane judged; Over names the Over lanes', () => {
    expect(combineLanes(lane({ lane: 'OWN', level: 'OK' }), lane({ lane: 'FBA', level: 'LOW' })).which).toBe('FBA')
    expect(combineLanes(lane({ lane: 'OWN', level: 'LOW' }), lane({ lane: 'FBA', level: 'OVER' }))).toMatchObject({ level: 'LOW', which: 'OWN' })
    expect(combineLanes(lane({ lane: 'OWN', level: 'OK' }), lane({ lane: 'FBA', level: 'OK' })).which).toBe('BOTH')
    expect(combineLanes(lane({ lane: 'OWN', level: 'OK' }), null).which).toBe('OWN')
    expect(combineLanes(lane({ lane: 'OWN', level: 'OVER' }), lane({ lane: 'FBA', level: 'OK' }))).toMatchObject({ level: 'OVER', which: 'OWN' })
  })
})

describe('supplyNext — one sentence and the page that acts', () => {
  const facts = (over: Partial<SupplyNextFacts> & { own: SupplyLevel; fba?: SupplyLevel | null; pipeline?: SupplyPipeline }): SupplyNextFacts => {
    const own = lane({ lane: 'OWN', level: over.own })
    const fba = over.fba ? lane({ lane: 'FBA', level: over.fba }) : null
    const c = combineLanes(own, fba)
    return { productId: 'p1', sku: 'GALE-M', level: c.level, where: { which: c.which, own, fba }, pipeline: over.pipeline ?? emptyPipeline(), reorderQuantity: over.reorderQuantity ?? 48 }
  }
  it('a dismissed suggestion: the level stands, nothing waits for a decision; a PO that exists still comes first', () => {
    const until = '2026-12-29T10:00:00.000Z'
    expect(supplyNext({ ...facts({ own: 'OUT' }), dismissedUntil: until })).toEqual({
      words: 'Order dismissed until 29 Dec', page: 'replenishment', href: '/fulfillment/replenishment?sku=GALE-M', waits: true, late: false, dismissedUntil: until,
    })
    expect(supplyNext({ ...facts({ own: 'OUT' }), dismissedUntil: null }).words).toBe('Draft PO · 48')
  })
  it('OK: nothing to do, no page', () => {
    expect(supplyNext(facts({ own: 'OK' }))).toEqual({ words: 'Nothing to do', page: null, href: null, waits: false, late: false })
  })
  it('own at risk, nothing on the way → Draft PO in Replenishment', () => {
    expect(supplyNext(facts({ own: 'CRITICAL' }))).toEqual({ words: 'Draft PO · 48', page: 'replenishment', href: '/fulfillment/replenishment?sku=GALE-M', waits: false, late: false })
  })
  it('own at risk, a draft PO → send it; an on-order PO → waits', () => {
    const p = emptyPipeline()
    p.po.first = { poId: 'po1', poNumber: 'PO-2664', status: 'DRAFT', eta: null, etaSource: null, draft: true }
    expect(supplyNext(facts({ own: 'LOW', pipeline: p })).words).toBe('Send PO-2664')
    p.po.first = { poId: 'po1', poNumber: 'PO-2611', status: 'SUBMITTED', eta: '2026-12-21T00:00:00.000Z', etaSource: 'PO_DATE', draft: false }
    expect(supplyNext(facts({ own: 'LOW', pipeline: p }))).toMatchObject({ words: 'PO-2611 on order · lands 21 Dec', page: 'replenishment', waits: true })
  })
  it('a draft too small for the need is never the next step: raise it, set a supplier or draft the rest', () => {
    const p = emptyPipeline()
    p.po.first = { poId: 'po1', poNumber: 'PO-2664', status: 'DRAFT', eta: null, etaSource: null, draft: true }
    const gap = (over: Partial<SupplyOrderGap> = {}): SupplyOrderGap => ({
      need: 22, held: 1, covered: false, ask: 22, raise: { poId: 'po1', poNumber: 'PO-2664', from: 1, to: 22 }, noSupplier: false,
      draft: { poId: 'po1', poNumber: 'PO-2664' }, arrivalsCover: false, ...over,
    })
    const words = (orderGap: SupplyOrderGap, over: Partial<SupplyNextFacts> = {}) => supplyNext({ ...facts({ own: 'CRITICAL', pipeline: p }), orderGap, ...over })
    expect(words(gap())).toMatchObject({ words: 'Raise PO-2664 1 → 22', page: 'replenishment', waits: false })
    expect(words(gap({ held: 0, raise: null, draft: null, noSupplier: true })).words).toBe('Set supplier to order 22')
    expect(words(gap({ held: 0, raise: null, draft: null })).words).toBe('Draft PO · 22')
    // Enough on the draft: send it, and name the draft that holds the units.
    expect(words(gap({ held: 20, covered: true, ask: 0, raise: null, draft: { poId: 'po9', poNumber: 'PO-9' } })).words).toBe('Send PO-9')
    // A dismissed suggestion waits; it is not raised behind the person's back.
    expect(words(gap(), { dismissedUntil: '2026-12-29T10:00:00.000Z' })).toMatchObject({ words: 'Order dismissed until 29 Dec', waits: true })
  })
  it('an order or inbound on its way is only waited for when it is enough', () => {
    const p = emptyPipeline()
    p.po.first = { poId: 'po1', poNumber: 'PO-2611', status: 'SUBMITTED', eta: null, etaSource: null, draft: false }
    const gap: SupplyOrderGap = { need: 22, held: 0, covered: false, ask: 22, raise: null, noSupplier: false, draft: null, arrivalsCover: false }
    const words = (orderGap: SupplyOrderGap) => supplyNext({ ...facts({ own: 'CRITICAL', pipeline: p }), orderGap }).words
    expect(words(gap)).toBe('Draft PO · 22')
    expect(words({ ...gap, arrivalsCover: true })).toBe('PO-2611 on order')
    p.inbound.first = { shipmentId: 'ib1', reference: 'PO-2662', eta: null, late: false, lateDays: 0 }
    expect(words(gap)).toBe('Draft PO · 22')
    expect(words({ ...gap, arrivalsCover: true })).toBe('PO-2662 on the way')
    expect(words({ ...gap, need: 0, covered: true, ask: 0, arrivalsCover: true })).toBe('PO-2662 on the way')
  })
  it('own at risk with an inbound on its way → Inbound at that shipment; late says so', () => {
    const p = emptyPipeline()
    p.inbound.first = { shipmentId: 'ib 1', reference: 'PO-2662', eta: '2026-12-18T00:00:00.000Z', late: false, lateDays: 0 }
    expect(supplyNext(facts({ own: 'OUT', fba: 'CRITICAL', pipeline: p }))).toEqual({ words: 'PO-2662 lands 18 Dec', page: 'inbound', href: '/fulfillment/inbound?shipment=ib%201', waits: true, late: false })
    p.inbound.first = { shipmentId: 'ib1', reference: 'PO-0418', eta: '2026-12-09T00:00:00.000Z', late: true, lateDays: 5 }
    expect(supplyNext(facts({ own: 'CRITICAL', pipeline: p }))).toMatchObject({ words: 'PO-0418 5 d late', late: true })
  })
  it('FBA worse than own → Outbound: plan waits, draft, send, or waits for own stock', () => {
    const p = emptyPipeline()
    p.fba.sendQty = 96
    expect(supplyNext(facts({ own: 'OK', fba: 'CRITICAL', pipeline: p }))).toEqual({ words: 'Send 96 to Amazon', page: 'outbound', href: '/fulfillment/outbound/fba?sku=GALE-M', waits: false, late: false })
    p.fba.inDrafts = 12
    expect(supplyNext(facts({ own: 'OK', fba: 'LOW', pipeline: p })).words).toBe('12 in a draft to Amazon')
    p.fba.inPlans = 24
    expect(supplyNext(facts({ own: 'LOW', fba: 'OUT', pipeline: p }))).toMatchObject({ words: '24 in plan to Amazon', waits: true })
    const capped = emptyPipeline()
    capped.fba.capReason = 'OWN_STOCK'
    capped.inbound.first = { shipmentId: 'ib2', reference: 'PO-2662', eta: '2026-12-18T00:00:00.000Z', late: false, lateDays: 0 }
    expect(supplyNext(facts({ own: 'OK', fba: 'CRITICAL', pipeline: capped }))).toMatchObject({ words: 'Waits for own stock · PO-2662 lands 18 Dec', page: 'inbound' })
  })
  it('a tie goes to own (the send waits for own stock)', () => {
    expect(supplyNext(facts({ own: 'CRITICAL', fba: 'CRITICAL' })).page).toBe('replenishment')
  })
  it('Over: own → Stock review, FBA → Outbound, both → Replenishment', () => {
    expect(supplyNext(facts({ own: 'OVER' }))).toMatchObject({ words: 'Slow mover · review', page: 'stock', href: '/fulfillment/stock?product=p1' })
    expect(supplyNext(facts({ own: 'OK', fba: 'OVER' })).page).toBe('outbound')
    expect(supplyNext(facts({ own: 'OVER', fba: 'OVER' })).page).toBe('replenishment')
  })
  it('hrefs of the four pages', () => {
    const at = { productId: 'p 1', sku: 'A/B' }
    expect(supplyHref('replenishment', at)).toBe('/fulfillment/replenishment?sku=A%2FB')
    expect(supplyHref('stock', at)).toBe('/fulfillment/stock?product=p%201')
    expect(supplyHref('inbound', { ...at, shipmentId: 's1' })).toBe('/fulfillment/inbound?shipment=s1')
    expect(supplyHref('outbound', at)).toBe('/fulfillment/outbound/fba?sku=A%2FB')
  })
})

describe('familyWorst — a family shows its worst size', () => {
  const size = (sku: string, level: SupplyLevel, own: number | null, fba: number | null = null): SupplyStatus => ({
    productId: `id-${sku}`, sku, name: null, level, rule: `${level} rule`,
    where: { which: 'OWN', own: lane({ lane: 'OWN', level }), fba: null },
    coverDays: { own, fba }, next: { words: `next ${sku}`, page: null, href: null, waits: false, late: false },
    pipeline: emptyPipeline(), ads: null,
  })

  it('no judged size: no level, no worst, zero counts', () => {
    expect(familyWorst([])).toEqual({ level: null, worst: null, counts: { OUT: 0, CRITICAL: 0, LOW: 0, OK: 0, OVER: 0 }, sizes: 0 })
  })

  it('the level is worstLevel of the sizes (Over outranks OK, Low outranks Over)', () => {
    expect(familyWorst([size('A-S', 'OK', 40), size('A-M', 'OVER', 200)]).level).toBe('OVER')
    expect(familyWorst([size('A-S', 'OVER', 200), size('A-M', 'LOW', 10), size('A-L', 'OK', 40)]).level).toBe('LOW')
  })

  it('the worst size: worst level, then the shortest cover (own or FBA), then the SKU; counts per level', () => {
    const f = familyWorst([
      size('A-L', 'CRITICAL', 6), size('A-M', 'CRITICAL', 9, 3), size('A-S', 'OUT', 0), size('A-XL', 'OUT', 0), size('A-XS', 'OK', 50),
    ])
    expect(f.level).toBe('OUT')
    expect(f.worst).toEqual({ productId: 'id-A-S', sku: 'A-S', level: 'OUT', coverDays: { own: 0, fba: null }, next: expect.objectContaining({ words: 'next A-S' }) })
    expect(f.counts).toEqual({ OUT: 2, CRITICAL: 2, LOW: 0, OK: 1, OVER: 0 })
    expect(f.sizes).toBe(5)
    expect(familyWorst([size('A-L', 'CRITICAL', 6), size('A-M', 'CRITICAL', 9, 3)]).worst?.sku).toBe('A-M')
    expect(familyWorst([size('A-L', 'LOW', null), size('A-M', 'LOW', 12)]).worst?.sku).toBe('A-M')
  })
})

describe('FB-3e — other Amazon pools as facts', () => {
  const de = { code: 'AMAZON-DE-FBA', market: 'DE', units: 40 }
  const fr = { code: 'AMAZON-FR-FBA', market: 'FR', units: 12 }
  const es = { code: 'AMAZON-ES-FBA', market: 'ES', units: 5 }
  const eu = { code: 'AMAZON-EU-FBA', market: null, units: 3 }
  it('names a one-market pool by its market, a wider pool by its code', () => {
    expect(supplyPoolName(de)).toBe('Amazon DE')
    expect(supplyPoolName(eu)).toBe('AMAZON-EU-FBA')
  })
  it('one pool, several pools, more than three', () => {
    expect(supplyOtherPoolsWords([de])).toBe('+40 at Amazon DE')
    expect(supplyOtherPoolsWords([de, fr])).toBe('+40 at Amazon DE · +12 at Amazon FR')
    expect(supplyOtherPoolsWords([de, fr, es, eu])).toBe('+40 at Amazon DE · +12 at Amazon FR · +5 at Amazon ES · +1 more')
  })
  it('null when no other pool holds stock', () => {
    expect(supplyOtherPoolsWords(undefined)).toBeNull()
    expect(supplyOtherPoolsWords([])).toBeNull()
    expect(supplyOtherPoolsWords([{ ...de, units: 0 }])).toBeNull()
  })
})
