/**
 * FBA home › Rules — the pure parts (rulesModel, ruleEditorModel, settingsModel): what the server sends read honestly,
 * the table's words, the rule body, the settings diff, the level's rules, and the test in words.
 */
import { describe, expect, it } from 'vitest'

import {
  extraConditions, formGap, lastRunWords, matchWords, newRuleForm, proposesWhen, readRule, readTest, ruleBody, ruleForm,
  scopeOf, targetWords, testWords, whichSkus,
} from './ruleEditorModel'
import { cappedWords, changedLine, readAutomation, ruleWindowOf, serverRunOn } from './rulesModel'
import {
  bandLimits, formDays, marketBodies, nextMonth, notifyFacts, notifyOn, readSettings, readSupplyAlerts, rulerText, setNotify, settingsBody,
  settingsForm, supplyLevelsLine, targetDays, termsForm, termsWords, usedBookedWords, wholeOf,
} from './settingsModel'
import { formFromSettings, isDirty, putBody } from '../../../../../settings/notifications/_supplyAlerts/supplyAlertsModel'
import type { MarketSetting } from './limitsModel'

const RULE = {
  id: 'r1', name: 'GALE jackets → Amazon DE', level: 'PROPOSE', scope: 'BRAND', market: 'DE', fromLocationIds: ['w1'],
  from: [{ id: 'w1', code: 'IT-MAIN' }], brands: ['GALE'], productTypes: [], productIds: [],
  trigger: { reorderPoint: true, unitsAtOrBelow: 25, coverAtOrBelowDays: null }, overrides: {},
  maxUnitsPerSku: 60, minLineUnits: 2, minDraftUnits: null, note: null, updatedAt: '2026-11-24T02:36:05.599Z',
  lastRun: { id: 'run7', status: 'DONE', kind: 'SCHEDULED', runDay: '2026-12-13', skipReason: null, counts: { looked: 5, proposed: 4, units: 14 }, finishedAt: '2026-12-13T06:00:40.000Z' },
}
const SETTINGS = {
  fbaDaysToAmazon: 9, fbaSafetyDays: 7, fbaTargetCoverDays: 35, fbaKeepBackDays: 14, fbaRounding: 'UP', fbaPackMode: 'CASE_AND_LOOSE',
  fbaAutoRunAt: '06:00', fbaAutoKill: false, fbaAutoMaxUnitsPerRun: 400, fbaAutoMaxUnitsPerSku: 60, fbaAutoMinUnits: 2,
  fbaAutoStaleHours: 26, fbaAutoIgnoreStuckDays: 30, fbaAutoFeedLocationIds: ['w1'], source: 'BUSINESS',
}
const HOME = {
  level: 'OFF', switched: { mode: 'PROPOSE', reason: 'Seeded', setBy: 'user:x', setAt: '2026-12-08T02:36:05.599Z' },
  env: { ceiling: 'OFF', reason: 'NEXUS_ENABLE_FBA_AUTOMATION_CRON is not 1' }, kill: false, runAt: '06:00', nextRunAt: null, rules: [RULE],
}

describe('the automation read', () => {
  it('keeps the chosen level apart from the level in force, and says why they differ', () => {
    const a = readAutomation(200, HOME)
    expect(a.level).toBe('OFF')
    expect(a.chosen).toBe('PROPOSE')
    expect(serverRunOn(a)).toBe(false)
    expect(cappedWords(a)).toContain('Chosen: Propose. In force: Off')
    // R-V4: the server switch in plain words, never the env variable the API names.
    expect(cappedWords(a)).toContain('Automatic runs are off on this server')
    expect(cappedWords(a)).not.toMatch(/NEXUS_|ENABLE|CRON/)
    expect(changedLine(a, 'Europe/Rome')).toBe('8 Dec 03:36 · set to Propose · Seeded')
  })
  it('says the kill switch first', () => {
    const a = readAutomation(200, { ...HOME, kill: true })
    expect(cappedWords(a)).toMatch(/kill switch is on/)
  })
  it('throws the server sentence on a refusal', () => {
    expect(() => readAutomation(403, { ok: false, error: 'No access' })).toThrow('No access')
  })
  it('opens the window the address names', () => {
    expect(ruleWindowOf('view=rules&rule=new')).toEqual({ kind: 'new' })
    expect(ruleWindowOf('view=rules&rule=settings')).toEqual({ kind: 'settings' })
    expect(ruleWindowOf('view=rules&rule=abc')).toEqual({ kind: 'rule', id: 'abc' })
    expect(ruleWindowOf('view=rules')).toBeNull()
  })
})

