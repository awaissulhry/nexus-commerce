/**
 * Outbound › Warehouse routing — the Rules view's model (boards O32WarehouseRouting, O32cRoutingTest).
 */
import { describe, expect, it } from 'vitest'
import {
  FROZEN_HELD, NOT_LISTED, PRIORITY_MAX, answerFits, blankDraft, channelOptions, countWords, createKeyKept, createNotice, draftBody, draftErrors, draftOf, editorTitle, focusAfterDelete, hasErrors, lostAnswer, matchChips, ruleRows,
  sortRules, testBody, testView, warehouseOptions, writeNotice, type RoutingRule, type RulesAnswer, type Warehouse,
} from './routingModel'

const MAIN: Warehouse = { id: 'wh_main', code: 'IT-MAIN', name: 'Riccione main warehouse', isDefault: true }
const NORD: Warehouse = { id: 'wh_nord', code: 'IT-NORD', name: 'North warehouse', isDefault: false }

const rule = (over: Partial<RoutingRule>): RoutingRule => ({
  id: 'rr_1', name: 'Italy orders → IT-MAIN', priority: 10, channel: null, marketplace: null, shippingCountry: 'IT',
  warehouseId: MAIN.id, warehouse: { id: MAIN.id, code: MAIN.code, name: MAIN.name }, isActive: true, notes: 'Closest to Italian buyers',
  createdAt: '2026-12-01T10:00:00.000Z', ...over,
})

const ANSWER: RulesAnswer = {
  warehouses: [MAIN, NORD],
  rules: [
    rule({ id: 'rr_3', name: 'Winter overflow → IT-NORD', priority: 30, shippingCountry: 'DE', warehouseId: NORD.id, warehouse: { id: NORD.id, code: NORD.code, name: NORD.name }, isActive: false, notes: null }),
    rule({ id: 'rr_2', name: 'Amazon EU → IT-MAIN', priority: 20, channel: 'AMAZON', shippingCountry: null, notes: '  ' }),
    rule({ id: 'rr_1' }),
  ],
}

describe('the list', () => {
  it('reads top to bottom by priority, the older rule first on a tie (the resolve order)', () => {
    const tie = [rule({ id: 'b', priority: 5, createdAt: '2026-12-02' }), rule({ id: 'a', priority: 5, createdAt: '2026-12-01' }), rule({ id: 'c', priority: 1 })]
    expect(sortRules(tie).map((r) => r.id)).toEqual(['c', 'a', 'b'])
  })

  it('draws each rule as on the board: tags, the warehouse code over its name, the note or a dash', () => {
    const rows = ruleRows(ANSWER)
    expect(rows.map((r) => r.name)).toEqual(['Italy orders → IT-MAIN', 'Amazon EU → IT-MAIN', 'Winter overflow → IT-NORD'])
    expect(rows[0]).toMatchObject({ priority: 10, notes: 'Closest to Italian buyers', whCode: 'IT-MAIN', whName: 'Riccione main warehouse', on: true })
    expect(rows[1]!.notes).toBe('—')
    expect(rows[1]!.chips).toEqual([{ word: 'Amazon', tone: 'info' }])
    expect(rows[2]).toMatchObject({ whCode: 'IT-NORD', on: false })
    expect(ruleRows(null)).toEqual([])
  })

  it('a rule whose warehouse is no longer active keeps the name its read carries; an unknown one never shows its id', () => {
    const gone = ruleRows({ warehouses: [MAIN], rules: [rule({ warehouseId: 'wh_old', warehouse: { id: 'wh_old', code: 'OLD', name: 'Old shed' } })] })
    expect(gone[0]).toMatchObject({ whCode: 'OLD', whName: 'Old shed' })
    const lost = ruleRows({ warehouses: [MAIN], rules: [rule({ warehouseId: 'wh_x', warehouse: null })] })
    expect(lost[0]).toMatchObject({ whCode: '—', whName: NOT_LISTED })
  })

  it('tags: channel (blue), market, ship-to; nothing set matches every order', () => {
    expect(matchChips({ channel: 'EBAY', marketplace: 'IT', shippingCountry: 'DE' })).toEqual([
      { word: 'eBay', tone: 'info' }, { word: 'Market IT', tone: 'neutral' }, { word: '→ DE', tone: 'neutral' },
    ])
    expect(matchChips({ channel: null, marketplace: null, shippingCountry: null })).toEqual([{ word: 'Every order', tone: 'neutral' }])
    expect(matchChips({ channel: 'WOO', marketplace: null, shippingCountry: null })[0]!.word).toBe('WOO')
  })

  it('the toolbar count, with one and many', () => {
    expect(countWords(3, 2)).toBe('3 rules · 2 warehouses · top to bottom, the first match wins')
    expect(countWords(1, 1)).toBe('1 rule · 1 warehouse · top to bottom, the first match wins')
  })
})

