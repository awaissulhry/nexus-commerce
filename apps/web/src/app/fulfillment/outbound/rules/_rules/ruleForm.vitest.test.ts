/**
 * Outbound › Shipping rules — the editor's and the test's model (boards O30bRuleEditor, O30cRuleTest): the form ↔ rule
 * round trip, a save that keeps what the form did not change, the checks before a save, and the test's words.
 */
import { describe, expect, it } from 'vitest'
import {
  EDITOR_NOT_LOADED, EDIT_NO_ROLE, NO_ROLE_TEST, addressRefusal, notANumber, numOf,
  AMOUNT_WRONG, COUNT_WRONG, NAME_MISSING, RANGE_WRONG, bottomPriority, carrierOptions, channelChecks, formErrors, fromForm,
  channelMarketWords, isDirty, orderOptionWords, ordersHint, serviceCountry, serviceHint, serviceMissing, serviceOptions, saveBody, saveProblem, testProblem, testResult, toForm, type SimulateAnswer,
} from './ruleForm'
import { RULES_WRITE_HELD, type ShippingRule } from './rulesModel'

const HELMETS = ['XAVIA-HLM-WHT-S', 'XAVIA-HLM-WHT-M']
const rule = (over: Partial<ShippingRule>): ShippingRule => ({
  id: 'r', name: 'Rule', description: null, priority: 10, isActive: true, conditions: {}, actions: {}, triggerCount: 0, lastFiredAt: null, ...over,
})
const FULL = rule({
  name: 'Everything', description: 'All fields',
  conditions: {
    channel: ['AMAZON', 'EBAY'], marketplace: ['IT', 'DE'], destinationCountry: ['IT'], orderTotalCentsMin: 12345, orderTotalCentsMax: 50000,
    itemCountMin: 1, itemCountMax: 3, weightGramsMin: 250, weightGramsMax: 2000, isPrime: true, hasHazmat: false,
    skuMatch: { mode: 'all', skus: HELMETS },
  },
  actions: {
    preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'BRT Express', holdForReview: true, requireSignature: true, requireInsurance: true,
    insuranceCents: 45000, packagingId: 'Box 40 × 30 × 12', addLabel: 'Fragile',
  },
})

describe('form ↔ rule', () => {
  it('every field the applier knows goes into the form and comes back the same', () => {
    const f = toForm(FULL)
    expect(f).toMatchObject({
      name: 'Everything', description: 'All fields', mk: 'IT, DE', dest: 'IT', totMin: '123.45', totMax: '500', itMin: '1', itMax: '3',
      wMin: '250', wMax: '2000', prime: 'yes', hazmat: 'no', skuMode: 'all', skus: HELMETS.join(', '), carrier: 'SENDCLOUD',
      service: 'BRT Express', hold: true, sig: true, ins: true, insAmt: '450', pack: 'Box 40 × 30 × 12', label: 'Fragile',
    })
    expect(f.ch).toMatchObject({ AMAZON: true, EBAY: true, SHOPIFY: false })
    expect(fromForm(f)).toEqual({ conditions: FULL.conditions, actions: FULL.actions })
  })

  it('a new rule is an empty form that says nothing: every order, the default carrier', () => {
    const f = toForm(null)
    expect(f.name).toBe('')
    expect(Object.values(f.ch).some(Boolean)).toBe(false)
    expect(fromForm(f)).toEqual({ conditions: {}, actions: {} })
  })

  it('typed codes are upper case, comma between; amounts are cents', () => {
    const f = { ...toForm(null), mk: ' it, de ,,', dest: 'sm', totMin: '99.9', skus: 'xavia-a, XAVIA-B', insAmt: '12.34' }
    expect(fromForm(f).conditions).toEqual({ marketplace: ['IT', 'DE'], destinationCountry: ['SM'], orderTotalCentsMin: 9990, skuMatch: { mode: 'any', skus: ['XAVIA-A', 'XAVIA-B'] } })
    expect(fromForm(f).actions).toEqual({ insuranceCents: 1234 })
  })

  it('a channel or a carrier the board does not list is shown, not lost', () => {
    const f = toForm(rule({ conditions: { channel: ['TIKTOK'] }, actions: { preferCarrierCode: 'DHL' } }))
    expect(channelChecks(f.ch).map((c) => c.w)).toEqual(['Amazon', 'eBay', 'Shopify', 'Etsy', 'WooCommerce', 'Manual orders', 'TIKTOK'])
    expect(carrierOptions(f.carrier).map((o) => o.l)).toEqual(['Keep the default', 'Sendcloud', 'Amazon Buy Shipping', 'Manual carrier', 'DHL'])
    expect(fromForm(f)).toEqual({ conditions: { channel: ['TIKTOK'] }, actions: { preferCarrierCode: 'DHL' } })
  })
})

