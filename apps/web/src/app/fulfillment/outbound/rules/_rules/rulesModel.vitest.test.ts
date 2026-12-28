/**
 * Outbound › Shipping rules — the list's model (board O30ShippingRules). The rules are the board's seven (RULES0).
 */
import { describe, expect, it } from 'vitest'
import {
  RULE_GONE_WORDS, DEFAULT_ROW_ID, actChips, condChips, doesWords, heatOf, waterfallRows, waterfallSub, copyBody, copyPlaceFailedNotice, deleteQuestion, errorWords, failedNotice,
  matchedWords, moved, movedNotice, notMovedNotice, orderFailedNotice, parseRulesParams, priorityPatches, ruleRows, toggledNotice,
  withCopy, withRulesParams, type ShippingRule,
} from './rulesModel'

const HELMETS = ['XAVIA-HLM-WHT-S', 'XAVIA-HLM-WHT-M', 'XAVIA-HLM-WHT-L', 'XAVIA-HLM-BLK-M']
const NOW = new Date('2026-12-09T15:00:00')
const rule = (id: string, priority: number, over: Partial<ShippingRule>): ShippingRule => ({
  id, name: id, description: null, priority, isActive: true, conditions: {}, actions: {}, triggerCount: 0, lastFiredAt: null, ...over,
})
const RULES: ShippingRule[] = [
  rule('r1', 10, { name: 'Orders over €500', conditions: { orderTotalCentsMin: 50000 }, actions: { holdForReview: true }, triggerCount: 14, lastFiredAt: '2026-12-08T19:56:00' }),
  rule('r2', 20, { name: 'Outside the EU', conditions: { destinationCountry: ['GB', 'US', 'CH', 'NO'] }, actions: { preferCarrierCode: 'MANUAL' } }),
  rule('r3', 30, { name: 'Small parcels IT', conditions: { destinationCountry: ['IT'], orderTotalCentsMax: 10000 }, actions: { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'GLS Business Parcel 0-2 kg' }, triggerCount: 86, lastFiredAt: '2026-12-09T07:02:00' }),
  rule('r4', 40, { name: 'Amazon Prime → Buy Shipping', conditions: { channel: ['AMAZON'], isPrime: true }, actions: { preferCarrierCode: 'AMAZON_BUY_SHIPPING' } }),
  rule('r5', 50, { name: 'Helmets insured', conditions: { skuMatch: { mode: 'any', skus: HELMETS } }, actions: { requireSignature: true, requireInsurance: true, insuranceCents: 45000 } }),
  rule('r6', 60, { name: 'Three items or more', conditions: { itemCountMin: 3 }, actions: { packagingId: 'Double-wall box 40 × 30 × 20', addLabel: 'Fragile' } }),
  rule('r7', 70, { name: 'Heavy parcels (over 2 kg)', isActive: false, conditions: { weightGramsMin: 2000 }, actions: { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'BRT Express 0-3 kg' } }),
]
const words = (chips: { w: string }[]) => chips.map((c) => c.w)

describe('condition chips (board condChips)', () => {
  it('say each condition in the board words', () => {
    expect(words(condChips(RULES[0]!.conditions))).toEqual(['Total ≥ €500'])
    expect(words(condChips(RULES[1]!.conditions))).toEqual(['Ships to GB, US, CH, NO'])
    expect(words(condChips(RULES[2]!.conditions))).toEqual(['Ships to IT', 'Total ≤ €100'])
    expect(condChips(RULES[3]!.conditions)).toEqual([{ w: 'Amazon', tone: 'info', icon: 'store' }, { w: 'Prime', tone: 'info', icon: 'prime' }])
    expect(words(condChips(RULES[5]!.conditions))).toEqual(['3+ lines'])
    expect(words(condChips({ channel: ['EBAY', 'MANUAL'], marketplace: ['IT'], itemCountMax: 2, isPrime: false }))).toEqual(['eBay or Manual orders', 'Market IT', 'At most 2 lines', 'Not Prime'])
  })
  it('SKU match carries the SKUs in its title', () => {
    expect(condChips(RULES[4]!.conditions)).toEqual([{ w: 'Any of 4 SKUs', tone: 'neutral', title: HELMETS.join(', '), icon: 'sku' }])
    expect(words(condChips({ skuMatch: { mode: 'all', skus: ['A', 'B'] } }))).toEqual(['All of 2 SKUs'])
  })
  it('weight and hazmat are live conditions since #3162: no "not checked yet" mark', () => {
    expect(condChips(RULES[6]!.conditions)).toEqual([{ w: 'Weight ≥ 2000 g', tone: 'neutral', icon: 'weight', short: '≥ 2000 g' }])
    expect(words(condChips({ weightGramsMax: 500, hasHazmat: true }))).toEqual(['Weight ≤ 500 g', 'Hazmat'])
    expect(words(condChips({ hasHazmat: false }))).toEqual(['No hazmat'])
  })
  it('no condition = Every order (also a null from the API)', () => {
    expect(words(condChips({}))).toEqual(['Every order'])
    expect(words(condChips(null))).toEqual(['Every order'])
  })
})

