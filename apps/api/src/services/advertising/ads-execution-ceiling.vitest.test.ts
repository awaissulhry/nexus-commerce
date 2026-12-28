/**
 * 1f (review 2.7, run-time half) — the graduation ceiling binds when a rule RUNS, not only when its level is set.
 *
 * `adsRuleLevelRefusal` refuses AUTO for a rule whose actions the ceiling keeps below AUTO (pause_target, negatives,
 * anything unclassified). But a rule can reach AUTO without that check — `PATCH {enabled:true, dryRun:false}`, a row
 * written by an older deploy, actions edited after it graduated — and the engine then acted on `resolveAutonomy`
 * alone. Pinned here: such an execution is DEMOTED to PROPOSE (dry run, and it still proposes), judged on the actions
 * about to run; an AUTO rule whose actions may run unattended still acts (control); other domains are untouched.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const execCreate = vi.fn(async () => ({ id: 'exec-new' }))
const ruleUpdate = vi.fn(async () => ({}))
const ruleFindUnique = vi.fn(async (): Promise<Record<string, unknown>> => ({}))
/** The business's protected terms (WHITELIST), counted at run time as at set time (R2). */
const protections = vi.fn(async () => 0)
/** The one level for all replenishment rules. No row: each does what its own says. */
const supplyLevel = vi.fn(async (): Promise<{ ceiling: string } | null> => null)

vi.mock('../../db.js', () => ({
  default: {
    automationRuleExecution: { count: vi.fn(async () => 0), get create() { return execCreate } },
    automationRule: { get update() { return ruleUpdate }, get findUnique() { return ruleFindUnique } },
    advertisingActionLog: { count: vi.fn(async () => 0) },
    adKeywordProtection: { get count() { return protections } },
    replenishmentAutomationState: { get findFirst() { return supplyLevel } },
  },
}))
const genSuggestions = vi.fn(async () => 1)
vi.mock('./ads-suggestions.service.js', () => ({ generateSuggestionsFromExecution: genSuggestions }))
const translate = vi.fn((): unknown => null)
// BUILDER_SLUG_ACTIONS is read by graduationCeiling (ads-graduation.ts) to expand a stored slug.
vi.mock('./ads-rule-adapter.service.js', () => ({ maybeTranslateAdsRule: translate, BUILDER_SLUG_ACTIONS: {} }))
vi.mock('../ads-execution-events.service.js', () => ({ publishAdsExecution: vi.fn() }))
vi.mock('../automation-refusals.service.js', () => ({ recordAutomationRefusal: vi.fn(async () => {}) }))

const { evaluateRule, ACTION_HANDLERS } = await import('../automation-rule.service.js')
const seen: Array<{ type: string; dryRun: boolean }> = []
const spy = async (action: { type: string }, _ctx: unknown, meta: { dryRun: boolean }) => {
  seen.push({ type: action.type, dryRun: meta.dryRun })
  return { type: action.type, ok: true, output: { dryRun: meta.dryRun } }
}
for (const t of ['bid_apply', 'pause_target', 'enable_target', 'add_negative_exact', 'add_negative_phrase', 'mystery_action', 'auto_approve_recommendation', 'harvest_and_negate', 'promote_to_exact']) ACTION_HANDLERS[t] = spy as never

const flush = () => new Promise((r) => setTimeout(r, 0))
const AUTO = (actions: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({
  id: 'rule-1', name: 'TEST ceiling rule', domain: 'advertising', trigger: 'SCHEDULE', conditions: [], actions,
  enabled: true, dryRun: false, autonomyLevel: 'AUTO',
  maxExecutionsPerDay: null, maxWritesPerDay: null, maxValueCentsEur: null, maxDailyAdSpendCentsEur: null, scopeMarketplace: null,
  ...extra,
})
const context = { trigger: 'SCHEDULE', marketplace: 'IT', campaign: { id: 'camp-1', name: 'TEST-CAMPAIGN' } }
const execData = () => (execCreate.mock.calls[0] as unknown as [{ data: { dryRun: boolean } }])[0].data

beforeEach(() => {
  vi.clearAllMocks()
  seen.length = 0
  translate.mockReturnValue(null)
  protections.mockResolvedValue(0)
  supplyLevel.mockResolvedValue(null)
})

describe('R2 + release safety — a harvest rule acts alone on Auto only after a person picked Auto on the harvest path', () => {
  const MARK = { harvestAuto: { confirmedAt: '2026-10-11T10:00:00.000Z', by: 'user:owner' } }
  const HARVEST = { type: 'harvest_and_negate', mode: 'harvest' }
  it('a rule at Auto saved before (no mark) keeps asking, protected terms or not — also a legacy row with no level and dryRun off', async () => {
    protections.mockResolvedValue(2)
    ruleFindUnique.mockResolvedValueOnce(AUTO([HARVEST]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    expect(seen).toEqual([{ type: 'harvest_and_negate', dryRun: true }])
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'promote_to_exact' }], { autonomyLevel: null }))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    expect(protections).not.toHaveBeenCalled() // nothing is even counted for it
  })
  it('picked on the harvest path (its mark) with protected terms: it acts, inside its caps (the engine\'s); without them it asks', async () => {
    protections.mockResolvedValue(2)
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ ...HARVEST, ...MARK }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('SUCCESS')
    expect(seen).toEqual([{ type: 'harvest_and_negate', dryRun: false }])
    seen.length = 0
    protections.mockResolvedValue(0)
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ ...HARVEST, ...MARK }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
  })
  it('one that also blocks waste asks even with the mark; a marked promote rule acts like the harvest one', async () => {
    protections.mockResolvedValue(2)
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'harvest_and_negate', ...MARK }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'promote_to_exact', ...MARK }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('SUCCESS')
  })
  it('a count that fails proposes (fails closed)', async () => {
    protections.mockRejectedValueOnce(new Error('db down'))
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ ...HARVEST, ...MARK }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
  })
})

