import { describe, expect, it } from 'vitest'
import { validateImpact } from '@/design-system/grid/actions/registry'
import { tabOf } from './automationModel'
import { deleteQuestion, doWords, onlyWhen, runSku, runWords, sendsWords, turnOnQuestion, whenWords, type ListingRule } from './listingRules'

const rule = (more: Partial<ListingRule> = {}): ListingRule => ({ id: 'r', name: 'Same price', description: null, trigger: 'price_diverged', conditions: [], actions: [{ type: 'sync_price_to_marketplaces' }], enabled: false, dryRun: false, maxExecutionsPerDay: 50, executionCount: 0, lastExecutedAt: null, changes: { prices: true, stock: false, texts: false }, lastRun: null, ...more })
const run = (status: string, steps: unknown[], more = {}) => runWords({ status, dryRun: false, actionResults: steps, errorMessage: null, ...more })

describe('listing rules', () => {
  it('🔴 a rule that sends says so, and asks before it is turned on; one that only says it does not', () => {
    expect(sendsWords(rule())).toEqual({ words: 'Sends prices', pill: true }); expect(turnOnQuestion(rule())?.consequences[0]).toContain('sends prices to the channels'); expect(turnOnQuestion(rule())?.consequences[1]).toContain('A listing with its own price loses it')
    expect(sendsWords(rule({ dryRun: true }))).toEqual({ words: 'Nothing, it only says it', pill: false }); expect(turnOnQuestion(rule({ dryRun: true }))).toBeNull()
    // Turning off never asks: a live rule always has its "off".
    expect(turnOnQuestion(rule({ enabled: true }))).toBeNull()
    expect(sendsWords(rule({ changes: { prices: false, stock: false, texts: false } })).words).toBe('Nothing')
  })
  it('🔴 a rule can be deleted: its question is one that the window accepts', () => {
    expect(validateImpact(deleteQuestion({ name: ' One price in Italy ' }))).toEqual([])
    expect(deleteQuestion({ name: ' One price in Italy ' }).confirmPhrase).toBe('One price in Italy')
  })
  it('🔴 what a run did: put in line is not "sent"; a failure keeps its reason', () => {
    expect(run('SUCCESS', [{ type: 'sync_price_to_marketplaces', ok: true, output: { enqueued: 3 } }])).toEqual({ words: 'Done', tone: 'success', text: 'Put 3 prices in line to send' })
    expect(run('DRY_RUN', [{ type: 'sync_inventory_to_marketplaces', ok: true, output: { dryRun: true, wouldEnqueue: 1 } }]).text).toBe('Would send 1 stock number')
    expect(run('FAILED', [{ type: 'sync_price_to_marketplaces', ok: false, error: 'no price' }]).text).toBe('no price')
    expect([run('SUCCESS', [{ type: 'sync_price_to_marketplaces', ok: true, output: { enqueued: 0 } }]).text, run('NO_MATCH', []).text, run('NEW_ONE', []).words]).toEqual(['Nothing to send', 'No listing was outside the rule', 'NEW_ONE'])
  })
  it('words, the product, the address', () => {
    expect([onlyWhen([{ field: 'price.spreadPct', op: 'gt', value: 10 }]), onlyWhen([{ field: 'inventory.available', op: 'lt', value: 3 }]), onlyWhen([])]).toEqual(['By more than 10 %', 'Less than 3 pieces', 'Every time'])
    expect([whenWords('inventory_low'), doWords([{ type: 'notify' }, { type: 'log_only' }]), doWords(null), tabOf('listings'), tabOf('x')]).toEqual(['Few pieces left on a listing', 'Then: tell you, then only write it down', 'Then: nothing yet', 'listings', 'rules'])
    expect([runSku({ triggerData: { product: { sku: 'T-1' } } }), runSku({ sku: 'T-2' }), runSku({})]).toEqual(['T-1', 'T-2', null])
  })
})
