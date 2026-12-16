import { describe, expect, it } from 'vitest'
import {
  FBA_EXCEPTION_CODES, FBA_EXCEPTION_OVERRIDE, FBA_EXCEPTION_TITLES, fbaExceptionsFor, fbaExceptionsOf, fbaRaiseTo, isFbaExceptionCode,
  primaryException, type FbaException, type FbaExceptionCode, type FbaExceptionFacts,
} from './fba-exceptions'
import { FBA_AUTO_LIMIT_DEFAULTS, checkFbaLimits, type FbaLimitSend } from './fba-limits'

const NOW = '2026-12-14T08:31:00.000Z'
const limits = FBA_AUTO_LIMIT_DEFAULTS

/** A send inside every limit with every fact known: no exception at all. */
const cleanSend: FbaLimitSend = { units: 72, skus: [{ sku: 'A', units: 48, ownDaysAfter: 40 }, { sku: 'B', units: 24, ownDaysAfter: 30 }], estimateCents: 9_200, boxes: 3, pallets: 0 }
const cleanChecks = () => checkFbaLimits(cleanSend, limits, 50_000, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
const clean = (over: Partial<FbaExceptionFacts> = {}): FbaExceptionFacts => ({
  checks: cleanChecks(), lines: [{ sku: 'A', units: 48 }, { sku: 'B', units: 24 }],
  noFnsku: [], noCasePack: [], weightUnverified: [], hazmat: [], prep: { amazon: [], unset: [] }, stuckInbound: [],
  market: { termsAccepted: true, palletConfirmed: false, boxContentMode: 'API', capacity: { month: '2026-12', stale: false, staleDays: 3 } },
  carrier: { partnered: true, expiresAt: '2026-12-15T05:40:00.000Z' }, placement: { shipments: 1, max: 2 }, workingDay: { ok: true },
  now: NOW, ...over,
})
const codes = (list: FbaException[]) => list.map((e) => e.code)
const one = (list: FbaException[], code: FbaExceptionCode) => {
  const e = list.find((x) => x.code === code)
  if (!e) throw new Error(`no ${code} in ${codes(list).join(',')}`)
  return e
}

describe('fbaExceptionsFor', () => {
  it('a send with every fact known and inside every limit has no exception', () => {
    expect(fbaExceptionsFor(clean())).toEqual([])
    expect(primaryException([])).toBeNull()
  })

  it('every code has words, an override and is in the order once', () => {
    expect(new Set(FBA_EXCEPTION_CODES).size).toBe(FBA_EXCEPTION_CODES.length)
    for (const code of FBA_EXCEPTION_CODES) {
      expect(FBA_EXCEPTION_TITLES[code]).toBeTruthy()
      expect(['OWNER', 'ROLE', 'NEVER']).toContain(FBA_EXCEPTION_OVERRIDE[code])
    }
    expect(FBA_EXCEPTION_OVERRIDE.AMAZON_FEE_NONZERO).toBe('NEVER')
    expect(FBA_EXCEPTION_OVERRIDE.EUR_PER_SEND).toBe('OWNER')
    expect(FBA_EXCEPTION_OVERRIDE.EUR_PER_MONTH).toBe('OWNER')
    expect(isFbaExceptionCode('HAZMAT')).toBe(true)
    expect(isFbaExceptionCode('NOPE')).toBe(false)
  })

  it('missing facts are NEEDS_PERSON codes, never a silent pass', () => {
    const list = fbaExceptionsFor({ now: NOW })
    expect(list.length).toBeGreaterThan(10)
    expect(list.every((e) => e.pass === null && e.state === 'NEEDS_PERSON')).toBe(true)
    // Every code that rests on a fact shows up when the fact is absent (QUOTE_EXPIRED needs a quote first).
    expect(codes(list)).toEqual(FBA_EXCEPTION_CODES.filter((c) => c !== 'QUOTE_EXPIRED' && c !== 'PALLET'))
  })

  it('€ per send: Owner, three fixes with the €, a raise to the next €50', () => {
    const checks = checkFbaLimits({ ...cleanSend, estimateCents: 31_240 }, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const e = one(fbaExceptionsFor(clean({ checks })), 'EUR_PER_SEND')
    expect(e).toMatchObject({ pass: false, state: 'STOP', override: 'OWNER', limit: 25_000, value: 31_240, expiresAt: '2026-12-15T05:40:00.000Z' })
    expect(e.words).toContain('€312.40')
    expect(e.words).toContain('€62.40 over')
    expect(e.fixes.map((f) => [f.id, f.kind, f.who])).toEqual([
      ['APPROVE_ONCE', 'BOOK', 'OWNER'], ['SEND_LESS', 'LATER', 'ROLE'], ['RAISE_LIMIT', 'RAISE_LIMIT', 'OWNER'],
    ])
    expect(e.fixes[0]).toMatchObject({ picked: true, words: 'Approve once · book €312.40', comesWith: null })
    expect(e.fixes[1]).toMatchObject({ comesWith: 'Comes in a later build' })
    expect(e.fixes[2]).toMatchObject({ limitKey: 'sendEurCents', to: 35_000, words: 'Raise the limit to €350 a send' })
  })

  it('€ per send unknown (no quote yet) is NEEDS_PERSON with a wait fix', () => {
    const e = one(fbaExceptionsFor(clean({ checks: checkFbaLimits({ ...cleanSend, estimateCents: null }, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks })), 'EUR_PER_SEND')
    expect(e.pass).toBeNull()
    expect(e.fixes.map((f) => f.id)).toEqual(['GET_QUOTE', 'SKIP_TODAY'])
  })

  it('€ per month: wait for next month, raise to the next €100', () => {
    const checks = checkFbaLimits({ ...cleanSend, estimateCents: 9_200 }, limits, 144_640, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const e = one(fbaExceptionsFor(clean({ checks })), 'EUR_PER_MONTH')
    expect(e).toMatchObject({ pass: false, override: 'OWNER', value: 153_840 })
    expect(e.fixes.map((f) => f.id)).toEqual(['APPROVE_ONCE', 'WAIT_MONTH', 'RAISE_LIMIT'])
    expect(e.fixes[0].words).toBe('Approve once · €92')
    expect(e.fixes[1]).toMatchObject({ kind: 'SKIP_CARD', words: 'Send on 1 Jan' })
    expect(e.fixes[2].to).toBe(160_000)
  })

  it('units per send and units per SKU: send the limit now, approve once, raise', () => {
    const send: FbaLimitSend = { units: 450, skus: [{ sku: 'GALE-JKT-GRY-M', units: 168, ownDaysAfter: 40 }, { sku: 'B', units: 282, ownDaysAfter: 40 }], estimateCents: 9_200, boxes: 3, pallets: 0 }
    const checks = checkFbaLimits(send, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const list = fbaExceptionsFor(clean({ checks, lines: [{ sku: 'GALE-JKT-GRY-M', units: 168 }, { sku: 'B', units: 100 }] }))
    expect(one(list, 'UNITS_PER_SEND')).toMatchObject({ pass: false, override: 'ROLE' })
    const sku = one(list, 'UNITS_PER_SKU')
    expect(sku.fixes[0]).toMatchObject({ id: 'SET_UNITS', kind: 'SET_UNITS', words: 'Send 120 now', lines: [{ sku: 'GALE-JKT-GRY-M', units: 120 }] })
    expect(sku.fixes.find((f) => f.id === 'RAISE_LIMIT')).toMatchObject({ to: 290, who: 'OWNER' })
  })

  it('boxes over the limit offer a pallet (FB-18), approve once, split', () => {
    const checks = checkFbaLimits({ ...cleanSend, boxes: 23 }, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const e = one(fbaExceptionsFor(clean({ checks })), 'BOXES_PER_SEND')
    expect(e).toMatchObject({ pass: false, words: '23 boxes; your limit is 20 boxes.' })
    expect(e.fixes.map((f) => f.id)).toEqual(['BOOK_PALLET', 'ACCEPT_ONCE', 'SPLIT'])
  })

  it('pallets: over the limit is PALLETS_PER_SEND; within it a pallet always goes to a person (PALLET)', () => {
    const over = checkFbaLimits({ ...cleanSend, pallets: 3 }, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    expect(one(fbaExceptionsFor(clean({ checks: over })), 'PALLETS_PER_SEND').pass).toBe(false)
    const within = checkFbaLimits({ ...cleanSend, pallets: 1 }, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const list = fbaExceptionsFor(clean({ checks: within }))
    expect(codes(list)).not.toContain('PALLETS_PER_SEND')
    // The pallet path is not confirmed in the clean facts → a STOP.
    expect(one(list, 'PALLET')).toMatchObject({ pass: false })
    const confirmed = fbaExceptionsFor(clean({ checks: within, market: { ...clean().market!, palletConfirmed: true } }))
    expect(one(confirmed, 'PALLET')).toMatchObject({ pass: null, state: 'NEEDS_PERSON' })
  })

  it('FB-18: "Book the pallet" is a BOOK fix (the role) only with the pallet path confirmed AND the server switch on', () => {
    const within = checkFbaLimits({ ...cleanSend, pallets: 1 }, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const boxes = checkFbaLimits({ ...cleanSend, boxes: 23 }, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const kind = (palletConfirmed: boolean, palletQuotes: boolean | undefined, checks = within, code: 'PALLET' | 'BOXES_PER_SEND' = 'PALLET') =>
      one(fbaExceptionsFor(clean({ checks, market: { ...clean().market!, palletConfirmed, palletQuotes } })), code).fixes.find((f) => f.id === 'BOOK_PALLET')
    expect(kind(true, true)).toMatchObject({ kind: 'BOOK', who: 'ROLE', comesWith: null })
    expect(kind(true, true, boxes, 'BOXES_PER_SEND')).toMatchObject({ kind: 'BOOK', who: 'ROLE' })
    expect(kind(true, false)).toMatchObject({ kind: 'LATER', comesWith: 'Pallets are off for this market: pallet quotes are switched off on this server' })
    expect(kind(true, undefined)).toMatchObject({ kind: 'LATER', comesWith: 'Pallets are off for this market: pallet quotes are switched off on this server' })
    expect(kind(false, true)).toMatchObject({ kind: 'LATER', comesWith: 'Pallets are off for this market: partnered pallet carrier not confirmed' })
    expect(kind(false, false)!.effect).toContain('Pallets are off for this market: partnered pallet carrier not confirmed; pallet quotes are switched off on this server')
    expect(kind(false, false)!.effect).not.toContain('FB-18')
  })

  it('the Amazon fee is fixed: NEVER, and prep by us is offered for the SKUs Amazon preps', () => {
    const checks = checkFbaLimits(cleanSend, limits, 0, { dataAgeHours: 1, amazonFeeCents: 1_368, capacity: { fits: true } }).checks
    const list = fbaExceptionsFor(clean({ checks, prep: { amazon: ['XAVIA-HLM-WHT-M', 'XAVIA-HLM-WHT-L'], unset: [] } }))
    const fee = one(list, 'AMAZON_FEE_NONZERO')
    expect(fee).toMatchObject({ pass: false, override: 'NEVER', value: 1_368 })
    expect(fee.fixes.map((f) => [f.id, f.kind])).toEqual([['PREP_BY_US', 'SET_PREP_OWNER'], ['ACCEPT_FEE_ONCE', 'BOOK'], ['LEAVE_OUT', 'SKIP_LINES']])
    expect(fee.fixes[1].words).toBe('Accept €13.68 once')
    expect(fee.fixes.some((f) => f.kind === 'RAISE_LIMIT')).toBe(false)
    expect(one(list, 'PREP_OWNER')).toMatchObject({ pass: false, skus: ['XAVIA-HLM-WHT-M', 'XAVIA-HLM-WHT-L'] })
    // The fee comes before prep in the order, so it is the card's code.
    expect(primaryException(list)?.code).toBe('AMAZON_FEE_NONZERO')
  })

  it('prep owner not set is NEEDS_PERSON', () => {
    expect(one(fbaExceptionsFor(clean({ prep: { amazon: [], unset: ['A'] } })), 'PREP_OWNER')).toMatchObject({ pass: null, skus: ['A'] })
  })

  it('capacity: not fitting stops; not typed or stale is NEEDS_PERSON', () => {
    const checks = checkFbaLimits(cleanSend, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: false, words: '1.4 m³ needed, 0.6 m³ left' } }).checks
    const cap = one(fbaExceptionsFor(clean({ checks })), 'CAPACITY')
    expect(cap).toMatchObject({ pass: false, words: '1.4 m³ needed, 0.6 m³ left' })
    expect(cap.fixes.map((f) => f.id)).toEqual(['SEND_WHAT_FITS', 'WAIT_MONTH', 'OPEN_SETTINGS'])
    const untyped = one(fbaExceptionsFor(clean({ market: { ...clean().market!, capacity: null } })), 'CAPACITY')
    expect(untyped).toMatchObject({ pass: null })
    expect(untyped.words).toContain('No capacity typed')
    const stale = one(fbaExceptionsFor(clean({ market: { ...clean().market!, capacity: { month: '2026-12', stale: true, staleDays: 40 } } })), 'CAPACITY')
    expect(stale.words).toContain('40 d ago')
  })

  it('own floor: send what keeps the floor, send anyway, order more', () => {
    const send: FbaLimitSend = { units: 48, skus: [{ sku: 'AIREON-VEST-YEL-L', units: 48, ownDaysAfter: 5.2 }], estimateCents: 9_200, boxes: 2, pallets: 0 }
    const checks = checkFbaLimits(send, limits, 0, { dataAgeHours: 1, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const e = one(fbaExceptionsFor(clean({ checks, lines: [{ sku: 'AIREON-VEST-YEL-L', units: 48, keepFloorUnits: 24 }] })), 'OWN_FLOOR')
    expect(e).toMatchObject({ pass: false, skus: ['AIREON-VEST-YEL-L'] })
    expect(e.fixes.map((f) => f.id)).toEqual(['SET_UNITS', 'ACCEPT_ONCE', 'OPEN_REPLENISHMENT'])
    expect(e.fixes[0]).toMatchObject({ words: 'Send 24 · keeps the floor', lines: [{ sku: 'AIREON-VEST-YEL-L', units: 24 }] })
  })

  it('data stale: NEVER, run now comes later', () => {
    const checks = checkFbaLimits(cleanSend, limits, 0, { dataAgeHours: 9, amazonFeeCents: 0, capacity: { fits: true } }).checks
    const list = fbaExceptionsFor(clean({ checks }))
    expect(one(list, 'DATA_STALE')).toMatchObject({ pass: false, override: 'NEVER' })
    expect(one(list, 'DATA_STALE').fixes[0]).toMatchObject({ id: 'RUN_NOW', kind: 'LATER' })
    expect(primaryException(list)?.code).toBe('DATA_STALE')
  })

  it('SKU facts: hazmat, no FNSKU, no case pack, weight not verified', () => {
    const list = fbaExceptionsFor(clean({ hazmat: ['XAVIA-CHAIN-SPRAY'], noFnsku: ['GALE-GLV-RED-S'], noCasePack: ['MOSS-TRS-OLV-32'], weightUnverified: ['A'] }))
    expect(codes(list)).toEqual(['HAZMAT', 'NO_FNSKU', 'NO_CASE_PACK', 'WEIGHT_UNVERIFIED'])
    expect(one(list, 'HAZMAT')).toMatchObject({ override: 'NEVER', skus: ['XAVIA-CHAIN-SPRAY'] })
    expect(one(list, 'HAZMAT').fixes.map((f) => f.id)).toEqual(['OWN_CARRIER', 'LEAVE_OUT'])
    expect(one(list, 'NO_FNSKU').fixes.map((f) => [f.id, f.kind, f.page ?? null])).toEqual([['OPEN_LISTING', 'OPEN', 'LISTING'], ['LEAVE_OUT', 'SKIP_LINES', null]])
    expect(one(list, 'NO_CASE_PACK').fixes.map((f) => f.id)).toEqual(['OPEN_CASE_PACK', 'SEND_LOOSE', 'LEAVE_OUT'])
  })

  it('market facts: terms not ticked (Owner), no partnered carrier, manual box count', () => {
    const list = fbaExceptionsFor(clean({
      market: { termsAccepted: false, palletConfirmed: true, boxContentMode: 'MANUAL', capacity: { month: '2026-12', stale: false, staleDays: 1 } },
      carrier: { partnered: false, expiresAt: null },
    }))
    expect(codes(list)).toEqual(['TERMS_NOT_ACCEPTED', 'PCP_UNAVAILABLE', 'MANUAL_BOX_COUNT'])
    expect(one(list, 'TERMS_NOT_ACCEPTED')).toMatchObject({ override: 'OWNER', pass: false })
    expect(one(list, 'TERMS_NOT_ACCEPTED').fixes[0]).toMatchObject({ who: 'OWNER', page: 'FBA_SETTINGS' })
  })

  it('stuck inbound, placement split, quote expired, not a working day', () => {
    const list = fbaExceptionsFor(clean({
      stuckInbound: [{ sku: 'A', since: '2026-10-01T00:00:00.000Z' }],
      placement: { shipments: 3, max: 2 },
      carrier: { partnered: true, expiresAt: '2026-12-14T05:00:00.000Z' },
      workingDay: { ok: false, words: 'Saturday: no working day starts inside the void window' },
    }))
    expect(codes(list)).toEqual(['STUCK_INBOUND', 'PLACEMENT_SPLIT', 'QUOTE_EXPIRED', 'NOT_WORKING_DAY'])
    expect(one(list, 'STUCK_INBOUND').words).toContain('since 2026-10-01')
    expect(one(list, 'PLACEMENT_SPLIT').fixes.map((f) => f.id)).toEqual(['APPROVE_SPLIT', 'ASK_AGAIN', 'OPEN_RULE'])
    expect(one(list, 'NOT_WORKING_DAY').words).toContain('Saturday')
  })

  it('limits not checked at all: every limit code is NEEDS_PERSON', () => {
    const list = fbaExceptionsFor(clean({ checks: null }))
    expect(codes(list)).toEqual(['DATA_STALE', 'AMAZON_FEE_NONZERO', 'CAPACITY', 'OWN_FLOOR', 'EUR_PER_SEND', 'EUR_PER_MONTH', 'UNITS_PER_SEND', 'UNITS_PER_SKU', 'BOXES_PER_SEND', 'PALLETS_PER_SEND'])
    expect(list.every((e) => e.pass === null)).toBe(true)
  })

  it('every exception: one code, the first fix picked, 1–3 fixes, LATER fixes name their PR (FB-18 or later); QUOTE / BOOK are real (FB-17)', () => {
    const facts = fbaExceptionsFor({ now: NOW })
    const stops = fbaExceptionsFor(clean({
      checks: checkFbaLimits({ units: 500, skus: [{ sku: 'A', units: 500, ownDaysAfter: 1 }], estimateCents: 40_000, boxes: 30, pallets: 3 }, limits, 140_000, { dataAgeHours: 9, amazonFeeCents: 100, capacity: { fits: false } }).checks,
      lines: [{ sku: 'A', units: 500, keepFloorUnits: 10 }],
      hazmat: ['A'], noFnsku: ['A'], noCasePack: ['A'], weightUnverified: ['A'], prep: { amazon: ['A'], unset: [] }, stuckInbound: [{ sku: 'Z', since: NOW }],
      market: { termsAccepted: false, palletConfirmed: false, boxContentMode: 'MANUAL', capacity: { month: '2026-12', stale: false, staleDays: 1 } },
      carrier: { partnered: false, expiresAt: '2026-12-14T05:00:00.000Z' }, placement: { shipments: 3, max: 2 }, workingDay: { ok: false },
    }))
    // Every code but PALLET (pallets over the limit is PALLETS_PER_SEND) appears as a STOP.
    expect(codes(stops)).toEqual(FBA_EXCEPTION_CODES.filter((c) => c !== 'PALLET'))
    expect(stops.every((e) => e.pass === false)).toBe(true)
    for (const e of [...facts, ...stops]) {
      expect(e.fixes.length).toBeGreaterThanOrEqual(1)
      expect(e.fixes.length).toBeLessThanOrEqual(3)
      expect(e.fixes.filter((f) => f.picked).map((f) => f.id)).toEqual([e.fixes[0].id])
      for (const f of e.fixes) {
        if (f.kind === 'LATER' && f.id === 'BOOK_PALLET') expect(f.comesWith).toMatch(/^Pallets are off for this market: /)
        else if (f.kind === 'LATER') expect(['Comes after go-live', 'Comes in a later build']).toContain(f.comesWith)
        else expect(f.comesWith).toBeNull()
        if (f.kind === 'RAISE_LIMIT') expect(f.who).toBe('OWNER')
      }
    }
    expect(primaryException(stops)?.code).toBe('DATA_STALE')
  })
})

describe('primaryException', () => {
  it('the first STOP in card order beats an earlier NEEDS_PERSON', () => {
    const list = [
      { code: 'EUR_PER_SEND' as const, pass: false as const },
      { code: 'AMAZON_FEE_NONZERO' as const, pass: null },
      { code: 'NOT_WORKING_DAY' as const, pass: false as const },
    ]
    expect(primaryException(list)?.code).toBe('EUR_PER_SEND')
    expect(primaryException([{ code: 'NOT_WORKING_DAY' as const, pass: null }, { code: 'AMAZON_FEE_NONZERO' as const, pass: null }])?.code).toBe('AMAZON_FEE_NONZERO')
  })
})

describe('fbaRaiseTo / fbaExceptionsOf', () => {
  it('rounds raises like the boards', () => {
    expect(fbaRaiseTo('sendEurCents', 31_240)).toBe(35_000)
    expect(fbaRaiseTo('monthEurCents', 153_840)).toBe(160_000)
    expect(fbaRaiseTo('skuUnits', 168)).toBe(170)
    expect(fbaRaiseTo('sendBoxes', 23)).toBe(23)
    expect(fbaRaiseTo('sendPallets', 30)).toBeNull()
  })
  it('reads stored exceptions back in card order, dropping junk', () => {
    const list = fbaExceptionsFor(clean({ hazmat: ['A'], noFnsku: ['B'] }))
    expect(fbaExceptionsOf([...list].reverse().concat([{ code: 'X' } as never, null as never])).map((e) => e.code)).toEqual(['HAZMAT', 'NO_FNSKU'])
    expect(fbaExceptionsOf('nope')).toEqual([])
  })
})
