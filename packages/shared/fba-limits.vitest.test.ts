/**
 * FBA v3 FB-11 — the limits Auto keeps (F32 F33 F34 F38): defaults, a rule only narrows, every limit passes and stops,
 * the Amazon fee above €0 always stops, a missing fact is NEEDS_PERSON (never PASS), pallets always go to a person.
 */
import { describe, expect, it } from 'vitest'
import { FBA_EXCEPTION_CODES } from './fba-exceptions.js'
import {
  FBA_AUTO_LIMIT_DEFAULTS, checkFbaLimits, effectiveFbaLimits, euros, fbaChecksOf, fbaLimitsOf, fbaRuleLimitsOf, ruleLimitsAboveBusiness,
  type FbaLimitFacts, type FbaLimitSend,
} from './fba-limits.js'

const L = { ...FBA_AUTO_LIMIT_DEFAULTS }
/** A send every limit holds for: €86.40, 204 u, 9 boxes, no pallet, fee €0, fits, 20 d own, data 2 h. */
const SEND: FbaLimitSend = {
  units: 204, estimateCents: 8_640, boxes: 9, pallets: 0,
  skus: [{ sku: 'GALE-M', units: 96, ownDaysAfter: 20 }, { sku: 'GALE-L', units: 60, ownDaysAfter: 30 }, { sku: 'GALE-S', units: 48, ownDaysAfter: null }],
}
const FACTS: FbaLimitFacts = { amazonFeeCents: 0, dataAgeHours: 2, capacity: { fits: true } }
const check = (send: Partial<FbaLimitSend> = {}, facts: Partial<FbaLimitFacts> = {}, month = 64_640, limits = L) =>
  checkFbaLimits({ ...SEND, ...send }, limits, month, { ...FACTS, ...facts })
const line = (r: ReturnType<typeof check>, code: string) => r.checks.find((c) => c.code === code)!

describe('limits', () => {
  it('the defaults are the Owner\'s: €250 a send, €1,500 a month, 400 u, 120 a SKU, 20 boxes, 2 pallets, 14 d, 6 h', () => {
    expect(FBA_AUTO_LIMIT_DEFAULTS).toEqual({ sendEurCents: 25_000, monthEurCents: 150_000, sendUnits: 400, skuUnits: 120, sendBoxes: 20, sendPallets: 2, ownFloorDays: 14, dataMaxHours: 6 })
    expect(fbaLimitsOf({})).toEqual(FBA_AUTO_LIMIT_DEFAULTS)
    expect(fbaLimitsOf(null)).toEqual(FBA_AUTO_LIMIT_DEFAULTS)
  })

  it('stored values lay over the defaults; a wrong stored value keeps the default', () => {
    expect(fbaLimitsOf({ sendEurCents: 20_000, sendUnits: 'x', dataMaxHours: 99, ownFloorDays: 21 })).toEqual({ ...L, sendEurCents: 20_000, ownFloorDays: 21 })
    expect(fbaRuleLimitsOf({ skuUnits: 60, sendBoxes: -1, nope: 3 })).toEqual({ skuUnits: 60 })
  })

  it('a rule only narrows: the lower of business and rule counts; a rule value above the business is named in words', () => {
    expect(effectiveFbaLimits(L, { skuUnits: 60, sendEurCents: 30_000 })).toEqual({ ...L, skuUnits: 60 })
    expect(ruleLimitsAboveBusiness({ skuUnits: 60 }, L)).toEqual([])
    expect(ruleLimitsAboveBusiness({ sendEurCents: 30_000, skuUnits: 121 }, L)).toEqual([
      { key: 'sendEurCents', value: 30_000, limit: 25_000, words: '€ per send: €300 is above the business limit €250. A rule may set lower limits, never higher.' },
      { key: 'skuUnits', value: 121, limit: 120, words: 'Units per SKU: 121 u is above the business limit 120 u. A rule may set lower limits, never higher.' },
    ])
  })

  it('euros in the boards\' words', () => {
    expect([euros(25_000), euros(8_640), euros(150_000), euros(238_840), euros(0)]).toEqual(['€250', '€86.40', '€1,500', '€2,388.40', '€0'])
  })
})

