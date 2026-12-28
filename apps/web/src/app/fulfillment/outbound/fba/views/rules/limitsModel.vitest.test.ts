/**
 * FBA v3 FW-21 — the limits (F32 card, F33 window, Turn on Auto) and the F32 / F34 rule words: the server's answers read
 * honestly, only what changed is sent, a € raise is the Owner's, the replay drawn per night, capacity per market.
 */
import { describe, expect, it } from 'vitest'

import {
  autoRequirements, readTried, capacityBodies, capacityForm, capacityNote, limitRows, limitsBody, limitsForm, limitsSaveHeld, monthWordsOf,
  proposedLimits, raisedMoney, readLimitsView, readMarketSettings, readReplay, replayDays, romeMonth, typedValue,
} from './limitsModel'
import { coverFromTarget, minMaxWords, readRule, ruleAutoHeld, rulesCountV3, scheduleWords, sendAsWords, targetCoverText, termsNote } from './ruleEditorModel'
import { ruleWindowOf } from './rulesModel'
import type { TodayAnswer } from '../today/todayModel'

const LIMITS = {
  limits: { sendEurCents: 25_000, monthEurCents: 150_000, sendUnits: 400, skuUnits: 120, sendBoxes: 20, sendPallets: 2, ownFloorDays: 14, dataMaxHours: 6 },
  defaults: { sendEurCents: 25_000, monthEurCents: 150_000, sendUnits: 400, skuUnits: 120, sendBoxes: 20, sendPallets: 2, ownFloorDays: 14, dataMaxHours: 6 },
  set: ['sendEurCents'], source: 'BUSINESS', words: {}, fixed: { amazonFeeStopCents: 0, palletsToAPerson: true },
  who: { raiseMoney: 'OWNER', other: 'inbound.manage' }, month: { from: '2026-11-30T23:00:00.000Z', usedCents: 64_640, leftCents: 85_360 }, autoSwitch: false,
}
const MARKETS = {
  markets: [
    { marketplace: 'IT', active: true, termsAccepted: true, partneredTermsAcceptedAt: '2026-12-03T10:00:00.000Z', palletPcpConfirmed: false, capacity: { '2026-12': { m3ByType: { STANDARD: 25, OVERSIZE: 6 }, enteredAt: '2026-12-01T09:00:00Z', enteredBy: 'o' } } },
    { marketplace: 'ES', active: true, termsAccepted: false, partneredTermsAcceptedAt: null, palletPcpConfirmed: false, capacity: {} },
  ],
  storageTypes: ['STANDARD', 'OVERSIZE', 'APPAREL', 'FOOTWEAR', 'EXTRA_LARGE'],
}
const NOW = Date.parse('2026-12-15T07:31:00.000Z')

