import { describe, expect, it } from 'vitest'
import { changeOwn, clickAt, clickCosts, editFields, editHeld, isLow, levelIn, levelOf, levelSays, levelShort, NOTHING, ownWords, priceWords, pushes, withOwn, without, type LevelRow, type Own } from './levels'

const row = (more: Partial<LevelRow>): LevelRow => ({ id: 'x', key: 'x', name: 'X', placement: 'PLACEMENT_TOP', biasPct: 0, maxCpcCents: null, pause: false, floorBidCents: null, lanes: null, bidMode: null, bidValueCents: null, bidDeltaPct: null, color: '#112233', builtIn: true, ...more })
const OWN = row({ key: 'own', biasPct: 100 }), MIN = row({ key: 'min', biasPct: null, pause: true })
const BLEND = row({ key: 'blend', builtIn: false, maxCpcCents: 120, bidMode: 'deltaPct', bidDeltaPct: 10, lanes: [{ placement: 'PLACEMENT_TOP', biasPct: 80 }, { placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 40, maxBiasPct: 300 }, { placement: 'PLACEMENT_PRODUCT_PAGE', biasPct: 20 }] })
const eur = (c: number) => `€${(c / 100).toFixed(2)}`

/** The engine's own merge (apps/api ad-rank-defend.job.ts): numbers only when not null, the others when named. */
const engine = (r: LevelRow, o: Own | null) => {
  const x = (o ?? {}) as Record<string, any>
  return { ...r, ...(x.biasPct != null ? { biasPct: x.biasPct } : {}), ...(x.maxCpcCents != null ? { maxCpcCents: x.maxCpcCents } : {}), ...(x.floorBidCents != null ? { floorBidCents: x.floorBidCents } : {}), ...(Array.isArray(x.lanes) ? { lanes: x.lanes } : {}), ...(x.bidMode !== undefined ? { bidMode: x.bidMode } : {}), ...(x.bidValueCents !== undefined ? { bidValueCents: x.bidValueCents } : {}), ...(x.bidDeltaPct !== undefined ? { bidDeltaPct: x.bidDeltaPct } : {}) }
}

describe('what a level does', () => {
  it('reads one place, a blend and Min bid', () => {
    expect(levelOf(OWN).places).toEqual({ top: 100, rest: null, page: null })
    expect(levelOf(BLEND)).toMatchObject({ places: { top: 80, rest: 40, page: 20 }, blend: true, base: 'pct', pct: 10, capCents: 120, mine: true })
    expect(levelOf(MIN)).toMatchObject({ places: { top: null, rest: null, page: null }, base: 'floor', low: true, floorCents: 2 })
    expect(levelOf(row({ pause: true, floorBidCents: 1 })).floorCents).toBe(2) // Amazon takes no lower one
    expect(levelOf(row({ biasPct: null })).places.top).toBe(0)
    expect(levelIn([], '')).toBe(NOTHING)
    expect(levelIn([levelOf(OWN)], 'old')).toMatchObject({ gone: true, name: 'Deleted level' })
  })

  it('says it in words', () => {
    expect(levelSays(levelOf(OWN), eur)).toBe('Top of search +100%')
    expect(levelSays(levelOf(row({ placement: 'PLACEMENT_REST_OF_SEARCH' })), eur)).toBe('Normal bids')
    expect(levelSays(levelOf(BLEND), eur)).toBe('Top +80% · Rest +40% · Product pages +20% · my bids +10%')
    expect(levelSays(levelOf(MIN), eur)).toBe('Bids at €0.02, never paused')
    expect(levelSays(NOTHING, eur)).toBe('Leave my bids as they are')
    expect([levelShort(levelOf(BLEND), eur), levelShort(levelOf(OWN), eur), levelShort(levelOf(MIN), eur)]).toEqual(['80·40·20', '+100%', '€0.02'])
  })

  it('a place without a tick: what the engine does with it', () => {
    expect(without(levelOf(OWN), 'rest')[0]).toBe('goes to 0%')
    expect(without(levelOf(OWN), 'page')[0]).toBe('stays as it is')
    const two = levelOf(OWN, { lanes: [{ placement: 'PLACEMENT_TOP', biasPct: 10 }, { placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 5 }] })
    expect(without(two, 'page')[0]).toBe('goes to 0%')
    expect(without(levelOf(row({ placement: 'PLACEMENT_PRODUCT_PAGE' })), 'top')[0]).toBe('stays as it is')
    expect(without(levelOf(MIN), 'top')[0]).toBe('as the hour before')
    expect(without(levelOf(MIN, { biasPct: 0 }), 'rest')[0]).toBe('not in this level')
  })

  it('what a click costs, never over the highest price', () => {
    const b = levelOf(BLEND)
    expect(Math.round(clickAt(b, 'top', 45))).toBe(89)
    expect(Math.round(clickCosts(b, 90))).toBe(120)
    expect(clickCosts(levelOf(MIN), 45)).toBe(2)
    expect(clickCosts(levelOf(OWN), 45)).toBe(90)
    expect(priceWords(b, { normal: 45, money: eur })).toBe('€0.89')
    expect(priceWords(b, { normal: 45, money: eur }, 'rest')).toBe('€0.69')
    expect(priceWords(b, { normal: null, money: null })).toBe('×2') // 1.1 × 1.8, and no limit in a money nobody knows
    expect([priceWords(levelOf(MIN), { normal: null, money: eur }), priceWords(levelOf(MIN), { normal: 45, money: null })]).toEqual(['€0.02', ''])
    expect([isLow(levelOf(MIN)), pushes(levelOf(OWN)), pushes(levelOf(MIN, { biasPct: 50 })), pushes(NOTHING), pushes(levelOf(row({ bidMode: 'deltaPct', bidDeltaPct: 5 })))]).toEqual([true, true, false, false, true])
  })
})