describe('action chips (board actChips)', () => {
  it('carrier, service and hold apply now; the rest is saved, not applied', () => {
    expect(actChips(RULES[2]!.actions)).toEqual([{ w: 'Sendcloud', tone: 'info', later: false, icon: 'carrier' }, { w: 'GLS Business Parcel 0-2 kg', tone: 'info', later: false, icon: 'service' }])
    expect(actChips(RULES[0]!.actions)).toEqual([{ w: 'Hold for review', tone: 'warning', later: false, icon: 'hold' }])
    expect(actChips(RULES[4]!.actions)).toEqual([{ w: 'Signature', tone: 'neutral', later: true, icon: 'signature' }, { w: 'Insure €450', tone: 'neutral', later: true, icon: 'insure' }])
    expect(words(actChips(RULES[5]!.actions))).toEqual(['Double-wall box 40 × 30 × 20', 'Label “Fragile”'])
    expect(words(actChips({ preferCarrierCode: 'AMAZON_BUY_SHIPPING' }))).toEqual(['Amazon Buy Shipping'])
  })
  it('a service without a carrier is ignored, and says so', () => {
    expect(actChips({ preferServiceCode: 'BRT Express' })).toEqual([{ w: 'BRT Express · ignored without a carrier', tone: 'warning', later: false, icon: 'service' }])
  })
})

describe('rows', () => {
  it('number every rule in the whole order; paused rules hide until asked', () => {
    const on = ruleRows(RULES, { showPaused: false, q: '', now: NOW })
    expect(on.map((r) => r.n)).toEqual([1, 2, 3, 4, 5, 6])
    const all = ruleRows(RULES, { showPaused: true, q: '', now: NOW })
    expect(all.at(-1)).toMatchObject({ n: 7, last: true, fired: 'Never', lastWords: 'no match yet' })
    expect(all[0]).toMatchObject({ first: true, fired: '14 times', hasLater: false })
    expect(all[4]!.hasLater).toBe(true)
  })
  it('search the names, any case', () => {
    expect(ruleRows(RULES, { showPaused: true, q: ' HELMET', now: NOW }).map((r) => r.rule.id)).toEqual(['r5'])
    expect(ruleRows(RULES, { showPaused: false, q: 'heavy', now: NOW })).toEqual([])
  })
  it('Matched: count and when; today says Today', () => {
    expect(matchedWords(RULES[2]!, NOW)).toEqual({ fired: '86 times', last: 'last Today 07:02' })
    expect(matchedWords(RULES[0]!, NOW).last).toBe('last Yesterday 19:56')
    expect(matchedWords({ triggerCount: 1, lastFiredAt: null }, NOW)).toEqual({ fired: '1 time', last: 'no match yet' })
  })
})

describe('order: first match wins', () => {
  it('Move up / down swaps neighbours; nothing past the ends', () => {
    expect(moved(RULES, 'r3', -1)!.map((r) => r.id).slice(0, 3)).toEqual(['r1', 'r3', 'r2'])
    expect(moved(RULES, 'r3', 1)!.map((r) => r.id).slice(2, 4)).toEqual(['r4', 'r3'])
    expect(moved(RULES, 'r1', -1)).toBeNull()
    expect(moved(RULES, 'r7', 1)).toBeNull()
    expect(moved(RULES, 'nope', 1)).toBeNull()
  })
  it('saves priorities 10, 20, 30 … only where they changed', () => {
    expect(priorityPatches(moved(RULES, 'r3', -1)!)).toEqual([{ id: 'r3', priority: 20 }, { id: 'r2', priority: 30 }])
    expect(priorityPatches(RULES)).toEqual([])
    expect(priorityPatches([{ id: 'a', priority: 100 }, { id: 'b', priority: 100 }])).toEqual([{ id: 'a', priority: 10 }, { id: 'b', priority: 20 }])
  })
  it('Duplicate: a paused copy right under the original', () => {
    expect(copyBody(RULES, 'r5')).toEqual({
      name: 'Helmets insured (copy)', description: null, isActive: false, priority: 60,
      conditions: RULES[4]!.conditions, actions: RULES[4]!.actions,
    })
    expect(copyBody(RULES, 'nope')).toBeNull()
    const copy = rule('c', 60, { isActive: false })
    const order = withCopy(RULES, 'r5', copy)
    expect(order.map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'c', 'r6', 'r7'])
    expect(priorityPatches(order)).toEqual([{ id: 'r6', priority: 70 }, { id: 'r7', priority: 80 }])
    // The re-read already holding the copy: it is not counted twice.
    expect(withCopy(order, 'r5', copy).map((r) => r.id)).toEqual(order.map((r) => r.id))
  })
})