describe('the rules table', () => {
  const r = readRule(RULE)!
  it('reads a rule and words its row', () => {
    expect(whichSkus(r)).toBe('Brand GALE')
    expect(proposesWhen(r.trigger)).toBe('At the reorder point or Units ≤ 25')
    expect(targetWords(r, { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35 })).toEqual({ main: '51 d', sub: '(default)', own: false })
    expect(targetWords({ overrides: { targetCoverDays: 44 } }, { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35 })).toEqual({ main: '60 d', sub: '(9 + 7 + 44)', own: true })
    expect(lastRunWords(r)).toEqual({ text: '4 SKUs · ', units: 14, tone: 'neutral' })
    expect(lastRunWords({ ...r, level: 'OBSERVE' }).text).toBe('would: 4 SKUs · ')
    expect(lastRunWords({ ...r, lastRun: null }).text).toBe('No run yet')
  })
  it('a business rule covers every brand; an unknown thing is not a rule', () => {
    expect(whichSkus({ ...r, scope: 'BUSINESS', brands: [] })).toBe('Every brand')
    expect(readRule({ nope: 1 })).toBeNull()
  })
})

describe('the rule window', () => {
  const r = readRule(RULE)!
  it('round-trips a rule into its body; level rides only on a change', () => {
    const f = ruleForm(r)
    expect(f.trigger).toBe('reorder')
    expect(extraConditions(r.trigger)).toMatch(/keeps only the one chosen/)
    const body = ruleBody(f, 'update')
    expect(body).toMatchObject({ name: 'GALE jackets → Amazon DE', scope: 'BRAND', market: 'DE', fromLocationIds: ['w1'], level: 'PROPOSE', maxUnitsPerSku: 60, overrides: null })
    expect(body.trigger).toEqual({ reorderPoint: true, coverAtOrBelowDays: null, unitsAtOrBelow: null })
    expect('level' in ruleBody(f, 'create')).toBe(false)
  })
  it('sends a half-typed number as typed, so the server says what is wrong', () => {
    const f = { ...newRuleForm({ market: 'IT', fromId: 'w1' }), name: 'x', daysToAmazon: '9x', trigger: 'cover' as const, coverDays: '16' }
    const body = ruleBody(f, 'create')
    expect(body.overrides).toEqual({ daysToAmazon: '9x' })
    expect(body.trigger).toEqual({ reorderPoint: false, coverAtOrBelowDays: 16, unitsAtOrBelow: null })
    expect(scopeOf(f)).toBe('BUSINESS')
  })
  it('asks for what is missing before the server', () => {
    expect(formGap(newRuleForm({ market: 'IT', fromId: 'w1' }))).toBe('Give the rule a name.')
    expect(formGap({ ...newRuleForm({ market: 'IT', fromId: 'w1' }), name: 'a', trigger: 'units' })).toMatch(/units at Amazon/)
  })
  it('counts the brands’ products, never invents a SKU count', () => {
    expect(matchWords({ brands: ['GALE', 'MOSS'], productIds: [], productTypes: [] }, [{ brand: 'GALE', products: 10 }, { brand: 'MOSS', products: 13 }])).toBe('23 products in the catalogue · product type: any')
    expect(matchWords({ brands: [], productIds: [], productTypes: [] }, null)).toBe('Every brand · product type: any')
  })
  it('words the test', () => {
    const a = readTest({ status: 'DONE', counts: { looked: 12, proposed: 2, units: 72 }, skus: [
      { sku: 'GALE-JKT-RED-M', band: 'HIGH', cover: 8, ours: 48, decision: 'PROPOSE' },
      { sku: 'GALE-GLV-BLK-L', band: 'REORDER', cover: 13, ours: 24, decision: 'PROPOSE' },
      { sku: 'X', band: 'OK', cover: 40, ours: 0, decision: 'OK' },
    ] })!
    expect(testWords(a, 'DE')).toEqual({ head: '2 SKUs · 72 units', text: 'to Amazon DE: GALE-JKT-RED-M 48 (Low, 8 d), GALE-GLV-BLK-L 24 (Low, 13 d). 10 other SKUs: nothing.' })
    expect(testWords({ ...a, status: 'SKIPPED', skipReason: 'FBA stock read 31 h old' }, 'DE').text).toMatch(/would be skipped: FBA stock read 31 h old/)
  })
})

describe('FBA settings', () => {
  const x = readSettings(200, SETTINGS)
  it('draws the ruler and the bands from the same days', () => {
    const d = { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35 }
    expect(targetDays(d)).toBe(51)
    expect(bandLimits(d)).toEqual({ critical: 4.5, low: 16 })
    expect(rulerText(d)).toBe('9 days to Amazon, 7 safety days, 35 days of cover: target 51 days')
    expect(formDays({ daysToAmazon: '', safetyDays: '7', targetCoverDays: '4x' }, { daysToAmazon: 10, safetyDays: 1, targetCoverDays: 30 })).toEqual({ daysToAmazon: 10, safetyDays: 7, targetCoverDays: 30 })
  })
  it('sends only what changed; an emptied max units a day is no cap; the FBA stock age is sent as typed', () => {
    const f = settingsForm(x)
    expect(settingsBody(x, f)).toEqual({})
    expect([f.maxUnitsPerRun, f.staleHours]).toEqual(['400', '26'])
    expect(settingsBody(x, { ...f, maxUnitsPerRun: '', staleHours: '30' })).toEqual({ fbaAutoMaxUnitsPerRun: null, fbaAutoStaleHours: 30 })
    expect(settingsBody(x, { ...f, maxUnitsPerRun: '250', staleHours: '2x' })).toEqual({ fbaAutoMaxUnitsPerRun: 250, fbaAutoStaleHours: '2x' })
    expect(settingsBody(x, { ...f, daysToAmazon: '10', keepBackDays: '21', runAt: ' 02:00 ', feedLocationIds: [] })).toEqual({ fbaDaysToAmazon: 10, fbaKeepBackDays: 21, fbaAutoRunAt: '02:00', fbaAutoFeedLocationIds: [] })
    expect(settingsBody(x, { ...f, safetyDays: '' })).toEqual({ fbaSafetyDays: '' })
    expect(wholeOf(' 12 ')).toBe(12)
    expect(Number.isNaN(wholeOf('1.5'))).toBe(true)
  })
})