describe('a save keeps what the form did not change', () => {
  it('an untouched save writes the rule exactly as Nexus has it — and only the changed field differs', () => {
    const start = toForm(FULL)
    expect(saveBody(start, start, FULL)).toEqual({ conditions: FULL.conditions, actions: FULL.actions })
    const body = saveBody({ ...start, wMin: '300' }, start, FULL)
    expect(body.conditions).toEqual({ ...FULL.conditions, weightGramsMin: 300 })
    expect(body.actions).toEqual(FULL.actions)
    expect(body).not.toHaveProperty('name')
  })

  it('keys the editor has no field for survive, and so does a value the form cannot show', () => {
    const odd = rule({
      // Stored JSON may hold keys the type does not know.
      conditions: { orderTag: 'VIP', marketplace: ['it'], weightGramsMin: '500' } as unknown as ShippingRule['conditions'],
      actions: { labelFormat: 'A6', holdForReview: true } as unknown as ShippingRule['actions'],
    })
    const start = toForm(odd)
    expect(start.wMin).toBe('')
    const body = saveBody({ ...start, hold: false, name: 'Renamed' }, start, odd)
    expect(body).toEqual({
      name: 'Renamed',
      conditions: { orderTag: 'VIP', marketplace: ['it'], weightGramsMin: '500' },
      actions: { labelFormat: 'A6' },
    })
  })

  it('a field emptied by the person is removed; a field another person changed meanwhile keeps their value', () => {
    const start = toForm(FULL)
    const now = { ...FULL, conditions: { ...FULL.conditions, destinationCountry: ['SM'] } }
    const body = saveBody({ ...start, label: '' }, start, now)
    expect(body.actions).not.toHaveProperty('addLabel')
    expect(body.conditions.destinationCountry).toEqual(['SM'])
  })

  it('a new rule sends its name and description (empty → null)', () => {
    const start = toForm(null)
    expect(saveBody({ ...start, name: ' Small parcels ', hold: true }, start, null)).toEqual({
      name: 'Small parcels', description: null, conditions: {}, actions: { holdForReview: true },
    })
  })

  it('dirty is any change from the form as it opened', () => {
    const start = toForm(FULL)
    expect(isDirty(start, start)).toBe(false)
    expect(isDirty({ ...start, ch: { ...start.ch, ETSY: true } }, start)).toBe(true)
  })

  it('a new rule goes to the bottom: 10 more than the last priority', () => {
    expect(bottomPriority([{ priority: 10 }, { priority: 70 }, { priority: 20 }])).toBe(80)
    expect(bottomPriority([])).toBe(10)
  })
})

describe('checks before a save', () => {
  it('the name is needed (board words)', () => {
    expect(formErrors(toForm(null))).toEqual({ name: NAME_MISSING })
    expect(NAME_MISSING).toBe('Give the rule a name')
  })
  it('amounts, counts and grams are 0 or more; lines are whole; "up to" not under "from"', () => {
    const base = { ...toForm(null), name: 'x' }
    expect(formErrors({ ...base, totMin: '-1', itMin: '1.5', itMax: '0', wMin: '500', wMax: '200' })).toEqual({
      totMin: AMOUNT_WRONG, itMin: COUNT_WRONG, wMax: RANGE_WRONG,
    })
    expect(formErrors({ ...base, itMin: '3', itMax: '2' })).toEqual({ itMax: RANGE_WRONG })
    expect(formErrors({ ...base, totMin: '0', totMax: '0', wMin: '0.5' })).toEqual({})
  })
})

