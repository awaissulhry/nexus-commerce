/**
 * FBA home › Rules — the pure parts (rulesModel, ruleEditorModel, settingsModel): what the server sends read honestly,
 * the table's words, the rule body, the settings diff, the level's rules, and the test in words.
 */
import { describe, expect, it } from 'vitest'

import {
  extraConditions, formGap, lastRunWords, matchWords, newRuleForm, packWords, proposesWhen, readRule, readTest, ruleBody, ruleForm,
  runColumnHead, rulesCount, scopeOf, targetWords, testWords, whichSkus,
} from './ruleEditorModel'
import { cappedWords, changedLine, readAutomation, ruleWindowOf, runLine, safetyItems, serverRunOn } from './rulesModel'
import {
  aboveCeiling, bandLimits, formDays, needsConfirm, readSettings, rulerText, settingsBody, settingsForm, targetDays, wholeOf,
} from './settingsModel'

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
    expect(runLine(a, 'Europe/Rome').text).toBe('No daily run: the level in force is Off')
    expect(runLine({ ...a, level: 'PROPOSE' }, 'Europe/Rome').last).toEqual({ at: '13 Dec 07:00', status: 'done' })
  })
  it('says the kill switch first', () => {
    const a = readAutomation(200, { ...HOME, kill: true })
    expect(runLine(a, 'UTC').text).toBe('Stopped by the kill switch')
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
    expect(packWords(r, { packMode: 'CASE_AND_LOOSE', rounding: 'UP' })).toEqual({ pack: 'Case + loose, round up (default)', caps: '≤ 60 a SKU · line ≥ 2' })
    expect(lastRunWords(r)).toEqual({ text: '4 SKUs · ', units: 14, tone: 'neutral' })
    expect(lastRunWords({ ...r, level: 'OBSERVE' }).text).toBe('would: 4 SKUs · ')
    expect(lastRunWords({ ...r, lastRun: null }).text).toBe('No run yet')
    expect(runColumnHead([r])).toBe('Run 13 Dec')
    expect(rulesCount([r, r, r])).toBe('3 rules · one market each')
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
    expect(testWords(a, 'DE')).toEqual({ head: '2 SKUs · 72 units', text: 'to Amazon DE: GALE-JKT-RED-M 48 (High, 8 d), GALE-GLV-BLK-L 24 (Reorder, 13 d). 10 other SKUs: nothing.' })
    expect(testWords({ ...a, status: 'SKIPPED', skipReason: 'FBA stock read 31 h old' }, 'DE').text).toMatch(/would be skipped: FBA stock read 31 h old/)
  })
})

describe('FBA settings', () => {
  const x = readSettings(200, SETTINGS)
  it('draws the ruler and the bands from the same days', () => {
    const d = { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35 }
    expect(targetDays(d)).toBe(51)
    expect(bandLimits(d)).toEqual({ critical: 4.5, high: 9, reorder: 16 })
    expect(rulerText(d)).toBe('9 days to Amazon, 7 safety days, 35 days of cover: target 51 days')
    expect(formDays({ daysToAmazon: '', safetyDays: '7', targetCoverDays: '4x' }, { daysToAmazon: 10, safetyDays: 1, targetCoverDays: 30 })).toEqual({ daysToAmazon: 10, safetyDays: 7, targetCoverDays: 30 })
  })
  it('sends only what changed; an emptied cap is no cap', () => {
    const f = settingsForm(x)
    expect(settingsBody(x, f)).toEqual({})
    expect(settingsBody(x, { ...f, daysToAmazon: '10', maxUnitsPerRun: '', feedLocationIds: [] })).toEqual({ fbaDaysToAmazon: 10, fbaAutoMaxUnitsPerRun: null, fbaAutoFeedLocationIds: [] })
    expect(settingsBody(x, { ...f, safetyDays: '' })).toEqual({ fbaSafetyDays: '' })
    expect(wholeOf(' 12 ')).toBe(12)
    expect(Number.isNaN(wholeOf('1.5'))).toBe(true)
  })
  it('the Safety card says the server’s numbers', () => {
    expect(safetyItems(x)[0].value).toBe('400 across every proposal of a day')
    expect(safetyItems(x)[1].value).toBe('FBA stock read older than 26 h, or it failed')
    expect(safetyItems(null)[0].value).toBe('—')
  })
  it('a raise asks first; above the server switch it is refused before asking', () => {
    expect(needsConfirm('OFF', 'PROPOSE')).toBe(true)
    expect(needsConfirm('PROPOSE', 'OBSERVE')).toBe(false)
    expect(aboveCeiling('PROPOSE', 'OFF', 'NEXUS_ENABLE_FBA_AUTOMATION_CRON is not 1')).toBe("Automatic runs are off on this server. It is the Owner's server setting and is not changed here.")
    expect(aboveCeiling('PROPOSE', 'OBSERVE', 'x')).toMatch(/^This server lets it go no higher than Observe\./)
    expect(aboveCeiling('OBSERVE', 'PROPOSE', null)).toBeNull()
  })
})
