/** The lines of the log that stand on no campaign say what they are about, and from what to what. Names and numbers are made up. */
import { describe, expect, it } from 'vitest'
import { controlSaid, countryOf, limitsSaid, switchSaid, type ControlRow } from './controls.js'
import { costMoved } from './history.js'

const names = (id: string) => ({ r1: 'Low stock, low bids', s1: 'Weekend' })[id] ?? null
const say = (p: Partial<ControlRow>, hidden = false, shop: 'Amazon' | 'eBay' = 'Amazon') => { const s = controlSaid({ actionType: '', entityType: 'RULE', entityId: 'r1', payloadBefore: {}, payloadAfter: {}, evidence: null, ...p }, names, hidden, shop); return s && [s.about, s.what, s.before, s.after] }

describe('who switched this on', () => {
  it('🔴 the switch of the account, its stop and its start: of Amazon and of eBay', () => {
    expect(say({ actionType: 'set_automation_level', entityType: 'ADS_DIAL', entityId: 'ads-dial', payloadBefore: { autonomy: 'SUGGEST' }, payloadAfter: { autonomy: 'AUTO' } })).toEqual(['Amazon', 'rule_switch', 'Ask me', 'Auto'])
    expect(say({ actionType: 'set_automation_mode', entityType: 'AUTOMATION', payloadBefore: { globalMode: 'OFF' }, payloadAfter: { globalMode: 'SUGGEST' } }, false, 'eBay')).toEqual(['eBay', 'rule_switch', 'Off', 'Ask me'])
    expect([say({ actionType: 'halt_automation' }), say({ actionType: 'resume_automation' }, false, 'eBay')]).toEqual([['Amazon', 'stop_start', 'Runs', 'Stopped'], ['eBay', 'stop_start', 'Stopped', 'Runs']])
  })
  it('🔴 the tax switch: of the shop that was pressed, for more markets, and a tax rate that moved', () => {
    const tax = (entityId: string, before: object, after: object) => say({ actionType: 'set_tax_out', entityType: 'TAX_SWITCH', entityId, payloadBefore: before, payloadAfter: after })
    expect(tax('EBAY', { on: false, markets: [] }, { on: true, markets: ['IT', 'UK'] })).toEqual(['eBay: what a sale leaves for ads', 'limit', 'With the tax in it', 'Without the tax'])
    expect(tax('AMAZON', { on: true, markets: ['IT'] }, { on: false, markets: [] })).toEqual(['Amazon: what a sale leaves for ads', 'limit', 'Without the tax', 'With the tax in it'])
    expect(tax('AMAZON', { on: true, markets: ['IT'] }, { on: true, markets: ['IT', 'DE'] })?.slice(2)).toEqual(['Without the tax: Italy', 'Without the tax: Italy and Germany'])
    expect(controlSaid({ actionType: 'tax_rate_moved', entityType: 'TAX_SWITCH', entityId: 'EBAY', payloadBefore: { market: 'IT', pct: 22 }, payloadAfter: { market: 'IT', pct: 25 } }, names, true)).toEqual({ what: 'limit', unit: 'percent', about: 'eBay Italy: tax in the price', before: '22', after: '25', market: 'IT' })
  })
  it('a rule by its name, also one that is gone: its level, on and off, and what became of it', () => {
    expect(say({ actionType: 'set_rule_autonomy', payloadAfter: { level: 'PROPOSE' } })).toEqual(['Low stock, low bids', 'rule_level', null, 'Ask me'])
    expect(say({ actionType: 'set_rule_autonomy', entityId: 'gone', payloadAfter: { level: 'AUTO' }, evidence: { note: 'Old rule → AUTO' } })).toEqual(['Old rule', 'rule_level', null, 'Auto'])
    expect(say({ actionType: 'update_rule', payloadBefore: { enabled: true }, payloadAfter: { enabled: false } })).toEqual(['Low stock, low bids', 'rule_level', 'On', 'Off'])
    expect(say({ actionType: 'update_rule', payloadBefore: { mode: 'PROPOSE', version: 2 }, payloadAfter: { mode: 'AUTO', version: 3, _mode: 'local' } }, false, 'eBay')).toEqual(['Low stock, low bids', 'rule_level', 'Ask me', 'Auto'])
    expect(say({ actionType: 'update_rule', payloadBefore: { name: 'a' }, payloadAfter: { name: 'b' } })).toEqual(['Low stock, low bids', 'rule', null, 'Changed'])
    expect(say({ actionType: 'delete_rule', entityId: 'gone', payloadBefore: { name: 'Old rule' } })).toEqual(['Old rule', 'rule', null, 'Deleted'])
  })
  it('a schedule', () => {
    expect(say({ actionType: 'budget_schedule_update', entityId: 's1', payloadAfter: { fields: ['enabled'], enabled: false } })).toEqual(['Weekend', 'schedule', 'On', 'Off'])
    expect(say({ actionType: 'budget_schedule_update', entityId: 's1', payloadAfter: { fields: ['name', 'windows'], enabled: true } })).toEqual(['Weekend', 'schedule', null, 'Changed'])
  })
  it('an engine, and "May Nexus change it" of a campaign', () => {
    const of = (p: object) => { const s = switchSaid({ action: 'set_engine_switch', entityId: 'auto-bid', before: { mode: 'OFF' }, after: { mode: 'AUTO' }, metadata: null, ...p }, () => 'Auto-bid'); return [s.about, s.what, s.before, s.after] }
    expect([of({}), of({ action: 'set_live_writes', before: { liveBidWritesEnabled: false }, after: { liveBidWritesEnabled: true }, metadata: { campaignName: 'Lamp exact' } })]).toEqual([['Auto-bid', 'rule_switch', 'Off', 'Auto'], ['Lamp exact', 'may', 'No', 'Yes']])
  })
})
describe('the limits', () => {
  const changes = [{ field: 'maxBidCents', label: 'Highest bid (cents)', from: 70, to: 90 }, { field: 'maxChangePct', label: 'x', from: null, to: 25 }, { field: 'negateMinClicks', label: 'Negate: least clicks (number)', from: 15, to: 20 }]
  it('🔴 each number that a save moved, with its market', () => {
    expect(limitsSaid({ level: 'MARKET', market: 'IT', changes }, 'IT market', false)).toEqual([
      { what: 'limit', unit: 'money', about: 'Italy: highest bid', before: '70', after: '90', market: 'IT' }, { what: 'limit', unit: 'percent', about: 'Italy: most a bid may move at once', before: null, after: '25', market: 'IT' }, { what: 'limit', unit: 'word', about: 'Italy: negate: least clicks', before: '15', after: '20', market: 'IT' }])
    expect(limitsSaid({ level: 'PRODUCT', market: 'UK', changes: changes.slice(0, 1) }, 'Red lamp (UK)', false)[0]!.about).toBe('Red lamp, United Kingdom: highest bid')
  })
  it('🔴 a person who may not see money sees that it moved, not from what to what', () => {
    expect(limitsSaid({ level: 'MARKET', market: 'IT', changes }, null, true).map((s) => [s.before, s.after])).toEqual([[null, null], [null, '25'], ['15', '20']])
    const policy = { actionType: 'delete_bid_policy', entityType: 'BID_POLICY', payloadBefore: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', enabled: true, minBidCents: 30, maxBidCents: 90 } }
    expect([say(policy), say(policy, true)]).toEqual([['Italy: older limit of the bids', 'limit', '30|90', null], ['Italy: older limit of the bids', 'limit', null, null]])
    const brake = { actionType: 'tune_engine_setting', entityId: 'breaker', payloadBefore: { maxActionsPerHour: null, maxHourlySpendCentsEur: 50000 }, payloadAfter: { maxActionsPerHour: 100, maxHourlySpendCentsEur: 20000 } }
    expect([say(brake), say(brake, true)]).toEqual([['Brakes of Nexus', 'limit', 'the usual number of changes an hour, €500 an hour', '100 changes an hour, €200 an hour'], ['Brakes of Nexus', 'limit', 'the usual number of changes an hour', '100 changes an hour']])
  })
  it('nothing is said of a line that has a kind of its own', () => expect([say({ actionType: 'AD_BID_UPDATE' }), countryOf('ALL')]).toEqual([null, 'ALL']))
})
describe('the cost of a product', () => {
  it('🔴 from what to what; sizes with more than one cost from the lowest to the highest', () => {
    expect(costMoved({ costs: { A: '6.64', B: '6.64' } }, { costEur: 12.34 })).toEqual({ unit: 'money', before: '664', after: '1234' })
    expect(costMoved({ costs: { A: '5', B: '6.64', C: null } }, { costEur: 12.34 })).toEqual({ unit: 'range', before: '500|664', after: '1234|1234' })
    expect(costMoved({ costs: { A: null } }, { costEur: 7 })).toEqual({ unit: 'money', before: null, after: '700' })
  })
})