describe('number fields are text: what the browser cannot read is never an empty field', () => {
  it('"12,50" is 12.50 (1250 cents); "1.2.3", "abc", "1,234.5" are refused with words', () => {
    expect(numOf('12,50')).toBe(12.5)
    expect(numOf('  ')).toBeUndefined()
    // "1.000" was kept as 1 euro, and a rule "hold orders from 1.000" then held every order (06-22).
    for (const bad of ['1.2.3', 'abc', '1,234.5', '12 50', '1e3', '1.000', '2,500']) expect(numOf(bad)).toBeNaN()
    const base = { ...toForm(null), name: 'x' }
    expect(fromForm({ ...base, totMax: '12,50' }).conditions).toEqual({ orderTotalCentsMax: 1250 })
    expect(formErrors({ ...base, totMax: '12,50' })).toEqual({})
    expect(formErrors({ ...base, totMax: 'abc', wMin: '1.2.3', itMin: '3x' })).toEqual({
      totMax: 'Order total up to: write a number, for example 12.50',
      wMin: notANumber('wMin'),
      itMin: 'Order lines from: write a number, for example 3',
    })
  })
  it('an unreadable entry never reaches a save body as "no condition"', () => {
    const start = toForm(FULL)
    const form = { ...start, totMax: 'abc' }
    expect(Object.keys(formErrors(form))).toEqual(['totMax'])
    // The editor sends nothing while formErrors holds anything; the stored value would stay.
    expect(saveBody(start, start, FULL).conditions.orderTotalCentsMax).toBe(50000)
  })
})

describe('the address asks for a window that cannot open', () => {
  it('no Adjust inventory: the editor and the test say so and drop their params', () => {
    expect(EDIT_NO_ROLE).toBe('You need the Adjust inventory permission to edit shipping rules.')
    expect(addressRefusal({ rule: 'new', test: false }, { writeHeld: true, listFailed: false })).toEqual({
      notice: { tone: 'danger', title: 'The editor did not open', description: EDIT_NO_ROLE }, drop: { rule: null, test: false },
    })
    expect(addressRefusal({ rule: null, test: true }, { writeHeld: true, listFailed: false })!.notice.description).toBe(NO_ROLE_TEST)
  })
  it('the editor without a list: try again; the test does not need the list; nothing asked → nothing', () => {
    expect(addressRefusal({ rule: 'r1', test: false }, { writeHeld: false, listFailed: true })!.notice.description).toBe(EDITOR_NOT_LOADED)
    expect(addressRefusal({ rule: null, test: true }, { writeHeld: false, listFailed: true })).toBeNull()
    expect(addressRefusal({ rule: null, test: false }, { writeHeld: true, listFailed: true })).toBeNull()
  })
})

describe('a refused save says what happened', () => {
  it('no answer: the outcome is not known, and the words say so', () => {
    expect(saveProblem(null, null, true)).toMatchObject({ unsure: true, title: 'Nexus did not answer', description: expect.stringContaining('may have been added') })
    expect(saveProblem(null, null, false).description).toContain('may have been saved')
  })
  it('404: deleted by someone else; 403: the right it needs; 400: the server words, the form stays', () => {
    expect(saveProblem(404, { error: 'This rule no longer exists.' }, false)).toMatchObject({ gone: true, title: 'This rule no longer exists' })
    expect(saveProblem(403, null, false).description).toBe(RULES_WRITE_HELD)
    expect(saveProblem(400, { error: 'name is required' }, true).description).toBe('name is required Your changes are still here.')
    expect(saveProblem(500, { error: 'Invalid `prisma.shippingRule.update()` invocation' }, false).description).toBe('The server answered 500. Your changes are still here.')
  })
})