describe('words', () => {
  it('notices and the delete question copy the board', () => {
    expect(movedNotice('Small parcels IT', -1).title).toBe('“Small parcels IT” moved up')
    expect(toggledNotice('Helmets insured', false)).toEqual({ tone: 'success', title: '“Helmets insured” paused', description: 'New shipments skip it. Shipments already made keep what it chose.' })
    expect(toggledNotice('Heavy', true).description).toBe('It counts for the next shipments created.')
    expect(deleteQuestion(RULES[0]!)).toEqual({
      title: 'Delete “Orders over €500”?', subtitle: 'It matched 14 times. This cannot be undone.',
      body: 'Shipments it already shaped keep their carrier and service. To stop it for a while, switch it off instead.',
    })
    expect(deleteQuestion(RULES[6]!).subtitle).toBe('It never matched. This cannot be undone.')
  })
  it('errors: a refused read names View inventory, a refused write Adjust inventory', () => {
    expect(errorWords(403, null, 'read')).toBe('You need the View inventory permission to see the shipping rules.')
    expect(errorWords(403, { error: 'Forbidden' }, 'write')).toBe('You need the Adjust inventory permission to change the shipping rules.')
  })
  it('errors: a write on a rule someone deleted (404) says so; the list is read again', () => {
    expect(errorWords(404, { error: 'This rule no longer exists.' }, 'write')).toBe(RULE_GONE_WORDS)
    expect(failedNotice('“A” could not be deleted', RULE_GONE_WORDS).description).toBe('This rule was deleted by someone else. The list is read again.')
  })
  it('errors: never raw server text with prisma or invocation in it; else the API words, the status or no answer', () => {
    const prisma = 'Invalid `prisma.shippingRule.update()` invocation:\n\nAn operation failed because it depends on one or more records'
    expect(errorWords(500, { error: prisma }, 'write')).toBe('The server answered 500.')
    expect(errorWords(500, { error: 'Bad PRISMA thing' }, 'read')).toBe('The server answered 500.')
    expect(errorWords(400, { error: 'name is required' }, 'write')).toBe('name is required')
    expect(errorWords(502, null, 'read')).toBe('The server answered 502.')
    expect(errorWords(null, null, 'write')).toBe('No answer from Nexus.')
  })
  it('a reorder that stopped part way says how many moved, and that the list is the server order', () => {
    expect(orderFailedNotice(2, 5, 'The server answered 500.')).toEqual({
      tone: 'danger', title: 'Part of the new order was saved (2 of 5)',
      description: 'The server answered 500. The list shows the order Nexus has now.',
    })
    expect(orderFailedNotice(0, 2, 'No answer from Nexus.').title).toBe('The new order was not saved')
    expect(copyPlaceFailedNotice('Outside the EU', 1, 3, 'x').title).toBe('Copied as “Outside the EU (copy)”, but only part of its place was saved (1 of 3)')
    expect(copyPlaceFailedNotice('Outside the EU', 0, 3, 'x').title).toBe('Copied as “Outside the EU (copy)”, but its place was not saved')
    expect(notMovedNotice('A').title).toBe('“A” was not moved')
  })
})

describe('the address', () => {
  it('?rule=<id|new> opens the editor, ?test=1 the test, ?rerun=1 the re-run; other params stay', () => {
    expect(parseRulesParams('rule=new')).toEqual({ rule: 'new', test: false, rerun: false })
    expect(parseRulesParams('test=1&order=o1')).toEqual({ rule: null, test: true, rerun: false })
    expect(parseRulesParams('rerun=1')).toEqual({ rule: null, test: false, rerun: true })
    expect(withRulesParams('rerun=1', { rerun: false })).toBe('')
    expect(withRulesParams('order=o1', { rule: 'r2' })).toBe('?order=o1&rule=r2')
    expect(withRulesParams('rule=r2', { rule: null })).toBe('')
    expect(withRulesParams('', { test: true })).toBe('?test=1')
    expect(withRulesParams('test=1&rule=r1', { test: false })).toBe('?rule=r1')
  })
})