describe('changing a level', () => {
  const after = (r: LevelRow, own: Own | null, edit: Parameters<typeof changeOwn>[2]) => { const next = changeOwn(r, own, edit); expect(withOwn(r, next)).toEqual(engine(r, next)); return next }

  it('own values hold only what differs, and none when it is the standard again', () => {
    const cap = after(OWN, null, { capCents: 110 })
    expect(cap).toEqual({ maxCpcCents: 110 })
    expect(after(OWN, cap, { capCents: null })).toBeNull()
    expect(after(OWN, null, { place: 'top', pct: 90 })).toEqual({ biasPct: 90 })
    expect(after(OWN, { biasPct: 90 }, { place: 'top', pct: 100 })).toBeNull()
    // A field this page does not show stays where it is.
    expect(after(OWN, { stepUpPct: 10 }, { place: 'top', pct: 90 })).toEqual({ stepUpPct: 10, biasPct: 90 })
  })

  it('a second place makes a blend, back to one place ends it', () => {
    const two = after(OWN, null, { place: 'rest', pct: 50 })
    expect(two).toEqual({ lanes: [{ placement: 'PLACEMENT_TOP', biasPct: 100 }, { placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 50 }] })
    expect(after(OWN, two, { place: 'rest', pct: null })).toBeNull()
    expect(levelOf(OWN, after(OWN, two, { place: 'top', pct: null })).places).toEqual({ top: null, rest: 50, page: null })
    // A blend cut to one place in this plan only: the standard's lanes are switched off here.
    const one = after(BLEND, after(BLEND, null, { place: 'rest', pct: null }), { place: 'page', pct: null })
    expect(levelOf(BLEND, one)).toMatchObject({ places: { top: 80, rest: null, page: null }, blend: false })
    // Fields of a lane that nobody sees are kept.
    expect((editFields(BLEND, null, { place: 'top', pct: 85 }, 'own').lanes as object[])[1]).toEqual({ placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 40, maxBiasPct: 300 })
    expect(editHeld(OWN, null, { place: 'top', pct: null }, 'own')).toContain('at least one place')
  })

  it('the standard of a level can move to another place', () => {
    const step = { ...row({ biasPct: 100 }), ...editFields(OWN, null, { place: 'rest', pct: 20 }, 'standard') } as LevelRow
    expect(levelOf(step).places).toEqual({ top: 100, rest: 20, page: null })
    expect(editFields(step, null, { place: 'top', pct: null }, 'standard')).toEqual({ placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 20, lanes: [] })
  })

  it('the bid itself: keep, ± %, fixed, as low as possible', () => {
    const pct = after(OWN, null, { base: 'pct' })
    expect(pct).toEqual({ bidMode: 'deltaPct', bidDeltaPct: 15 })
    expect(after(OWN, pct, { pct: 999 })).toEqual({ bidMode: 'deltaPct', bidDeltaPct: 300 })
    expect(after(OWN, pct, { base: 'set' })).toEqual({ bidMode: 'absolute', bidValueCents: 50 })
    expect(after(OWN, pct, { base: 'floor' })).toEqual({ bidMode: 'suppress' })
    expect(after(OWN, pct, { base: 'keep' })).toBeNull()
    // The standard has a ± %: "keep my bids" in this plan has to say so.
    const keep = after(BLEND, null, { base: 'keep' })
    expect(keep).toEqual({ bidMode: 'hold', bidDeltaPct: null })
    expect(levelOf(BLEND, keep).base).toBe('keep')
  })

  it('Min bid: its lowest bid and one place', () => {
    expect(after(MIN, null, { floorCents: 5 })).toEqual({ floorBidCents: 5 })
    expect(after(MIN, null, { floorCents: 1 })).toEqual({ floorBidCents: 2 })
    const top = after(MIN, null, { place: 'top', pct: 0 })
    expect(top).toEqual({ biasPct: 0 })
    expect(after(MIN, top, { place: 'top', pct: null })).toBeNull()
    expect(editHeld(MIN, null, { place: 'rest', pct: 0 }, 'own')).toContain('Top of search only')
    expect(editHeld(MIN, null, { place: 'rest', pct: 0 }, 'standard')).toBeNull()
    expect(editFields(MIN, null, { place: 'rest', pct: 0 }, 'standard')).toEqual({ placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 0 })
    expect(editHeld({ ...MIN, biasPct: 0 }, null, { place: 'top', pct: null }, 'own')).toContain('The standard sets this place')
  })

  it('a highest price of the standard cannot be taken away in one plan', () => {
    expect(editHeld(BLEND, null, { capCents: null }, 'own')).toContain('not take it away')
    expect(editHeld(BLEND, null, { capCents: null }, 'standard')).toBeNull()
    expect(editFields(BLEND, null, { capCents: null }, 'standard')).toEqual({ maxCpcCents: null })
  })

  it('says what is different here', () => {
    expect(ownWords(OWN, { biasPct: 90, maxCpcCents: 110 }, eur)).toBe('Top of search +90% (standard +100%) · never more than €1.10 (standard no limit)')
    expect(ownWords(MIN, { floorBidCents: 10, biasPct: 0 }, eur)).toBe('Top of search +0% (standard not set) · lowest bid €0.10 (standard €0.02)')
    expect(ownWords(BLEND, { bidMode: 'hold', bidDeltaPct: null }, eur)).toBe('my own bids (standard my bids +10%)')
    expect(ownWords(OWN, null, eur)).toBe('')
  })
})