describe('New / Edit', () => {
  it('a new rule goes last (+10) and ships from the default warehouse', () => {
    expect(blankDraft(ANSWER)).toMatchObject({ id: null, name: '', priority: '40', warehouseId: MAIN.id, active: true })
    expect(blankDraft({ rules: [], warehouses: [NORD] })).toMatchObject({ priority: '10', warehouseId: NORD.id })
    expect(blankDraft(null)).toMatchObject({ priority: '10', warehouseId: '' })
    expect(editorTitle(blankDraft(ANSWER))).toBe('New routing rule')
  })

  it('Edit fills the form from the rule', () => {
    const d = draftOf(ANSWER.rules[1]!)
    expect(d).toEqual({ id: 'rr_2', name: 'Amazon EU → IT-MAIN', priority: '20', channel: 'AMAZON', marketplace: '', country: '', warehouseId: MAIN.id, active: true, notes: '  ' })
    expect(editorTitle(d)).toBe('Edit routing rule')
  })

  it('asks for a name, a whole-number priority and a warehouse', () => {
    const d = { ...blankDraft(ANSWER), name: '  ', priority: '1.5', warehouseId: '' }
    expect(draftErrors(d)).toEqual({ name: 'Give the rule a name', priority: 'A whole number: lower is checked first', warehouse: 'Pick the warehouse it ships from' })
    expect(hasErrors(draftErrors({ ...d, name: 'x', priority: '-5', warehouseId: MAIN.id }))).toBe(false)
    // The column is a PostgreSQL integer: past it the save would fail.
    expect(draftErrors({ ...d, name: 'x', priority: String(PRIORITY_MAX), warehouseId: MAIN.id })).toEqual({})
    expect(draftErrors({ ...d, name: 'x', priority: '2147483648', warehouseId: MAIN.id }).priority).toBe('Between -2147483648 and 2147483647')
    expect(draftErrors({ ...d, name: 'x', priority: '-2147483649', warehouseId: MAIN.id }).priority).toBe('Between -2147483648 and 2147483647')
  })

  it('sends codes in capitals, empty fields as null (they match every order), the number as a number', () => {
    const d = { ...blankDraft(ANSWER), name: '  Germany ', priority: ' 25 ', channel: '', marketplace: ' de ', country: 'de', notes: ' ' }
    expect(draftBody(d)).toEqual({ name: 'Germany', priority: 25, channel: null, marketplace: 'DE', shippingCountry: 'DE', warehouseId: MAIN.id, isActive: true, notes: null })
  })

  it('a channel or warehouse the rule already has stays choosable', () => {
    expect(channelOptions('').map((o) => o.label)).toEqual(['Any channel', 'Amazon', 'eBay', 'Shopify', 'Etsy'])
    expect(channelOptions('amazon').at(-1)).toEqual({ value: 'amazon', label: 'amazon' })
    expect(warehouseOptions([MAIN, NORD], null).map((o) => o.label)).toEqual(['IT-MAIN · Riccione main warehouse (default)', 'IT-NORD · North warehouse'])
    const old = rule({ warehouseId: 'wh_old', warehouse: { id: 'wh_old', code: 'OLD', name: 'Old shed' } })
    expect(warehouseOptions([MAIN], old).at(-1)).toEqual({ value: 'wh_old', label: 'OLD · Old shed (not active)' })
  })
})