describe('the visual pass (board O30): short words beside a glyph, the heat dot, the waterfall', () => {
  it('a chip with a glyph prints the board\'s short words; the full words stay in `w`', () => {
    expect(condChips(RULES[0]!.conditions)[0]).toMatchObject({ w: 'Total ≥ €500', short: '≥ €500', icon: 'money' })
    expect(condChips(RULES[1]!.conditions)[0]).toMatchObject({ w: 'Ships to GB, US, CH, NO', short: 'GB, US, CH, NO', icon: 'globe' })
    expect(condChips(RULES[5]!.conditions)[0]).toMatchObject({ w: '3+ lines', icon: 'lines' })
    expect(condChips(RULES[5]!.conditions)[0]!.short).toBeUndefined()
  })

  it('heat: matched in the last 7 days, before that, or never', () => {
    expect(heatOf(RULES[2]!, NOW)).toBe('recent')
    expect(heatOf({ triggerCount: 3, lastFiredAt: '2026-11-01T10:00:00' }, NOW)).toBe('older')
    expect(heatOf({ triggerCount: 3, lastFiredAt: null }, NOW)).toBe('older')
    expect(heatOf(RULES[1]!, NOW)).toBe('never')
    expect(ruleRows(RULES, { showPaused: true, q: '', now: NOW }).map((r) => r.heat)).toEqual(['recent', 'never', 'recent', 'never', 'never', 'never', 'never'])
  })

  it('what a rule does in one line: what the label gets now, else "label extras only"', () => {
    expect(doesWords(RULES[2]!.actions)).toBe('Sendcloud · GLS Business Parcel 0-2 kg')
    expect(doesWords(RULES[0]!.actions)).toBe('Hold for review')
    expect(doesWords(RULES[4]!.actions)).toBe('label extras only')
    expect(doesWords({})).toBe('nothing set')
  })

  it('the waterfall keeps the priority order, paused ones too, then the default "not counted"', () => {
    const rows = waterfallRows(RULES)
    expect(rows.map((r) => [r.label, r.sub, r.value, r.valueText])).toEqual([
      ['1. Orders over €500', 'Hold for review', 14, '14'],
      ['2. Outside the EU', 'Manual carrier', 0, 'never'],
      ['3. Small parcels IT', 'Sendcloud · GLS Business Parcel 0-2 kg', 86, '86'],
      ['4. Amazon Prime → Buy Shipping', 'Amazon Buy Shipping', 0, 'never'],
      ['5. Helmets insured', 'label extras only', 0, 'never'],
      ['6. Three items or more', 'label extras only', 0, 'never'],
      ['7. Heavy parcels (over 2 kg)', 'Paused · Sendcloud · BRT Express 0-3 kg', 0, 'never'],
      ['Default carrier — everything else', 'Shipments no rule matched · not logged', null, 'not counted'],
    ])
    expect(rows.at(-1)!.id).toBe(DEFAULT_ROW_ID)
    expect(rows[6]!.tone).toBe('neutral')
    expect(rows[0]!.tone).toBe('cat-1')
    expect(waterfallSub(RULES)).toBe('Matched since created · 7 rules, 6 on · checked top to bottom')
    expect(waterfallSub([RULES[0]!])).toBe('Matched since created · 1 rule, 1 on · checked top to bottom')
  })
})

describe('the tag of an order, and the label extras in use', () => {
  const tags = [{ id: 't1', name: 'Gift' }, { id: 't2', name: 'VIP' }]
  it('a tag stands by its name of today; a rule whose tag is deleted says that it matches nothing', () => {
    expect(condChips({ orderTags: ['t1', 't2'] }, tags)).toEqual([{ w: 'Tag Gift or VIP', short: 'Gift or VIP', tone: 'neutral', icon: 'tag' }])
    expect(condChips({ orderTags: ['t-gone'] }, tags)[0]).toMatchObject({ w: 'Tag a deleted tag', tone: 'warning', title: 'Its tag is deleted: this rule matches no order' })
  })
  it('signature, insurance, box and words are "Saved, not in use" until the rule uses them', () => {
    const extras = { requireSignature: true, requireInsurance: true, insuranceCents: 45_000, packagingId: 'Big box', addLabel: 'Fragile' }
    expect(actChips(extras).every((c) => c.later)).toBe(true)
    expect(actChips({ ...extras, useExtras: true }).some((c) => c.later)).toBe(false)
  })
})