describe('run-time AUTO ceiling', () => {
  it('an AUTO rule carrying enable_target is demoted: dry run, and it proposes instead of acting', async () => {
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'enable_target' }]))
    const r = await evaluateRule({ ruleId: 'rule-1', context })
    expect(r.status).toBe('DRY_RUN')
    expect(seen).toEqual([{ type: 'enable_target', dryRun: true }])
    expect(execData().dryRun).toBe(true)
    await flush()
    expect(genSuggestions).toHaveBeenCalledTimes(1)
  })

  it('an AUTO rule that creates negative phrases is demoted', async () => {
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'add_negative_phrase' }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    expect(seen).toEqual([{ type: 'add_negative_phrase', dryRun: true }])
  })

  // Negative Targeting D1 (Owner 2026-10-10), review M1 — only the page's stop-waste rule (its test on the action, a pause
  // kept paused, or a negative exact in the ad group) acts on Auto; each change is capped in the evaluator's pass.
  it('D1 — the page\'s Auto stop-waste rule acts: a keyword pause kept paused, a negative exact in its ad group', async () => {
    const PAUSE = { type: 'pause_target', keepPaused: true, stopWaste: { kind: 'PAUSE_KEYWORD' } }
    const NEGATE = { type: 'add_negative_exact', scope: 'AD_GROUP', levels: ['AD_GROUP'], negative: { blocks: null }, stopWaste: { kind: 'NEGATE_TERM' } }
    ruleFindUnique.mockResolvedValueOnce(AUTO([PAUSE]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('SUCCESS')
    ruleFindUnique.mockResolvedValueOnce(AUTO([NEGATE]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('SUCCESS')
    expect(seen).toEqual([{ type: 'pause_target', dryRun: false }, { type: 'add_negative_exact', dryRun: false }])
  })

  it('M1 — an existing Auto rule with only a pause or a negative exact but no stop-waste test is demoted, as before', async () => {
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'pause_target' }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'add_negative_exact' }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    // The page's shape, but campaign-wide (S1): demoted too.
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'add_negative_exact', scope: 'CAMPAIGN', levels: ['CAMPAIGN'], stopWaste: { kind: 'NEGATE_TERM' } }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    // A builder rule whose translated block pauses (a Bid rule's THEN Pause): demoted.
    translate.mockReturnValueOnce({ conditions: [], actions: [{ type: 'pause_target' }] })
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'bid', control: 'auto' }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    expect(seen.every((x) => x.dryRun)).toBe(true)
    await flush()
    expect(genSuggestions).toHaveBeenCalledTimes(4)
  })

  it('an unclassified action is demoted (default-deny, as at set time)', async () => {
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'mystery_action' }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
  })

  it('one structural action demotes the whole execution — a rule is judged by its most dangerous action', async () => {
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'bid_apply' }, { type: 'pause_target' }]))
    await evaluateRule({ ruleId: 'rule-1', context })
    expect(seen).toEqual([{ type: 'bid_apply', dryRun: true }, { type: 'pause_target', dryRun: true }])
  })

  // Control: without this the test above could pass with every AUTO rule silenced.
  it('an AUTO rule that only moves bids still acts', async () => {
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'bid_apply' }, { type: 'notify', message: 'TEST' }]))
    const r = await evaluateRule({ ruleId: 'rule-1', context })
    expect(r.status).toBe('SUCCESS')
    expect(seen).toEqual([{ type: 'bid_apply', dryRun: false }])
    expect(execData().dryRun).toBe(false)
  })

  it('judged on the TRANSLATED actions: a builder rule whose block turns a keyword on is demoted, one that bids acts', async () => {
    translate.mockReturnValueOnce({ conditions: [], actions: [{ type: 'enable_target' }] })
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'bid', control: 'auto' }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    translate.mockReturnValueOnce({ conditions: [], actions: [{ type: 'bid_apply' }] })
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'bid', control: 'auto' }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('SUCCESS')
  })

  it('a PROPOSE rule is unchanged', async () => {
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'bid_apply' }], { autonomyLevel: 'PROPOSE', dryRun: true }))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('DRY_RUN')
    expect(seen).toEqual([{ type: 'bid_apply', dryRun: true }])
  })

  it('another domain is untouched: the ads ceiling does not judge a replenishment rule', async () => {
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'auto_approve_recommendation' }], { domain: 'replenishment' }))
    expect((await evaluateRule({ ruleId: 'rule-1', context: {} })).status).toBe('SUCCESS')
    expect(seen).toEqual([{ type: 'auto_approve_recommendation', dryRun: false }])
  })
  it('and the other way round: the level for all replenishment rules does not hold an ads rule, and is not even read for it', async () => {
    supplyLevel.mockResolvedValue({ ceiling: 'OFF' })
    ruleFindUnique.mockResolvedValueOnce(AUTO([{ type: 'bid_apply' }]))
    expect((await evaluateRule({ ruleId: 'rule-1', context })).status).toBe('SUCCESS')
    expect(seen).toEqual([{ type: 'bid_apply', dryRun: false }]); expect(supplyLevel).not.toHaveBeenCalled()
  })
})