describe('the test (board O30cRuleTest)', () => {
  const answer: SimulateAnswer = {
    context: { channel: 'EBAY', marketplace: 'IT', destinationCountry: 'IT', weightGrams: 1250, orderTotalCents: 44900, itemCount: 1, isPrime: null, hasHazmat: false, skus: ['XAVIA-HLM-WHT-M'] },
    matchedRule: { ruleId: 'r5', ruleName: 'Helmets insured', priority: 50, actions: { requireSignature: true, requireInsurance: true, insuranceCents: 45000 } },
    trace: [
      { ruleId: 'r1', ruleName: 'Orders over €500', priority: 10, matched: false },
      { ruleId: 'r5', ruleName: 'Helmets insured', priority: 50, matched: true },
      { ruleId: 'r6', ruleName: 'Every order', priority: 60, matched: true },
    ],
    rulesEvaluated: 3,
  }
  it('the winner, its actions and the label-extras words', () => {
    const r = testResult(answer)
    expect(r.winner).toMatchObject({ name: 'Helmets insured', hasLater: true, noNow: true })
    expect(r.winner!.chips.map((c) => c.w)).toEqual(['Signature', 'Insure €450'])
  })
  it('every rule, top to bottom, in the board words', () => {
    const r = testResult(answer)
    expect(r.trace.map((t) => [t.name, t.word])).toEqual([
      ['Orders over €500', 'No match'], ['Helmets insured', 'Wins'], ['Every order', 'Would match, but a rule above won'],
    ])
    expect(r.evaluated).toBe('3 rules checked (paused rules are skipped)')
  })
  it('what the test used: the order facts, weight and hazmat included (live since #3162)', () => {
    expect(testResult(answer).used.map((u) => `${u.label}: ${u.value}`)).toEqual([
      'Channel: eBay', 'Market: IT', 'Ships to: IT', 'Order total: €449', 'Order lines: 1', 'Prime: Not an Amazon order',
      'Weight: 1250 g', 'Hazmat: No', 'Tags: None', 'SKUs: XAVIA-HLM-WHT-M',
    ])
    const unknown = testResult({ ...answer, matchedRule: null, context: { ...answer.context, weightGrams: null } })
    expect(unknown.winner).toBeNull()
    expect(unknown.used.find((u) => u.label === 'Weight')!.value).toBe('Not known (a product has no weight): weight rules do not match')
  })
  it('the order list and a test that did not run', () => {
    expect(orderOptionWords({ id: 'o1', channel: 'EBAY', marketplace: 'IT', channelOrderId: '13-11903-10288', totalPrice: 449 })).toBe('13-11903-10288 · eBay IT · €449')
    expect(orderOptionWords({ id: 'o2', channel: 'SHOPIFY', marketplace: null, channelOrderId: '#4472', totalPrice: 26.09, currencyCode: 'GBP' })).toBe('#4472 · Shopify · £26.09')
    expect(ordersHint(50, 50)).toBe('Orders we ship ourselves')
    expect(ordersHint(50, 120)).toBe('Orders we ship ourselves · the 50 due first of 120')
    expect(testProblem(null, null)).toBe('No answer from Nexus. A test saves nothing: run it again.')
    expect(testProblem(404, { error: 'Order not found' })).toBe('This order is no longer in Nexus. Pick another one.')
  })
})