describe('the limits read and the window', () => {
  const l = readLimitsView(200, LIMITS)
  it('reads the limits, the month and the switch; a refusal throws the server sentence', () => {
    expect(l.limits.sendEurCents).toBe(25_000)
    expect(l.source).toBe('BUSINESS')
    expect(l.set).toEqual(['sendEurCents'])
    expect(l.month.usedCents).toBe(64_640)
    expect(l.autoSwitch).toBe(false)
    expect(() => readLimitsView(403, { ok: false, error: 'No access' })).toThrow('No access')
  })
  it('types euros and sends whole cents, only the keys that changed', () => {
    const form = limitsForm(l.limits)
    expect(form.sendEurCents).toBe('250')
    expect(typedValue('sendEurCents', '86,40')).toBe(8_640)
    expect(typedValue('sendUnits', '4.5')).toBeNaN()
    expect(limitsBody(l.limits, form)).toEqual({})
    expect(limitsBody(l.limits, { ...form, sendEurCents: '200', sendUnits: '300' })).toEqual({ sendEurCents: 20_000, sendUnits: 300 })
    // Not a number: sent as typed, so the server's sentence says why.
    expect(limitsBody(l.limits, { ...form, sendBoxes: 'ten' })).toEqual({ sendBoxes: 'ten' })
    // Nothing the fee stop is ever sent.
    expect(Object.keys(limitsBody(l.limits, { ...form, sendEurCents: '1' })).some((k) => /fee/i.test(k))).toBe(false)
  })
  it('holds a € raise for anyone but the Owner, with the words; lowering is anyone’s', () => {
    const form = limitsForm(l.limits)
    expect(raisedMoney(l.limits, { sendEurCents: 30_000 })).toEqual(['€ per send €250 → €300'])
    expect(limitsSaveHeld({ saved: l.limits, form: { ...form, sendEurCents: '300' }, isOwner: false })).toMatch(/^Only the Owner raises a € limit \(€ per send €250 → €300\)/)
    expect(limitsSaveHeld({ saved: l.limits, form: { ...form, sendEurCents: '300' }, isOwner: true })).toBeNull()
    expect(limitsSaveHeld({ saved: l.limits, form: { ...form, sendEurCents: '200' }, isOwner: false })).toBeNull()
    expect(limitsSaveHeld({ saved: l.limits, form, isOwner: true })).toBe('No changes to save.')
    expect(limitsSaveHeld({ saved: l.limits, form, isOwner: true, capacityChanged: true })).toBeNull()
    expect(limitsSaveHeld({ saved: l.limits, form: { ...form, sendUnits: ' ' }, isOwner: true })).toMatch(/^Type a number for Units per send/)
    expect(limitsSaveHeld({ saved: null, form: null, isOwner: true })).toMatch(/^Reading/)
  })
  it('replays only the typed numbers that differ', () => {
    const form = limitsForm(l.limits)
    expect(proposedLimits(l.limits, { ...form, sendEurCents: '300', sendUnits: 'x' })).toEqual({ sendEurCents: 30_000 })
  })
  it('the F32 rows: the month used and left, the fixed rules, capacity in the server’s words while the m³ at Amazon is not known', () => {
    const today = {
      capacity: { markets: [{ market: 'IT', month: '2026-12', typed: true, enteredAt: '2026-12-01T09:00:00Z', staleDays: 14, stale: false, types: [{ type: 'STANDARD', limitM3: 25, atAmazonM3: null, bookedLastNightM3: null, leftM3: null }] }], comingLater: { atAmazonM3: 'Nexus has no source for the m³ at Amazon yet' } },
      voidWindows: [{ planId: 'p', carrier: 'UPS', mode: 'PARCEL', amountCents: 8_640, bookedBy: 'AUTO', voidableUntil: null, msLeft: null, urgent: false }],
    } as unknown as TodayAnswer
    const rows = limitRows(l, today, 'FBA stock read 01:40')
    expect(rows.find((r) => r.id === 'month')?.note).toBe('€646.40 used · €853.60 left')
    expect(rows.find((r) => r.id === 'send')?.note).toBe('booked now: €86.40')
    expect(rows.find((r) => r.id === 'fee')?.value).toBe('any fee above €0 stops')
    expect(rows.find((r) => r.id === 'capacity')?.note).toBe('Standard limit 25 m³ (at Amazon: Nexus has no source for the m³ at Amazon yet)')
    expect(rows.find((r) => r.id === 'data')?.note).toBe('FBA stock read 01:40')
    expect(capacityNote([])).toBe('No rule is on: no market to show')
    expect(monthWordsOf(l, NOW)).toBe('of €1,500 this month · resets 1 Jan')
  })
})

describe('the replay', () => {
  it('stacks each night: inside every limit, and would stop (or wait) for a person', () => {
    const r = readReplay(200, {
      from: '2026-11-16', to: '2026-12-15', largestSendCents: 24_100, monthUsedCents: 64_640, words: '31 sends would have gone by themselves …',
      nights: [{ day: '2026-12-14', sends: [{ verdict: 'PASS' }, { verdict: 'STOP' }, { verdict: 'NEEDS_PERSON' }] }, { day: '2026-12-15', sends: [] }],
    })
    expect(r.nights[0]).toEqual({ day: '2026-12-14', go: 1, stop: 1, open: 1 })
    const days = replayDays(r)
    expect(days[0]).toEqual({ id: '2026-12-14', value: 3, parts: { go: 1, stop: 2 }, label: '14 Dec: 1 inside every limit, 2 would stop for a person' })
    expect(days[1].label).toBe('15 Dec: no send')
    expect(() => readReplay(400, { error: 'sendUnits must be a whole number' })).toThrow('sendUnits must be a whole number')
  })
})