describe('FBA settings v3 (F41)', () => {
  const market = (over: Partial<MarketSetting>): MarketSetting => ({
    marketplace: 'IT', active: true, termsAccepted: false, termsAt: null, palletConfirmed: false, palletAt: null, capacity: {}, ...over,
  })
  it('the supply levels from the same days: Out · Critical ≤ L/2 · Low ≤ L + safety · OK · Over above 120 d', () => {
    expect(supplyLevelsLine({ daysToAmazon: 9, safetyDays: 7 }).map((l) => `${l.word} ${l.rest}`.trim()).join(' · '))
      .toBe('Out 0 sellable · Critical ≤ 4.5 d · Low ≤ 16 d · OK · Over above 120 d')
  })
  it('next month, and who ticked the terms', () => {
    expect([nextMonth('2026-12'), nextMonth('2026-01')]).toEqual(['2027-01', '2026-02'])
    expect(termsWords(market({ termsAccepted: true, termsAt: '2026-12-03T10:00:00Z' }))).toBe('ticked 3 Dec by the Owner')
    expect(termsWords(market({}))).toBe('not ticked · Auto never books a partnered carrier here')
  })
  it('one PUT per market: the terms that changed and both months of capacity, joined', () => {
    const ms = [market({ marketplace: 'IT', termsAccepted: true }), market({ marketplace: 'ES' }), market({ marketplace: 'PL', active: false })]
    const t = termsForm(ms)
    expect(t).toEqual({ IT: true, ES: false })
    expect(marketBodies(ms, t, [[], []])).toEqual([])
    const cap = (month: string) => ({ market: 'IT', body: { capacity: [{ month, m3ByType: { STANDARD: 25 } }] } })
    expect(marketBodies(ms, { ...t, ES: true }, [[cap('2026-12')], [cap('2027-01')]])).toEqual([
      { market: 'ES', body: { termsAccepted: true } },
      { market: 'IT', body: { capacity: [{ month: '2026-12', m3ByType: { STANDARD: 25 } }, { month: '2027-01', m3ByType: { STANDARD: 25 } }] } },
    ])
  })
  it('used + booked this month, or not known yet', () => {
    expect(usedBookedWords({ atAmazon: 15.2, booked: 3.2 })).toBe('18.4 m³')
    expect(usedBookedWords({ atAmazon: null, booked: null })).toBe('not known yet')
    expect(usedBookedWords(undefined)).toBe('not known yet')
  })
  it('the supply rows are Settings › Notifications’ supply alerts: Out or Critical joins two levels; only what changed is sent', () => {
    const rule = (on: boolean) => ({ inApp: on, email: on, webhook: false, where: 'EITHER', roles: ['OWNER'], userIds: [] })
    const view = readSupplyAlerts(200, {
      settings: {
        levels: { OUT: rule(true), CRITICAL: rule(false), LOW: rule(true), BACK_TO_OK: rule(false), OVER: rule(false) }, soldWithinDays: 60, brands: [],
        quietHoursOn: true, quietFrom: '20:00', quietTo: '07:30', outIgnoresQuiet: true, timeZone: 'Europe/Rome', digestOn: true, digestAt: '07:30',
        digestDays: ['MON'], digestRoles: [], digestUserIds: [], digestEmails: ['ops@business'], webhookId: null,
      },
      source: 'BUSINESS', seededAt: null, updatedAt: null, updatedBy: null, webhook: null, phonePush: false,
    })
    const f = formFromSettings(view.settings)
    expect(notifyOn(f, ['OUT', 'CRITICAL'], 'inApp')).toBe(false)
    const g = setNotify(f, ['OUT', 'CRITICAL'], 'inApp', true)
    expect(notifyOn(g, ['OUT', 'CRITICAL'], 'inApp')).toBe(true)
    expect(isDirty(view.settings, g)).toBe(true)
    expect(Object.keys(putBody(view.settings, g))).toEqual(['levels'])
    expect(Object.keys((putBody(view.settings, g).levels as object))).toEqual(['CRITICAL'])
    expect(notifyFacts(view)).toEqual({ quiet: '20:00 – 07:30', digest: '07:30', email: 'ops@business', digestAt: '07:30' })
    expect(() => readSupplyAlerts(403, { error: 'No.' })).toThrow('No.')
  })
})