describe('market names as Carrier Metrics writes them (audit settings: no raw EBAY-GLOBAL)', () => {
  it('a channel-wide market is "any market"; a market code stays; none is the channel alone', () => {
    expect(orderOptionWords({ id: 'o3', channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId: '13-11902-44871', totalPrice: 74.9 })).toBe('13-11902-44871 · eBay · any market · €74.90')
    expect(channelMarketWords('EBAY', 'GLOBAL')).toBe('eBay · any market')
    expect(channelMarketWords('AMAZON', 'IT')).toBe('Amazon IT')
    expect(channelMarketWords('SHOPIFY', null)).toBe('Shopify')
  })
  it('What the test used names a channel-wide market "Any market"', () => {
    const a: SimulateAnswer = {
      context: { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', destinationCountry: 'IT', weightGrams: null, orderTotalCents: 7490, itemCount: 1, isPrime: null, hasHazmat: false, skus: [] },
      matchedRule: null, trace: [], rulesEvaluated: 0,
    }
    expect(testResult(a).used.find((u) => u.label === 'Market')?.value).toBe('Any market')
  })
})

describe('the Service select (board O30bRuleEditor: a select of the live services)', () => {
  it('offers Keep the default, then the services by name as rules store them', () => {
    expect(serviceOptions(['GLS Business Parcel 0-2 kg', 'BRT Express', 'GLS Business Parcel 0-2 kg'], '')).toEqual([
      { v: '', l: 'Keep the default' }, { v: 'GLS Business Parcel 0-2 kg', l: 'GLS Business Parcel 0-2 kg' }, { v: 'BRT Express', l: 'BRT Express' },
    ])
  })
  it('keeps the service a rule already names, read or not, so a save never drops it', () => {
    expect(serviceOptions(['BRT Express'], 'Poste Crono').map((o) => o.v)).toEqual(['', 'BRT Express', 'Poste Crono'])
    expect(serviceOptions(null, 'Poste Crono').map((o) => o.v)).toEqual(['', 'Poste Crono'])
    expect(serviceOptions(null, '').map((o) => o.v)).toEqual([''])
    // A stored value with outer spaces keeps its exact value (the select shows it, not "Keep the default").
    expect(serviceOptions(['BRT Express'], ' BRT Express ').at(-1)).toEqual({ v: ' BRT Express ', l: 'BRT Express' })
  })
  it('marks a stored service the read list does not hold, and reads the list for the rule’s own country (audit r2)', () => {
    expect(serviceOptions(['BRT Express'], 'GLS Business Parcel 0-2 kg').at(-1)).toEqual({ v: 'GLS Business Parcel 0-2 kg', l: "GLS Business Parcel 0-2 kg (not in Sendcloud's list)" })
    expect(serviceOptions(null, 'Poste Crono').at(-1)).toEqual({ v: 'Poste Crono', l: 'Poste Crono' })
    expect(serviceMissing(['BRT Express'], ' BRT Express ')).toBe(false)
    expect(serviceMissing(['BRT Express'], '')).toBe(false)
    expect(serviceMissing(null, 'Poste Crono')).toBe(false)
    expect(serviceHint('read', { country: 'DE' })).toBe("Not one of Sendcloud's services to DE now: pick one from the list, or Keep the default")
    expect(serviceCountry('de, fr')).toBe('DE')
    expect(serviceCountry('')).toBe('IT')
    expect(serviceCountry('Germany')).toBe('IT')
  })
  it('the hint says when the list is being read or could not be', () => {
    expect(serviceHint('read')).toBe('Used only with a carrier picked')
    expect(serviceHint('reading')).toBe("Reading Sendcloud's services…")
    expect(serviceHint('other')).toMatch(/^Services are listed for Sendcloud/)
    expect(serviceHint('Nexus answered 500.')).toBe("Sendcloud's services could not be read: Nexus answered 500.")
  })
})

describe('order tag and label extras', () => {
  const stored = { name: 'R', description: null, conditions: { channel: ['EBAY'] }, actions: { requireSignature: true } }
  it('a tag is written by its id; a rule that nobody touched there keeps what it has', () => {
    const start = toForm(stored)
    expect(saveBody({ ...start, tags: ['t1'] }, start, stored).conditions).toEqual({ channel: ['EBAY'], orderTags: ['t1'] })
    const tagged = { ...stored, conditions: { orderTags: ['t1'] } }, from = toForm(tagged)
    expect(saveBody({ ...from, name: 'New name' }, from, tagged).conditions).toEqual({ orderTags: ['t1'] })
    expect(saveBody({ ...from, tags: [] }, from, tagged).conditions).toEqual({})
  })
  it('an old rule is not switched on by another change; its own tick does it, and it wants the insured sum', () => {
    const start = toForm(stored)
    expect(start.useExtras).toBe(false)
    expect(saveBody({ ...start, name: 'New name' }, start, stored).actions).toEqual({ requireSignature: true })
    expect(saveBody({ ...start, useExtras: true }, start, stored).actions).toEqual({ requireSignature: true, useExtras: true })
    expect(formErrors({ ...start, useExtras: true, ins: true }).insAmt).toBe('Write up to how much the parcel is insured')
    expect(formErrors({ ...start, ins: true }).insAmt).toBeUndefined()
  })
  it('a new rule uses what it asks for; without extras nothing is written', () => {
    const start = toForm(null)
    expect(saveBody({ ...start, name: 'R', sig: true }, start, null).actions).toEqual({ requireSignature: true, useExtras: true })
    expect(saveBody({ ...start, name: 'R', carrier: 'SENDCLOUD' }, start, null).actions).toEqual({ preferCarrierCode: 'SENDCLOUD' })
  })
})