describe('checkFbaLimits', () => {
  it('PASS: every limit holds, each check in one sentence', () => {
    const r = check()
    expect(r.verdict).toBe('PASS')
    expect(r.words).toBe('Inside every limit')
    expect([r.held, r.total]).toEqual([10, 10])
    expect(r.checks.map((c) => [c.code, c.pass, c.words])).toEqual([
      ['EUR_PER_SEND', true, '€86.40 within €250 a send'],
      ['EUR_PER_MONTH', true, '€646.40 used + €86.40 within €1,500 a month'],
      ['UNITS_PER_SEND', true, '204 u within 400 a send'],
      ['UNITS_PER_SKU', true, 'largest SKU 96 u within 120 a SKU'],
      ['BOXES_PER_SEND', true, '9 boxes within 20 a send'],
      ['PALLETS_PER_SEND', true, 'No pallet'],
      ['AMAZON_FEE', true, 'Amazon fee €0'],
      ['CAPACITY', true, 'Fits the capacity left this month'],
      ['OWN_FLOOR', true, 'Own stock keeps 20 d or more (floor 14 d)'],
      ['DATA_FRESH', true, 'FBA stock read 2 h ago, within 6 h'],
    ])
  })

  it.each([
    ['€ per send (even by €0.01)', { estimateCents: 25_001 }, {}, 64_640, 'EUR_PER_SEND', '€250.01 over €250 a send', 'OWNER'],
    ['€ per month', { estimateCents: 8_640 }, {}, 145_000, 'EUR_PER_MONTH', '€1,450 used + €86.40 over €1,500 a month', 'OWNER'],
    ['units per send', { units: 401 }, {}, 0, 'UNITS_PER_SEND', '401 u over 400 a send', 'ROLE'],
    ['units per SKU', { skus: [{ sku: 'GALE-M', units: 121, ownDaysAfter: 30 }] }, {}, 0, 'UNITS_PER_SKU', 'GALE-M 121 u over 120 a SKU', 'ROLE'],
    ['boxes per send', { boxes: 21 }, {}, 0, 'BOXES_PER_SEND', '21 boxes over 20 a send', 'ROLE'],
    ['pallets per send', { pallets: 3 }, {}, 0, 'PALLETS_PER_SEND', '3 pallets over 2 a send', 'ROLE'],
    ['an Amazon fee above €0', {}, { amazonFeeCents: 38 }, 0, 'AMAZON_FEE', 'Amazon fee €0.38 above €0 stops (fixed)', 'NEVER'],
    ['capacity', {}, { capacity: { fits: false, words: 'Standard 26 of 25 m³' } }, 0, 'CAPACITY', 'Standard 26 of 25 m³', 'ROLE'],
    ['own floor', { skus: [{ sku: 'GALE-M', units: 96, ownDaysAfter: 9 }] }, {}, 0, 'OWN_FLOOR', 'GALE-M keeps 9 d of own sales, below the 14 d floor', 'ROLE'],
    ['data older than 6 h', {}, { dataAgeHours: 7 }, 0, 'DATA_FRESH', 'FBA stock read 7 h ago, older than 6 h', 'ROLE'],
  ])('STOP: %s', (_name, send, facts, month, code, words, override) => {
    const r = check(send as Partial<FbaLimitSend>, facts as Partial<FbaLimitFacts>, month as number)
    expect(r.verdict).toBe('STOP')
    expect(line(r, code as string)).toMatchObject({ pass: false, words, override })
    expect(r.words).toBe(words)
    expect(r.held).toBe(r.total - 1)
  })

  it('at the limit holds (≤): €250 a send, €1,500 a month, 400 u, 120 a SKU, 20 boxes, 6 h, 14 d', () => {
    const r = check({ estimateCents: 25_000, units: 400, boxes: 20, skus: [{ sku: 'A', units: 120, ownDaysAfter: 14 }] }, { dataAgeHours: 6 }, 125_000)
    expect(r.verdict).toBe('PASS')
  })

  it.each([
    ['no carrier quote', { estimateCents: null }, {}, 'EUR_PER_SEND', 'No carrier quote yet: € per send not known'],
    ['boxes not counted', { boxes: undefined }, {}, 'BOXES_PER_SEND', 'Boxes not counted yet'],
    ['pallets not known', { pallets: undefined }, {}, 'PALLETS_PER_SEND', 'Pallets not known yet'],
    ['a pallet within the limit (always a person)', { pallets: 1 }, {}, 'PALLETS_PER_SEND', '1 pallet: pallets always go to a person'],
    ['the Amazon fee missing', {}, { amazonFeeCents: undefined }, 'AMAZON_FEE', 'Amazon fee not known yet: a person decides'],
    ['capacity not known', {}, { capacity: null }, 'CAPACITY', 'Capacity left this month not known yet'],
    ['own stock not known', { skus: [{ sku: 'X', units: 10 }] }, {}, 'OWN_FLOOR', 'Own stock after the send not known for X'],
    ['data age not known', {}, { dataAgeHours: null }, 'DATA_FRESH', 'Age of the FBA stock read not known'],
  ])('NEEDS_PERSON, never PASS: %s', (_name, send, facts, code, words) => {
    const r = check(send as Partial<FbaLimitSend>, facts as Partial<FbaLimitFacts>)
    expect(r.verdict).toBe('NEEDS_PERSON')
    expect(line(r, code as string)).toMatchObject({ pass: null, words })
  })

  it('a STOP beats a missing fact; an exception (FB-13) is a person\'s', () => {
    expect(check({ units: 500 }, { amazonFeeCents: undefined }).verdict).toBe('STOP')
    const r = check({}, { exceptions: [{ code: 'PREP_REQUIRED', words: 'Amazon prep on 36 helmets' }] })
    expect(r.verdict).toBe('NEEDS_PERSON')
    expect(r.checks.at(-1)).toEqual({ code: 'PREP_REQUIRED', limit: null, value: null, pass: null, override: 'ROLE', words: 'Amazon prep on 36 helmets' })
  })

  it('an exception on a limit that held takes that limit\'s line: one line per code, not known, and the count is right', () => {
    const r = check({}, { exceptions: [{ code: 'CAPACITY', words: 'Capacity typed 40 d ago' }, { code: 'HAZMAT', words: 'UN1950' }] })
    expect(r.checks.filter((c) => c.code === 'CAPACITY')).toEqual([{ code: 'CAPACITY', limit: null, value: null, pass: null, override: 'ROLE', words: 'Capacity typed 40 d ago' }])
    expect(r).toMatchObject({ verdict: 'NEEDS_PERSON', held: 9, total: 11 })
    // A limit that stopped stays stopped, with its own words.
    const over = check({}, { capacity: { fits: false, words: '1.4 m³ needed' }, exceptions: [{ code: 'CAPACITY', words: 'Capacity typed 40 d ago' }] })
    expect(over).toMatchObject({ verdict: 'STOP', held: 9, total: 10 })
    expect(line(over, 'CAPACITY')).toMatchObject({ pass: false, words: '1.4 m³ needed' })
  })

  it('no exception code can make a second line', () => {
    const exceptions = [...FBA_EXCEPTION_CODES, ...FBA_EXCEPTION_CODES].map((code) => ({ code, words: code }))
    const codes = check({}, { exceptions }).checks.map((c) => c.code)
    expect(codes).toEqual([...new Set(codes)])
  })

  it('a decision stored with two lines for one limit reads as one: stopped, then not known, then held', () => {
    const row = (pass: boolean | null, words: string, value: number | null = null) => ({ code: 'CAPACITY', limit: null, value, pass, words, override: 'ROLE' as const })
    const other = { ...row(true, 'fee'), code: 'AMAZON_FEE' }
    expect(fbaChecksOf([row(true, 'fits', 3), other, row(null, 'old')])).toEqual([row(null, 'old', 3), other])
    expect(fbaChecksOf([row(null, 'old'), row(false, 'too big')])).toEqual([row(false, 'too big')])
    expect(fbaChecksOf([row(false, 'too big'), row(true, 'fits')])).toEqual([row(false, 'too big')])
    expect([fbaChecksOf(null), fbaChecksOf({}), fbaChecksOf([null, 3, { words: 'no code' }])]).toEqual([[], [], []])
  })

  it('a rule\'s narrower limit is what the check keeps', () => {
    const r = check({}, {}, 0, effectiveFbaLimits(L, { skuUnits: 60 }))
    expect(line(r, 'UNITS_PER_SKU')).toMatchObject({ pass: false, limit: 60, words: 'GALE-M 96 u over 60 a SKU' })
  })

  it('the fee stop is fixed: no limit can raise it', () => {
    const generous = { ...L, sendEurCents: 1_000_000, monthEurCents: 10_000_000 }
    expect(check({}, { amazonFeeCents: 1 }, 0, generous).verdict).toBe('STOP')
  })
})