describe('answers', () => {
  it('says what each write did, in the board words', () => {
    expect(writeNotice('add', 'x', 201, {})).toEqual({ tone: 'success', title: 'Routing rule added', description: 'Lower numbers are checked first.' })
    expect(writeNotice('save', 'x', 200, {}).title).toBe('Routing rule saved')
    expect(writeNotice('switch', 'Winter', 200, {}, true).title).toBe('“Winter” switched on')
    expect(writeNotice('switch', 'Winter', 200, {}, false)).toEqual({ tone: 'success', title: '“Winter” paused', description: 'It counts for the next orders that come in.' })
    expect(writeNotice('delete', 'Winter', 200, {})).toEqual({ tone: 'success', title: '“Winter” deleted', description: 'Orders it routed keep their warehouse.' })
  })

  it('a refusal says why and that nothing changed; a gone rule says so', () => {
    expect(writeNotice('add', 'x', 400, { error: 'This address is lent stock.' })).toEqual({ tone: 'danger', title: 'The rule was not added', description: 'This address is lent stock. Nothing was changed.' })
    expect(writeNotice('save', 'x', 403, null).description).toBe('You need the Manage carriers permission to change warehouse routing. Nothing was changed.')
    expect(writeNotice('save', 'x', 403, { error: 'missing carriers.manage', code: 'forbidden' }).description).toMatch(/^You need the Manage carriers permission/)
    // A 403 that is not a permission says its own words.
    expect(writeNotice('save', 'x', 403, { error: 'Refresh this page and try again.', code: 'csrf_failed' }).description).toBe('Refresh this page and try again. Nothing was changed.')
    expect(writeNotice('add', 'x', 403, { error: 'route has no permission mapping', code: 'route_unmapped' }).description).toBe('route has no permission mapping Nothing was changed.')
    expect(writeNotice('delete', 'W', 404, null)).toEqual({ tone: 'danger', title: '“W” was not deleted', description: 'The rule is gone: someone deleted it. The list is read again.' })
  })

  it('a lost answer is "Outcome unknown", never a success or a failure', () => {
    expect(lostAnswer(null)).toBe(true)
    expect(lostAnswer(504)).toBe(true)
    expect(lostAnswer(500)).toBe(false)
    const n = writeNotice('add', 'x', null, null)
    expect(n).toEqual({ tone: 'danger', title: 'Outcome unknown', description: 'No answer from Nexus. Press Save rule again: it sends the same request, so the rule is added once. Cancel leaves it as it is.' })
    expect(writeNotice('switch', 'x', 502, null).description).toMatch(/^Nexus answered 502\. /)
  })
})

describe('Test routing', () => {
  it('sends codes in capitals; an empty market is null', () => {
    expect(testBody({ channel: 'SHOPIFY', marketplace: ' ', country: 'de' })).toEqual({ channel: 'SHOPIFY', marketplace: null, shippingCountry: 'DE' })
  })

  it('a rule match: the warehouse by name (code), the way and the rule', () => {
    const v = testView({ warehouseId: MAIN.id, ruleId: 'rr_1', ruleName: 'Italy orders → IT-MAIN', source: 'RULE_MATCH', scoreSummary: null }, [MAIN, NORD])
    expect(v).toEqual({ tone: 'success', title: 'Ships from Riccione main warehouse (IT-MAIN)', method: { word: 'Rule match', tone: 'info' }, rule: 'Italy orders → IT-MAIN', scored: false, scores: [] })
  })

  it('a warehouse missing from the list (inactive) is named from the matched rule; never a raw id', () => {
    const old = rule({ id: 'rr_old', name: 'Old shed rule', warehouseId: 'wh_old', warehouse: { id: 'wh_old', code: 'OLD', name: 'Old shed' } })
    const v = testView({ warehouseId: 'wh_old', ruleId: 'rr_old', ruleName: null, source: 'RULE_MATCH' }, [MAIN], [old])
    expect(v.title).toBe('Ships from Old shed (OLD)')
    expect(v.rule).toBe('Old shed rule')
    const x = testView({ warehouseId: 'wh_x', ruleId: null, ruleName: null, source: 'SCORED', scoreSummary: { wh_x: { proximityScore: 0, stockScore: 0, total: 0 } } }, [MAIN])
    expect(x.title).toBe('Ships from a warehouse not in the list')
    expect(x.scores[0]!.warehouse).toBe(NOT_LISTED)
    expect(JSON.stringify(x)).not.toContain('"wh_x · ')
  })

  it('on a tie the warehouse the resolve chose leads and is marked', () => {
    const tie = { proximityScore: 0, stockScore: 0, total: 0 }
    const v = testView({ warehouseId: NORD.id, ruleId: null, ruleName: null, source: 'SCORED', scoreSummary: { [MAIN.id]: tie, [NORD.id]: tie } }, [MAIN, NORD])
    expect(v.scores.map((s) => [s.id, s.chosen])).toEqual([[NORD.id, true], [MAIN.id, false]])
  })

  it('scored: no rule matched, the scores per warehouse best first, by code and name', () => {
    const v = testView({
      warehouseId: MAIN.id, ruleId: null, ruleName: null, source: 'SCORED',
      scoreSummary: { [NORD.id]: { proximityScore: 0, stockScore: 0, total: 0 }, [MAIN.id]: { proximityScore: 0, stockScore: 1, total: 1 }, wh_gone: { proximityScore: 0, stockScore: 0, total: 0 } },
    }, [MAIN, NORD])
    expect(v.method).toEqual({ word: 'Scored', tone: 'neutral' })
    expect(v.rule).toBe('No rule matched')
    expect(v.scored).toBe(true)
    expect(v.scores).toEqual([
      { id: MAIN.id, warehouse: 'IT-MAIN · Riccione main warehouse', same: 0, def: 1, total: 1, chosen: true },
      { id: NORD.id, warehouse: 'IT-NORD · North warehouse', same: 0, def: 0, total: 0, chosen: false },
      { id: 'wh_gone', warehouse: NOT_LISTED, same: 0, def: 0, total: 0, chosen: false },
    ])
  })

  it('no warehouse at all: a danger answer, no scores', () => {
    const v = testView({ warehouseId: null, ruleId: null, ruleName: null, source: 'NONE' }, [])
    expect(v).toMatchObject({ tone: 'danger', title: 'No warehouse can ship it', method: { word: 'No warehouse', tone: 'danger' }, scored: false })
  })
})