describe('capacity per market and Turn on Auto', () => {
  const m = readMarketSettings(200, MARKETS)
  it('one PUT per market whose capacity changed, this month only', () => {
    const month = romeMonth(NOW)
    expect(month).toBe('2026-12')
    const form = capacityForm(m, month)
    expect(form.IT).toEqual({ STANDARD: '25', OVERSIZE: '6', APPAREL: '' })
    expect(capacityBodies(m, form, month)).toEqual([])
    expect(capacityBodies(m, { ...form, ES: { ...form.ES, STANDARD: '10' } }, month)).toEqual([{ market: 'ES', body: { capacity: [{ month: '2026-12', m3ByType: { STANDARD: 10 } }] } }])
  })
  it('the days on Propose and the decided cards are the server’s count: enough, too few, or not known', () => {
    const at = (daysOnPropose: number | null, decidedCards: number) => autoRequirements({ limits: null, markets: null, autoSwitch: true, now: NOW, tried: readTried(200, { turnOnAuto: { daysOnPropose, decidedCards, words: `${daysOnPropose} days on Propose` } }) }).find((r) => r.id === 'propose')
    expect(at(20, 12)).toMatchObject({ state: 'ok', sub: '20 days on Propose' })
    expect(at(20, 3)!.state).toBe('warn')
    expect(at(null, 12)!.state).toBe('unknown')
    expect(() => readTried(500, null)).toThrow()
  })
  it('shows every requirement; what was not read says so', () => {
    const reqs = autoRequirements({ limits: readLimitsView(200, LIMITS), markets: m, autoSwitch: false, now: NOW })
    const by = Object.fromEntries(reqs.map((r) => [r.id, r]))
    expect(by.terms.state).toBe('warn')
    expect(by.terms.sub).toBe('IT ticked 3 Dec · ES not yet: that market stays Propose')
    expect(by.propose.state).toBe('unknown')
    expect(by.limits.sub).toBe('€250 a send · €1,500 a month · 400 u · 20 boxes')
    expect(by.writes.state).toBe('warn')
    expect(by.capacity.title).toBe('Capacity limits typed for December')
    expect(by.capacity.sub).toBe('Standard, Oversize · not typed for ES')
  })
})

describe('the v3 rules table and the rule window (F32, F34)', () => {
  const rule = readRule({
    id: 'r1', name: 'IT · every brand', level: 'AUTO', scope: 'BUSINESS', market: 'IT', fromLocationIds: ['w1'], from: [{ id: 'w1', code: 'IT-MAIN' }],
    brands: [], productTypes: [], productIds: [], trigger: { reorderPoint: true }, overrides: { packMode: 'LOOSE_ONLY' }, maxUnitsPerSku: null, minLineUnits: 12,
  })!
  it('reads a rule at Auto within limits as Auto (not Off)', () => {
    expect(rule.level).toBe('AUTO')
  })
  it('says send as, min – max, schedule and the count in the board’s words', () => {
    expect(sendAsWords(rule, 'CASE_AND_LOOSE')).toBe('Units')
    expect(sendAsWords({ overrides: {} }, 'CASE_ONLY')).toBe('Cartons')
    expect(minMaxWords(rule, 120)).toBe('12 – 120')
    expect(scheduleWords(rule, true)).toBe('Nightly + low stock')
    expect(scheduleWords({ level: 'OBSERVE' }, true)).toBe('Nightly')
    expect(rulesCountV3([rule])).toBe('1 rule · one per From warehouse and brand set')
  })
  it('edits the target cover as one number and stores the cover days', () => {
    const business = { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35 }
    const f = { daysToAmazon: '', safetyDays: '', targetCoverDays: '' }
    expect(targetCoverText(f, business)).toBe('')
    expect(coverFromTarget('60', f, business)).toBe('44')
    expect(targetCoverText({ ...f, targetCoverDays: '44' }, business)).toBe('60')
    expect(coverFromTarget('', f, business)).toBe('')
  })
  it('says the market whose terms are not ticked, and why Auto is held for a rule', () => {
    const m = readMarketSettings(200, MARKETS).markets
    expect(termsNote(m, 'ES')).toBe('ES: Seller Central terms not ticked → it runs at Propose until ticked.')
    expect(termsNote(m, 'IT')).toBeNull()
    expect(ruleAutoHeld({ isOwner: true, autoSwitch: false })).toMatch(/switched off on this server/)
    expect(ruleAutoHeld({ isOwner: false, autoSwitch: true })).toBe('Only the Owner sets a rule to Auto within limits.')
    expect(ruleAutoHeld({ isOwner: true, autoSwitch: true })).toBeNull()
  })
  it('opens the limits window from the address', () => {
    expect(ruleWindowOf('view=rules&rule=limits')).toEqual({ kind: 'limits' })
  })
})