describe('the keyed create (one key per New rule editor)', () => {
  const RUNNING = { error: 'The same request is still running. Wait for its result before sending it again.' }
  const REUSED = { error: 'This Idempotency-Key was already used for a different request.' }

  it('keeps the key (editor open and frozen) only while the outcome is unknown', () => {
    // Unknown: no answer, a gateway's 502–504, the proxy's own plain-text 500, the same request still running.
    expect(createKeyKept(null, null)).toBe(true)
    for (const s of [502, 503, 504]) expect(createKeyKept(s, null)).toBe(true)
    expect(createKeyKept(500, null)).toBe(true)
    expect(createKeyKept(409, RUNNING)).toBe(true)
    // Settled: added, refused by the route, refused by the key layer, an API 500 with its own words.
    expect(createKeyKept(201, { success: true })).toBe(false)
    expect(createKeyKept(400, { error: 'name required' })).toBe(false)
    expect(createKeyKept(422, REUSED)).toBe(false)
    expect(createKeyKept(500, { error: 'boom' })).toBe(false)
  })

  it('says what a Save of a new rule did, and what to press after an unknown outcome', () => {
    expect(createNotice('x', 201, { success: true })).toEqual({ tone: 'success', title: 'Routing rule added', description: 'Lower numbers are checked first.' })
    expect(createNotice('x', 504, null)).toEqual({ tone: 'danger', title: 'Outcome unknown', description: 'Nexus answered 504. Press Save rule again: it sends the same request, so the rule is added once. Cancel leaves it as it is.' })
    expect(createNotice('x', 500, null).title).toBe('Outcome unknown')
    expect(createNotice('x', 409, RUNNING)).toMatchObject({ tone: 'warning', title: 'Still saving' })
    expect(createNotice('x', 422, REUSED)).toMatchObject({ tone: 'danger', title: 'The rule was not added' })
    expect(createNotice('x', 400, { error: 'warehouseId required' }).description).toBe('warehouseId required Nothing was changed.')
    expect(FROZEN_HELD).toMatch(/^Outcome unknown: press Save rule again/)
  })
})

describe('a Test answer counts only for what it was asked', () => {
  const input = { channel: 'SHOPIFY', marketplace: '', country: 'DE' }
  it('same run and same inputs: shown', () => {
    expect(answerFits({ seq: 3, input }, { seq: 3, input: { ...input } })).toBe(true)
  })
  it('an edit, a close or a reopen since the press (a new run), or other inputs: dropped', () => {
    expect(answerFits({ seq: 3, input }, { seq: 4, input })).toBe(false)
    expect(answerFits({ seq: 3, input }, { seq: 3, input: { ...input, country: 'FR' } })).toBe(false)
    expect(answerFits({ seq: 3, input }, { seq: 3, input: { ...input, channel: 'EBAY' } })).toBe(false)
    expect(answerFits({ seq: 3, input }, { seq: 3, input: { ...input, marketplace: 'IT' } })).toBe(false)
  })
})

describe('the focus after a delete', () => {
  it('the next row, else the previous one, else none (New rule)', () => {
    expect(focusAfterDelete(['a', 'b', 'c'], 'b')).toBe('c')
    expect(focusAfterDelete(['a', 'b', 'c'], 'c')).toBe('b')
    expect(focusAfterDelete(['a'], 'a')).toBeNull()
    expect(focusAfterDelete(['a', 'b'], 'gone')).toBe('a')
  })
})
