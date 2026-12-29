import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { orderStructureSchema } from './api'
import { CHANGES, designScreen, ORDER_BY_HAND, ORDER_MANY_PRINTED, ORDER_ONE, ORDER_ONE_PRINTED, ORDER_STARTED, RULES, STRUCTURES } from './fixtures'
import {
  aboveIds,
  CATEGORIES,
  fromTagOf,
  fromWordsOf,
  headOf,
  lineGroupsOf,
  moveRuleIds,
  newRuleDraftOf,
  newStructureDraftOf,
  previewOf,
  PREVIEW_ROWS,
  routeBodyOf,
  routeChipOf,
  routeDraftOf,
  routeStepsOf,
  orderDraftOf,
  orderHeldOf,
  orderPartOf,
  placeOf,
  ruleBodyOf,
  ruleDraftOf,
  ruleHeldOf,
  ruleMarkOf,
  ruleNoOf,
  rulePartsOf,
  rulesOf,
  sameRuleOf,
  structureBodyOf,
  structureDraftOf,
  structureHeldOf,
  summaryOf,
  teamsNoteOf,
  tryOf,
  togglePerson,
  toggleTeam,
} from './model'
import { CustomerStructurePartView, OrderStructurePartView } from './view/Parts'
import { changeTimeOf, changeWordsOf, OrderStructuresView, RuleChips } from './view/OrderStructuresView'
import { WithBold } from './view/Windows'
import { RecordPicture } from '../../../lib/record-picture/view/RecordPicture'
import { designScreen as windowsScreen } from './windows/fixtures'

/**
 * owb-ss8 (S3 web B; design plan § 5zj C) — Production › Order structures (8.3) and the order's and the customer's parts (8.4). Written,
 * not run (Owner rule: checks at the end). Made-up data (fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const { open, closed } = rulesOf(RULES)

describe('8.3 the rules — one list read from the top', () => {
  it('open rules in their order, closed ones kept apart; a rule\'s number is its place', () => {
    expect(open.map((rule) => rule.id)).toEqual(['r-gloves', 'r-alpha', 'r-alpha-suits', 'r-any-gloves'])
    expect(closed.map((rule) => rule.id)).toEqual(['r-closed'])
    expect(ruleNoOf(open, 'r-alpha')).toBe(2)
    expect(ruleNoOf(open, 'r-closed')).toBe(0)
  })

  it('the chips of a rule: its customer (or any), its category (or any)', () => {
    expect(textOf(render(createElement(RuleChips, { rule: open[0]! })))).toBe('Brand Alpha Gloves')
    expect(textOf(render(createElement(RuleChips, { rule: open[1]! })))).toBe('Brand Alpha Any category')
    expect(textOf(render(createElement(RuleChips, { rule: open[3]! }), 'it'))).toBe('Qualsiasi cliente Guanti')
    expect(CATEGORIES).toContain('SUIT') // S4 ProductType: one marked place
  })

  it('marks: never used (with the rule above that takes it), a closed structure, the open orders it fits now', () => {
    expect(ruleMarkOf(open, open[2]!)).toEqual({ kind: 'dead', above: 2 })
    expect(ruleMarkOf(open, open[1]!)).toEqual({ kind: 'fits', count: 2 })
    expect(ruleMarkOf(open, { ...open[1]!, structure: { ...open[1]!.structure, closed: true } })).toEqual({ kind: 'closedStructure' })
    expect(headOf(STRUCTURES, RULES, 1)).toEqual({ structures: 2, rules: 4, neverUsed: 1, byRule: 3, byHand: null, normalNow: null })
    expect(headOf(STRUCTURES, RULES, 1, { byHand: 1, normalNow: 0 })).toMatchObject({ byHand: 1, normalNow: 0 })
  })

  it('arrows: up and down swap with the neighbour; none past an end; "Move it up" goes right above the rule that takes it', () => {
    expect(moveRuleIds(open, 'r-alpha', -1)).toEqual(['r-alpha', 'r-gloves', 'r-alpha-suits', 'r-any-gloves'])
    expect(moveRuleIds(open, 'r-alpha', 1)).toEqual(['r-gloves', 'r-alpha-suits', 'r-alpha', 'r-any-gloves'])
    expect(moveRuleIds(open, 'r-gloves', -1)).toBeNull()
    expect(moveRuleIds(open, 'r-any-gloves', 1)).toBeNull()
    expect(aboveIds(open, 'r-alpha-suits', 'r-alpha')).toEqual(['r-gloves', 'r-alpha-suits', 'r-alpha', 'r-any-gloves'])
    expect(aboveIds(open, 'r-alpha-suits', 'r-gone')).toBeNull()
  })

  it('a new rule is placed above the first rule that would take all its orders, else last', () => {
    expect(placeOf(open, { partyId: 'party-alpha', category: 'SUIT' })).toBe(2) // Brand Alpha · any takes it
    expect(placeOf(open, { partyId: null, category: 'JACKET' })).toBe(5) // nobody takes every customer's jackets
    expect(placeOf(open, { partyId: 'party-beta', category: 'GLOVES' })).toBe(4) // any customer · gloves takes it
  })

  it('two rules for exactly the same orders are refused, with the number of the other rule', () => {
    expect(sameRuleOf(open, { id: null, partyId: 'party-alpha', category: null })?.id).toBe('r-alpha')
    expect(sameRuleOf(open, { id: 'r-alpha', partyId: 'party-alpha', category: null })).toBeNull()
    expect(ruleHeldOf({ ...newRuleDraftOf({ partyId: 'party-alpha' }), structureId: 's-race' }, open, STRUCTURES)).toEqual({ key: 'rule.held.same', params: { n: 2 } })
  })

  it('the rule window: a structure is needed (an open one), a note at most 120; the body', () => {
    const draft = newRuleDraftOf({ partyId: 'party-beta', category: 'JACKET' })
    expect(ruleHeldOf(draft, open, STRUCTURES)).toEqual({ key: 'rule.held.structure' })
    expect(ruleHeldOf({ ...draft, structureId: 's-old' }, open, STRUCTURES)).toEqual({ key: 'rule.held.closed' })
    expect(ruleHeldOf({ ...draft, structureId: 's-race', note: 'x'.repeat(121) }, open, STRUCTURES)).toEqual({ key: 'held.long', params: { count: 120 } })
    expect(ruleHeldOf({ ...draft, structureId: 's-race' }, open, STRUCTURES)).toBeNull()
    expect(ruleBodyOf({ ...draft, structureId: 's-race', note: ' agreed in March ' })).toEqual({ partyId: 'party-beta', category: 'JACKET', structureId: 's-race', note: 'agreed in March' })
    expect(ruleDraftOf(open[1]!)).toEqual({ id: 'r-alpha', version: 1, partyId: 'party-alpha', category: null, structureId: 's-race', note: '' })
  })
})

describe('lm4a the rows as the prototype reads them (rules.js ruleParts, the Try trace, planSum)', () => {
  it('Try: the first used rule that fits wins; EVERY rule says why it wins or not', () => {
    const alphaGloves = tryOf(open, { partyId: 'party-alpha', category: 'GLOVES' })
    expect(alphaGloves.winner?.id).toBe('r-gloves')
    expect(alphaGloves.rows.map((row) => [row.rule.id, row.reason])).toEqual([
      ['r-gloves', 'wins'],
      ['r-alpha', 'above'],
      ['r-alpha-suits', 'category'],
      ['r-any-gloves', 'above'],
    ])
    const betaJacket = tryOf(open, { partyId: 'party-beta', category: 'JACKET' })
    expect(betaJacket.winner).toBeNull()
    expect(betaJacket.rows.map((row) => row.reason)).toEqual(['customer', 'customer', 'customer', 'category'])
    const off = tryOf([{ ...open[0]!, active: false }, ...open.slice(1)], { partyId: 'party-alpha', category: 'GLOVES' })
    expect(off.winner?.id).toBe('r-alpha')
    expect(off.rows[0]!.reason).toBe('off')
    const closedStructure = tryOf([{ ...open[0]!, structure: { ...open[0]!.structure, closed: true } }, ...open.slice(1)], { partyId: 'party-alpha', category: 'GLOVES' })
    expect(closedStructure.rows[0]!.reason).toBe('closed')
  })

  it('the parts a rule above takes first: per customer × category the rules read; a never-used rule and the first rule have none', () => {
    const customers = ['party-alpha', 'party-beta']
    expect(rulePartsOf(open, open[1]!, customers)).toEqual([{ ruleId: 'r-gloves', partyId: 'party-alpha', category: 'GLOVES' }])
    expect(rulePartsOf(open, open[3]!, customers)).toEqual([{ ruleId: 'r-gloves', partyId: 'party-alpha', category: 'GLOVES' }])
    expect(rulePartsOf(open, open[0]!, customers)).toEqual([])
    expect(rulePartsOf(open, open[2]!, customers)).toEqual([]) // never used: the yellow box says it
  })

  it('a structure\'s summary: its teams and its people (the route is the product\'s in v1)', () => {
    expect(summaryOf(STRUCTURES[0])).toEqual({ teams: ['Team Noor'], people: ['Sam Sales', 'Dina Designer'] })
    expect(summaryOf(null)).toEqual({ teams: [], people: [] })
  })
})

describe('8.3 the structures', () => {
  it('the window: teams (the first in charge when several), office people, a name once among the open ones, a note at most 140', () => {
    let draft = toggleTeam(toggleTeam(newStructureDraftOf(), 'team-kian'), 'team-noor')
    expect(draft.teamIds).toEqual(['team-kian', 'team-noor'])
    expect(teamsNoteOf(draft)).toEqual({ key: 'structure.teams.many' })
    expect(teamsNoteOf(toggleTeam(draft, 'team-noor'))).toEqual({ key: 'structure.teams.one' })
    expect(teamsNoteOf(newStructureDraftOf())).toEqual({ key: 'structure.teams.none' })
    draft = togglePerson(draft, 'user-sam')
    expect(structureHeldOf(draft, STRUCTURES)).toEqual({ key: 'structure.held.name' })
    expect(structureHeldOf({ ...draft, name: 'gloves · SHORT way' }, STRUCTURES)).toEqual({ key: 'structure.held.taken' })
    expect(structureHeldOf({ ...draft, name: 'Old way' }, STRUCTURES)).toBeNull() // a closed one keeps its name, a new one may take it
    expect(structureBodyOf({ ...draft, name: ' Club jackets ' })).toEqual({ name: 'Club jackets', teamIds: ['team-kian', 'team-noor'], peopleUserIds: ['user-sam'], route: { kind: 'PRODUCT' } })
    expect(structureDraftOf(STRUCTURES[1]!, true)).toMatchObject({ id: null, version: 0, name: 'Gloves · short way', teamIds: ['team-kian', 'team-lia'] })
  })
})

describe('owr-s3-5 "1 · The route" of a structure (R6 B6; prototype planModal)', () => {
  it('as read: as the product says (also from an older server), a ready-made route, its own steps', () => {
    expect(routeDraftOf(undefined)).toEqual({ kind: 'PRODUCT' })
    expect(routeDraftOf({ kind: 'PRODUCT', template: null, steps: [] })).toEqual({ kind: 'PRODUCT' })
    const steps = [{ departmentId: 'd-cut', minutes: '12.5' }, { departmentId: 'd-pack', minutes: null }]
    expect(routeDraftOf({ kind: 'TEMPLATE', template: { id: 'rt-1', name: 'Gloves · short way', closed: false }, steps })).toEqual({ kind: 'TEMPLATE', templateId: 'rt-1', name: 'Gloves · short way', steps })
    expect(routeDraftOf({ kind: 'OWN', template: null, steps })).toEqual({ kind: 'OWN', steps })
    expect(newStructureDraftOf().route).toEqual({ kind: 'PRODUCT' })
  })

  it('as written: the kind, the ready-made route by id, its own steps with the minutes typed only', () => {
    const steps = [{ departmentId: 'd-cut', minutes: '12.5' }, { departmentId: 'd-pack', minutes: null }]
    expect(routeBodyOf({ kind: 'PRODUCT' })).toEqual({ kind: 'PRODUCT' })
    expect(routeBodyOf({ kind: 'TEMPLATE', templateId: 'rt-1', name: 'x', steps })).toEqual({ kind: 'TEMPLATE', templateId: 'rt-1' })
    expect(routeBodyOf({ kind: 'OWN', steps })).toEqual({ kind: 'OWN', steps: [{ departmentId: 'd-cut', minutes: '12.5' }, { departmentId: 'd-pack' }] })
    expect(routeChipOf({ kind: 'TEMPLATE', templateId: 'rt-1', name: 'x', steps })).toBe('TEMPLATE:rt-1')
    expect(routeChipOf({ kind: 'OWN', steps })).toBe('OWN')
    expect(routeStepsOf({ kind: 'PRODUCT' })).toEqual([])
  })
})

describe('owr-s3-5 G5: what a new rule does now (walk 122; prototype ruleModal)', () => {
  const change = (n: number) => ({ orderId: `so-${n}`, orderNumber: `SO-2026-00${40 + n}`, lineId: `l-${n}`, label: `Line ${n}`, from: { structureId: null, name: null }, to: { structureId: 'st-1', name: 'Club jackets' } })
  it('the open orders it fits (four numbers, then …), the lines that change (five, then "and n more"); none read: null', () => {
    const preview = { fits: { count: 6, lines: 9, orders: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `so-${n}`, number: `SO-2026-00${40 + n}` })) }, changes: [1, 2, 3, 4, 5, 6, 7].map(change) }
    const said = previewOf(preview)!
    expect(said).toMatchObject({ fits: 6, lines: 9, orders: ['SO-2026-0041', 'SO-2026-0042', 'SO-2026-0043', 'SO-2026-0044'], moreOrders: true, moreChanges: 2 })
    expect(said.changes).toHaveLength(PREVIEW_ROWS)
    expect(previewOf({ fits: { count: 0, lines: 0, orders: [] }, changes: [] })).toMatchObject({ fits: 0, moreOrders: false, changes: [], moreChanges: 0 })
    expect(previewOf(null)).toBeNull()
  })
})

describe('8.4 the order\'s part and the customer\'s part — per right and after the print', () => {
  it('one structure for every line: one sentence with its source; Another structure… before the print with the right, else How the rules read it', () => {
    const part = orderPartOf(ORDER_ONE)
    expect(part).toMatchObject({ one: true, count: 1, button: 'CHANGE', back: false })
    expect(fromWordsOf(ORDER_ONE.lines[0]!, 2, 'Brand Alpha · any category')).toEqual({ key: 'fromIn.ruleWhen', params: { n: 2, when: 'Brand Alpha · any category' } })
    expect(fromWordsOf(ORDER_ONE.lines[0]!, 2)).toEqual({ key: 'fromIn.ruleN', params: { n: 2 } })
    expect(fromWordsOf(ORDER_ONE.lines[0]!, 0)).toEqual({ key: 'fromIn.rule' })
    expect(orderPartOf({ ...ORDER_ONE, may: { change: false } }).button).toBe('READ')
    expect(orderPartOf({ ...ORDER_ONE, lines: [] }).button).toBeNull()
  })

  it('after the first print: kept, each line its own structure, the rules read only', () => {
    const part = orderPartOf(ORDER_MANY_PRINTED)
    expect(part).toMatchObject({ one: false, count: 2, started: true, button: 'READ', back: false })
  })

  it('by hand: "Back to the rules" is offered; the source says why; the normal way said in words; the tag of each source', () => {
    const part = orderPartOf(ORDER_BY_HAND)
    expect(part).toMatchObject({ one: true, back: true, button: 'CHANGE' })
    expect(fromWordsOf(ORDER_BY_HAND.lines[0]!, 0)).toEqual({ key: 'fromIn.orderWhy', params: { why: 'A show piece' } })
    expect(fromWordsOf({ from: 'NORMAL', why: '' }, 0)).toEqual({ key: 'fromIn.normal' })
    expect([fromTagOf({ from: 'RULE' }), fromTagOf({ from: 'ORDER' }), fromTagOf({ from: 'NORMAL' })]).toEqual(['from.rule', 'from.order', 'from.normal'])
  })

  it('the order window: a structure or the normal way, and why (needed); it starts from the by-hand choice', () => {
    expect(orderDraftOf(ORDER_ONE)).toEqual({ structureId: undefined, why: '' })
    expect(orderDraftOf(ORDER_BY_HAND)).toEqual({ structureId: null, why: 'A show piece' })
    expect(orderHeldOf({ structureId: undefined, why: 'x' }, STRUCTURES)).toEqual({ key: 'order.held.pick' })
    expect(orderHeldOf({ structureId: 's-old', why: 'x' }, STRUCTURES)).toEqual({ key: 'rule.held.closed' })
    expect(orderHeldOf({ structureId: 's-race', why: ' ' }, STRUCTURES)).toEqual({ key: 'order.held.why' })
    expect(orderHeldOf({ structureId: null, why: 'A show piece' }, STRUCTURES)).toBeNull()
  })

  it('the parts as drawn, in both languages, no key left', () => {
    const orderPart = (part: ReturnType<typeof orderPartOf>, locale: 'en' | 'it' = 'en') => textOf(render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part, rules: open, structures: STRUCTURES, pageHref: '/w/demo/production/order-structures' } }), locale))
    const customerPart = (rules: readonly (typeof open)[number][], locale: 'en' | 'it' = 'en') => textOf(render(createElement(CustomerStructurePartView, { model: { state: 'ready', problem: null, rules, all: open, structures: STRUCTURES, write: true, pageHref: '/w/demo/production/order-structures' } }), locale))
    for (const locale of ['en', 'it'] as const) {
      expect(orderPart(orderPartOf(ORDER_ONE), locale), locale).not.toMatch(/\b(order|from|fromIn|rules|rule|structures|common|error)\.[A-Za-z]/)
      expect(orderPart(orderPartOf(ORDER_MANY_PRINTED), locale), locale).not.toMatch(/\b(order|from|fromIn|rules|rule|structures|common|error)\.[A-Za-z]/)
      expect(customerPart([open[0]!, open[1]!], locale), locale).not.toMatch(/\b(customer|rules|rule|category|sum|common|error)\.[A-Za-z]/)
    }
    const one = orderPart(orderPartOf(ORDER_ONE))
    expect(one).toContain('Brand Alpha · race team — by rule 2 (Brand Alpha · any category).')
    expect(one).toContain('Route: as the product says')
    expect(one).toContain('Team Noor')
    expect(one).toContain('Sam Sales, Dina Designer')
    expect(one).toContain('Another structure for this order…')
    expect(one).toContain('Order structures')
    const printed = orderPart(orderPartOf(ORDER_MANY_PRINTED))
    expect(printed).not.toContain('Another structure for this order…')
    expect(printed).toContain('How the rules read it')
    expect(printed).toContain('2 structures on this order: each line follows its own. Kept since the work started.')
    expect(printed).toContain('Line 2 · Gloves')
    expect(printed).toContain('Gloves · short way — by rule 1 (Brand Alpha · Gloves)')
    expect(printed).toContain('By a rule')
    expect(printed).not.toContain('Route: as the product says') // an order in work: not today's structure
    const byHand = orderPart(orderPartOf(ORDER_BY_HAND))
    expect(byHand).toContain('The normal way — chosen by hand for this order: A show piece.')
    expect(byHand).toContain('Back to the rules')
    const customer = customerPart([open[0]!, open[1]!])
    expect(customer).toContain('2 rules for this customer, and 1 rule for every customer.')
    expect(customer).toContain('→ Gloves · short way · route as the product says · Team Kian + Team Lia')
    expect(customer).toContain('Any customer')
    expect(customer).toContain('New rule for this customer…')
    expect(customerPart([])).toContain('No rule names this customer. Its orders go the normal way, or follow the rule for every customer.')
    expect(customerPart([open[0]!, open[3]!])).toContain('1 rule for this customer, and 1 rule for every customer.') // the customer's read holds the rules for every customer too
  })
})

describe('8.3 what a reader sees', () => {
  const html = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(OrderStructuresView, { model: designScreen.cases.find((item) => item.id === id)!.model }), locale)

  it('the owner: the answer line, the rule rows (chips → structure + summary), "Never used" with Move it up, the last line, Try, the structures', () => {
    const text = textOf(html('owner'))
    expect(text).toContain('2 structures and 4 rules.')
    expect(text).toContain('3 open orders follow a rule, 1 by hand; 1 goes the normal way.')
    expect(text).toContain('1 rule never used')
    expect(text).toContain('The first rule that fits wins.')
    expect(text).toContain('Any customer')
    expect(text).toContain('Any category')
    expect(text).toContain('route as the product says · Team Noor · Sam Sales, Dina Designer')
    expect(text).toContain('Never used')
    expect(text).toContain('Rule 2 above takes all its orders (Brand Alpha · any category). So this rule never fits.')
    expect(text).toContain('Move it above rule 2')
    expect(text).toContain('Rule 1 takes the gloves of Brand Alpha first.')
    expect(text).toContain('Every customer’s gloves.')
    expect(text).toContain('Everything else')
    expect(text).toContain('The normal way')
    expect(text).toContain('always the last line')
    expect(text).toContain('Rule 1 wins → Gloves · short way')
    expect(text).toContain('fits: it wins')
    expect(text).toContain('a rule above fits first')
    expect(text).toContain('another category')
    expect(text).toContain('One order by hand:')
    expect(text).toContain('Terms & requirements › “How its orders are handled”.')
    expect(text).toContain('Route: as the product says')
    expect(text).toContain('1 rule · 2 open orders')
    expect(text).toContain('Closed, and kept')
    expect(text).toContain('Any customer · Vest → Brand Alpha · race team') // a closed rule, kept
    expect(text).not.toContain('When an order line is from') // the sentence is the rule window's, not the row's
  })

  it('sales writes rules but not structures; the production manager the other way round', () => {
    expect(textOf(html('sales'))).toContain('New rule…')
    expect(textOf(html('sales'))).not.toContain('New structure…')
    expect(textOf(html('manager'))).toContain('New structure…')
    expect(textOf(html('manager'))).not.toContain('New rule…')
  })

  it('every case in Italian, no key left', () => {
    for (const item of designScreen.cases) expect(textOf(html(item.id, 'it')), item.id).not.toMatch(/\b(head|rules|rule|try|how|structures|structure|category|categoryMany|parts|sum|common|error|notice|changes)\.[A-Za-z]/)
  })
})

describe('lm4c "Changes" as the prototype draws it (rulesPage: "26/11 08:00 · Otto · Rule … moved to place 1")', () => {
  const html = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(OrderStructuresView, { model: designScreen.cases.find((item) => item.id === id)!.model }), locale)
  const t = (key: string, params?: Readonly<Record<string, string | number>>) => {
    const words = CATALOGUE.en['order-structures'] ?? {}
    return Object.entries(params ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), words[key] ?? key)
  }

  it('the newest six, newest first: the time in the site\'s zone · who · what; nothing changed yet → no section', () => {
    const text = textOf(html('owner'))
    expect(text).toContain('Changes')
    expect(text).toContain('26/11 08:00 · Sam Sales · SO-2026-0107: chosen by hand → The normal way')
    expect(text).toContain('26/11 07:40 · Otto Owner · Rule “Brand Alpha · Gloves” moved to place 1')
    expect(text).toContain('Sam Sales · Rule 4 (Any customer · Gloves) switched off')
    expect(text).toContain('Rule 2 changed: Brand Alpha · Race suit → Gloves · short way ⇒ Brand Alpha · any category → Brand Alpha · race team')
    expect(text).toContain('Rule added at place 3: Brand Alpha · Race suit → Gloves · short way')
    expect(text).toContain('Otto Owner · Structure added: Gloves · short way')
    expect(text.indexOf('chosen by hand')).toBeLessThan(text.indexOf('Structure added'))
    expect(textOf(html('no-changes'))).not.toContain('Structure added')
    expect(textOf(html('owner', 'it'))).toContain('Regola «Brand Alpha · Guanti» spostata al posto 1')
    expect(changeTimeOf('2026-07-01T06:05:00.000Z', 'it')).toBe('01/07 08:05') // summer time in the site's zone
  })

  it('every kind in words; a rule with no number now says none; who: the system, or someone without a name', () => {
    const base = CHANGES.changes[1]!
    expect(changeWordsOf(t, { ...base, kind: 'RULE_CLOSED', place: null })).toBe('Rule closed: Brand Alpha · Gloves')
    expect(changeWordsOf(t, { ...base, kind: 'RULE_CLOSED', place: 3 })).toBe('Rule 3 closed: Brand Alpha · Gloves')
    expect(changeWordsOf(t, { ...base, kind: 'RULE_REOPENED', place: 2 })).toBe('Rule opened again at place 2: Brand Alpha · Gloves')
    expect(changeWordsOf(t, { ...base, kind: 'RULE_ON', place: null })).toBe('Rule “Brand Alpha · Gloves” switched on')
    expect(changeWordsOf(t, { ...base, kind: 'RULE_CHANGED', place: 1 })).toBe('Rule 1 changed: Brand Alpha · Gloves → Gloves · short way')
    expect(changeWordsOf(t, { ...base, kind: 'STRUCTURE_CLOSED' })).toBe('Structure closed: Gloves · short way')
    expect(changeWordsOf(t, { ...base, kind: 'STRUCTURE_REOPENED' })).toBe('Structure opened again: Gloves · short way')
    expect(changeWordsOf(t, { ...base, kind: 'STRUCTURE_CHANGED' })).toBe('Structure changed: Gloves · short way')
    expect(changeWordsOf(t, { ...base, kind: 'ORDER_BACK', order: { id: 'o', number: 'SO-1' } })).toBe('SO-1: back to the rules')
    expect(changeWordsOf(t, { ...base, kind: 'ORDER_BY_HAND', order: { id: 'o', number: 'SO-1' } })).toBe('SO-1: chosen by hand → Gloves · short way')
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['order-structures'] ?? {}
      for (const key of ['ruleChanged', 'ruleEdited', 'ruleOn', 'ruleOff', 'ruleClosed']) {
        expect(words[`changes.${key}`], `${locale} ${key}`).toContain('{n}')
        expect(words[`changes.${key}NoN`], `${locale} ${key}NoN`).not.toContain('{n}')
      }
    }
    const view = source('./view/OrderStructuresView.tsx')
    expect(view).toContain("t('changes.system')")
    expect(view).toContain("t('changes.someone')")
    expect(source('./api.ts')).toContain("'/production/order-structures/changes'")
    expect(source('./api.ts')).not.toContain('structure-rules/try') // nothing unused: Try is read in the web
  })
})

describe('lm4c an order in work shows what it KEPT (rows R18, R19; prototype planKeptHTML) and the people chips carry the role word (R12)', () => {
  const orderPart = (read: typeof ORDER_ONE, locale: 'en' | 'it' = 'en') => textOf(render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part: orderPartOf(read), rules: open, structures: STRUCTURES, pageHref: '/w/demo/production/order-structures' } }), locale))

  it('one structure kept: its sentence, the route as the product says, the teams (one gone since) and people it kept — not today\'s structure', () => {
    const text = orderPart(ORDER_ONE_PRINTED)
    expect(text).toContain('Brand Alpha · race team — by rule 2 (Brand Alpha · any category). Kept since the work started.')
    for (const part of ['Route: as the product says', 'Team Noor', 'Team Ugo', 'Sam Sales']) expect(text, part).toContain(part)
    expect(text).not.toContain('Dina Designer') // today's structure names Dina; the order kept only Sam
    expect(text).toContain('How the rules read it')
    expect(text).not.toContain('Another structure for this order…')
    expect(orderPart(ORDER_ONE_PRINTED, 'it')).not.toMatch(/\b(order|from|fromIn|rules|rule|structures|common|error)\.[A-Za-z]/)
    // A kept rule that is no open rule now still says the when it kept.
    expect(fromWordsOf({ from: 'RULE', why: '' }, 0, 'Brand Alpha · Suit')).toEqual({ key: 'fromIn.ruleWhenOnly', params: { when: 'Brand Alpha · Suit' } })
    // owr-a-f8a (pin moved; F18 W16, the lead's yes 12-05): the "no team yet" note IS drawn — #2121's re-plan (replan.ts planSync) moves only
    // a confirmed order whose last team came from a rule, so one confirmed before the rule keeps none (P rules.js:181) — and only from the
    // model's teamNote (owr-a-f8a.vitest); P's "Give it to that team" is still not a door here (the Team part's Give to a team… gives it).
    expect(source('./view/Parts.tsx')).toContain("{model.state === 'ready' && model.teamNote ? (")
    expect(source('./view/Parts.tsx')).not.toMatch(/planTeamApply|putOrderTeams|teamNote\.give/)
  })

  it('the structure window\'s people chips carry the role word (the office roles\' names), never a personal field', () => {
    const text = source('./view/Windows.tsx')
    expect(text.match(/person\.role \? <small className="fw-ostr-pick-s">\{roleNames\(person\.role, locale\)\}<\/small> : null/g)).toHaveLength(2)
    expect(STRUCTURES[0]!.people.map((person) => person.role)).toEqual(['Sales', 'Designer'])
  })
})

describe('lm4b the windows as the prototype draws them (ruleModal, planModal)', () => {
  it('one part of a sentence in bold, wherever the language puts it', () => {
    expect(render(createElement(WithBold, { text: (marker: string) => `It goes to ${marker}, the last place.`, bold: 'place 5' }))).toContain('It goes to <b>place 5</b>, the last place.')
    expect(render(createElement(WithBold, { text: (marker: string) => `Va al ${marker}.`, bold: 'posto 5' }), 'it')).toContain('Va al <b>posto 5</b>.')
  })

  it('the rule window: the sentence in one box, the chosen structure with "Open the structure", what it does now with its place, two rules for the same orders in words', () => {
    const text = source('./view/Windows.tsx')
    for (const part of ['fw-ostr-sentence', "t('rule.openStructure')", "t('rule.placeN'", "t('rule.sameTitle'", "t('rule.fitsWhat'", "t('rule.keptNote')"]) expect(text, part).toContain(part)
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['order-structures'] ?? {}
      expect(words['rule.place'], locale).toContain('{place}')
      expect(words['rule.place'], locale).toContain('{when}')
      expect(words['rule.placeLast'], locale).toContain('{place}')
      expect(words['rule.fitsWhat'], locale).toContain('{what}')
      expect(words['structure.follows_other'], locale).toContain('{what}')
      expect(words['structure.readOnly']!.startsWith(words['structure.readOnlyLead']!), locale).toBe(true)
      expect(words['how.structure']!.startsWith(words['how.lead.structure']!), locale).toBe(true)
      expect(words['rules.answer']!.startsWith(words['rules.answerLead']!), locale).toBe(true)
    }
  })

  it('the structure window: "1 · The route" (owr-s3-5: As the product says · the ready-made routes · Its own route · Build the route…), team and people chips with their picture, Where it is used', () => {
    const text = source('./view/Windows.tsx')
    for (const part of ["t('structure.asProduct')", "t('structure.ownRoute')", "t('structure.build')", 'actions.onBuild', 'actions.onRoute', /* owr-s3-10: the design's flags */ '<RouteFlags big', "t('structure.whereUsed')", "t('structure.usedBy'", "t('structure.follows'", 'fw-ostr-pick']) expect(text, part).toContain(part)
    expect(windowsScreen.cases.map((item) => item.id)).toEqual(['rule-new', 'rule-new-above', 'rule-edit', 'rule-new-does-now', 'rule-new-no-change', 'rule-same', 'structure-manager', 'structure-new', 'structure-template', 'structure-own-route', 'structure-sales', 'order-change', 'order-by-hand', 'order-read'])
    // the route builder opens for the structure in its own mode, with the design's words (S4's catalogue)
    const page = source('./OrderStructuresPage.tsx')
    for (const part of ["mode: 'structure'", 'RouteBuilderWindow', "t('structure.builderSub'", 'stepsOut(state)']) expect(page, part).toContain(part)
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale]['products-route']?.['builder.title.structure'], locale).toBeTruthy()
      expect(CATALOGUE[locale]['products-route']?.['builder.save.structure'], locale).toBeTruthy()
      expect(CATALOGUE[locale]['order-structures']?.['rule.fitsLines'], locale).toContain('{what}')
    }
  })

  it('G5: the rule window reads what the rule does now (walk 122) and says the lines that change, or none', () => {
    const text = source('./view/Windows.tsx')
    for (const part of ['function DoesNow', "t('rule.fitsLines'", "t('rule.noChange')", "t('rule.moreChanges'", "t('rules.normalWay')", 'fw-ostr-diff']) expect(text, part).toContain(part)
    const hook = source('./use-rule-window.ts')
    for (const part of ['previewRule(api', 'sameRuleOf(open, draft)', 'preview: previewNow']) expect(hook, part).toContain(part)
  })
})

describe('lm4b the order window reads the rules per category, with the order\'s head (server owb-ss-lm4b)', () => {
  it('the lines grouped by category in the order they show; none when the server sends no categories', () => {
    expect(lineGroupsOf(ORDER_MANY_PRINTED)?.map((group) => [group.category, group.lines.length])).toEqual([['SUIT', 1], ['GLOVES', 1]])
    expect(lineGroupsOf(ORDER_ONE)?.map((group) => [group.category, group.lines.length])).toEqual([['SUIT', 2]])
    const older = { orderId: ORDER_ONE.orderId, printed: ORDER_ONE.printed, byHand: ORDER_ONE.byHand, lines: ORDER_ONE.lines, may: ORDER_ONE.may }
    expect(lineGroupsOf(older)).toBeNull()
    const noCategory = ORDER_ONE.lines.map((line) => ({ salesOrderLineId: line.salesOrderLineId, label: line.label, structure: line.structure, rule: line.rule, from: line.from, why: line.why, kept: line.kept }))
    expect(lineGroupsOf({ ...ORDER_ONE, lines: noCategory })).toBeNull()
  })

  it('the window: the order\'s head, one rule reading per category (Everything else when no rule fits), "Make a rule for …"', () => {
    const text = source('./view/Windows.tsx')
    for (const part of ['fw-ostr-ohead', 'lineGroupsOf(read)', "t('order.fitsTo'", "t('order.toNormal')", "t('order.makeRule'", "useT('orders')"]) expect(text, part).toContain(part)
    expect(source('./parts/OrderStructurePart.tsx')).toContain("namespaces={[ORDER_STRUCTURES_NS, 'orders']}")
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['orders']?.['status.CONFIRMED'], locale).toBeTruthy()
  })
})

describe('walls and seams', () => {
  it('the base\'s slots keep their export names, props and owner lines; no session → nothing; 403/404 → no part', () => {
    for (const [file, name] of [
      ['./parts/OrderStructurePart.tsx', 'OrderStructurePart'],
      ['./parts/CustomerStructurePart.tsx', 'CustomerStructurePart'],
    ] as const) {
      const text = source(file)
      expect(text, file).toContain('SLOT — owner: S3 (owb-ss8)')
      expect(text, file).toContain(`export function ${name}(`)
      expect(text, file).toContain(`export interface ${name}Props {`)
      expect(text, file).toContain('if (!office) return null')
      expect(text, file).toContain("hidden: problem === 'error.forbidden' || problem === 'error.notFound'")
    }
    expect(source('./parts/CustomerStructurePart.tsx')).toContain('readonly partyId: string')
  })

  it('the page replaces the base\'s stub; the fixed last line is the web\'s, never sent', () => {
    expect(source('../../../app/(office)/w/[company]/production/order-structures/page.tsx')).toContain('<OrderStructuresPage />')
    expect(source('./api.ts')).not.toMatch(/everythingElse|normalWay/)
  })

  it('the words: order-structures has the same keys in en and it', () => {
    const en = Object.keys(CATALOGUE.en['order-structures'] ?? {}).sort()
    expect(en.length).toBeGreaterThan(120)
    expect(Object.keys(CATALOGUE.it['order-structures'] ?? {}).sort()).toEqual(en)
  })
})

describe('lm4d what :3300 showed (rows R12, R18, R20)', () => {
  const orderPart = (read: typeof ORDER_ONE, locale: 'en' | 'it' = 'en') => textOf(render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part: orderPartOf(read), rules: open, structures: STRUCTURES, pageHref: '/w/demo/production/order-structures' } }), locale))

  it('an order in work that kept nothing started before the rules (prototype from "before"), kept since; an older answer reads its first print', () => {
    expect(orderPartOf(ORDER_STARTED)).toMatchObject({ one: true, started: true, button: 'READ', back: false })
    expect(orderPartOf(ORDER_STARTED).lines[0]!.from).toBe('BEFORE')
    expect(fromTagOf({ from: 'BEFORE' })).toBe('from.before')
    const text = orderPart(ORDER_STARTED)
    expect(text).toContain('The normal way — this order started before the rules. Kept since the work started.')
    expect(text).toContain('How the rules read it')
    expect(text).not.toContain('no rule fits')
    expect(orderPart(ORDER_STARTED, 'it')).not.toMatch(/\b(order|from|fromIn|rules|rule|structures|common|error)\.[A-Za-z]/)
    const older = { orderId: ORDER_ONE.orderId, printed: true, byHand: null, lines: ORDER_ONE.lines, may: ORDER_ONE.may }
    expect(orderPartOf(older).started).toBe(true)
    expect(orderPartOf({ ...ORDER_ONE, started: undefined }).started).toBe(false)
    expect(source('./view/Windows.tsx')).toContain("t(first.kept ? 'order.keptSince' : 'order.startedBefore')")
  })

  it('every hook comes before a component\'s first return (React #310 broke the page as "How the rules read it" opened)', () => {
    for (const file of ['./view/Windows.tsx', './view/Parts.tsx', './view/OrderStructuresView.tsx', './parts/OrderStructurePart.tsx', './parts/CustomerStructurePart.tsx']) {
      for (const body of source(file).split(/\n(?=export function |function )/)) {
        const stop = body.search(/\n {2}if \([^\n]*\) return null/)
        if (stop < 0) continue
        expect(body.slice(stop).match(/\buse[A-Z]\w*\(/), `${file}: ${body.slice(0, 60)}`).toBeNull()
      }
    }
  })

  it('the structure window says "could not be read" only after a failed read — never while the teams and people are being read', () => {
    const page = source('./OrderStructuresPage.tsx')
    expect(page).toMatch(/\| null \| undefined>\(undefined\)/)
    expect(page.match(/\.catch\(\(\) => set(Teams|People)\(null\)\)/g)).toHaveLength(2)
    const windows = source('./view/Windows.tsx')
    expect(windows).toContain("model.teams === null ? <span className=\"fw-ostr-sub\">{t('structure.teamsUnread')}</span> : null")
    expect(windows).toContain("model.people === null ? <span className=\"fw-ostr-sub\">{t('structure.peopleUnread')}</span> : null")
  })
})

describe('lm4e the order window\'s head and category boxes carry their pictures (row R20; prototype oplanModal)', () => {
  it('the head: the order\'s picture (the base\'s batch read, 56 px) + "number · subject"; each category box its garment picture (the line\'s small preview, else the placeholder)', () => {
    const text = source('./view/Windows.tsx')
    expect(text).toContain('<RecordPicture source="order" recordId={read.orderId} number={read.order.number} size="lineLarge" read={model.readPictures ?? null} />')
    expect(text).toContain('read.order.subject ? `${read.order.number} · ${read.order.subject}` : read.order.number')
    expect(text).toContain('held={first.picture ?? null} read={null}')
    expect(source('./parts/OrderStructurePart.tsx')).toContain('const readPictures = useMemo(() => pictureReader(api), [api])')
    expect(ORDER_ONE.order?.subject).toBe('Race suits 2027')
    // An older answer without the subject or the pictures still reads.
    expect(lineGroupsOf({ ...ORDER_ONE, order: { number: 'SO-1', status: 'CONFIRMED', party: { id: 'p', name: 'Brand Alpha' } } })?.length).toBe(1)
  })
})

describe('lm4f a line picture opens through this app (row R20 on :3300)', () => {
  it('the local store\'s /local-files?token= path becomes the browser address (/api…); an absolute address stays as it is; none stays none', () => {
    const answer = (picture: unknown) => orderStructureSchema.parse({ ...ORDER_ONE, lines: [{ ...ORDER_ONE.lines[0]!, picture }] }).lines[0]!.picture
    expect(answer({ url: '/local-files?token=made-up', expiresAt: '2026-11-28T22:00:00.000Z' })).toEqual({ url: '/api/local-files?token=made-up', expiresAt: '2026-11-28T22:00:00.000Z' })
    expect(answer({ url: 'https://files.example.com/small.jpg', expiresAt: '2026-11-28T22:00:00.000Z' })?.url).toBe('https://files.example.com/small.jpg')
    expect(answer(null)).toBeNull()
    expect(answer(undefined)).toBeUndefined()
  })
})

describe('owb-ss-lm4g a held picture is drawn (RecordPicture leaves its "reading" face when held + picture are given)', () => {
  it('this place gives the picture row beside the held address; held + picture draws the image, held alone stays "reading"', () => {
    expect(readFileSync(new URL('./view/Windows.tsx', import.meta.url), 'utf8')).toMatch(/picture=\{[^}]*\? \{ styleId: '', styleCode: '', styleName: [a-zA-Z.]+, fileId: null, small: true \} : null\} held=\{/)
    const held = { url: '/api/local-files?token=made-up', expiresAt: '2099-01-01T00:00:00.000Z' }
    const drawn = render(createElement(RecordPicture, { source: 'order', recordId: 'order-1:line-1', number: 'Line 1 · Jacket', size: 'cell', picture: { styleId: '', styleCode: '', styleName: 'Line 1 · Jacket', fileId: null, small: true }, held, read: null }))
    expect(drawn).toContain('src="/api/local-files?token=made-up"')
    expect(drawn).not.toContain('aria-busy')
    const reading = render(createElement(RecordPicture, { source: 'order', recordId: 'order-1:line-2', number: 'Line 2 · Jacket', size: 'cell', held, read: null }))
    expect(reading).not.toContain('<img')
  })
})

describe('owb-ss-lm4h the page is the kit\'s `pt` room (lead 88 + S2 after #2241)', () => {
  it('the root carries fw-ostr-page, a `pt` inline-size container, so the phone rule puts "New structure…" under the title, and the room its own rules ask', () => {
    expect(source('./view/OrderStructuresView.tsx')).toContain('<div className="fw-ostr fw-ostr-page">')
    expect(source('./order-structures.css')).toMatch(/\.fw-ostr-page \{ container: pt fwroom \/ inline-size; \}/)
    expect(source('../../../lib/record-sections/record-sections.css')).toContain('@container pt (max-width: 619px)')
  })
})

// ---- owr-s3-10 (S3 look round W2: W2-6a, W2-7; owr-b-13 13.2) ----
describe('owr-s3-10: the structure and rule windows as the design — its notes, its pills, its 40-high fields', () => {
  const windows = source('./view/Windows.tsx')
  const css = source('./order-structures.css')

  it('rules.js:157 / :142 / :143 — the read-only, "Choose a structure." and "Rule n is for exactly these orders." notes are lib/note', () => {
    expect(windows).toContain("import { Note } from '../../../../lib/note/Note'")
    expect(windows).toContain('<Note tone="info" icon={<Lock aria-hidden />}>')
    expect(windows).toContain("<Note tone=\"warn\" icon={<AlertTriangle aria-hidden />} lead={t('rule.chooseStructure')}>")
    expect(windows).toContain("<Note tone=\"warn\" icon={<AlertTriangle aria-hidden />} lead={t('rule.sameTitle', { n: same })}>")
    expect(windows).not.toContain("<Banner tone=\"warning\" title={t('rule.chooseStructure')}>")
  })

  it('v2.css:854 / :1327 — the choices are 34-high pills (corner 17), chosen = the primary\'s soft ground and line; the fields 40 high', () => {
    expect(css).toMatch(/\.fw-ostr-part \.fw-ostr-pick\.nds-btn,[\s\S]*?min-height: 34px;[\s\S]*?border-radius: 17px;/)
    expect(css).toMatch(/\.fw-ostr-part \.fw-ostr-pick\.nds-btn\[aria-pressed='true'\],[\s\S]*?background: var\(--nds-primary-soft\);\s*border-color: var\(--nds-primary\);/)
    expect(css).toMatch(/\.nds-field\.fw-ostr-inp \{\s*height: 40px;/)
    expect(windows.match(/fieldClassName="fw-ostr-inp"/g)).toHaveLength(4)
  })
})

describe('owr-s3-10 (W2-6b; prod.js:345 rbOpen plan): Build the route… on "As the product says" starts from the first ready-made route', () => {
  it('the builder opens on the first open ready-made route\'s steps, never an empty route', () => {
    expect(source('./OrderStructuresPage.tsx')).toContain("const steps = draft.route.kind === 'PRODUCT' ? (templates?.[0]?.steps ?? []) : draft.route.steps")
  })
})

describe('owr-s3-10 (R-120; rules.js:93 planStepsHTML, :160 plsteps big): a structure\'s route as the design\'s department flags', () => {
  it('the cards: icon + step number flags (the name as the title); the window: the big flags with the name and a chevron between', () => {
    const view = source('./view/OrderStructuresView.tsx')
    expect(view).toContain('export function RouteFlags(')
    expect(view).toContain("<RouteFlags steps={row.route?.kind === 'PRODUCT' ? [] : (row.route?.steps ?? [])}")
    expect(view).not.toContain('function RouteSteps(')
    expect(view).toContain("className={`fw-rt-flag ${dept ? departmentToneClass(dept.tone) : 'fw-dept-tone-slate'}`} title={big ? undefined : name}")
    expect(source('./order-structures.css')).toMatch(/\.fw-ostr-plsteps \{\s*display: inline-flex;\s*flex-wrap: wrap;\s*align-items: center;\s*gap: var\(--nds-space-4\);/)
    expect(source('./order-structures.css')).toMatch(/\.fw-ostr-sentence-r > \.nds-select\.sm select \{\s*height: 40px;\s*font-size: var\(--nds-font-size-md\);/)
  })
})

describe('owr-s3-10c (W2-6a re-shoot): with "All sites" the structure window reads the teams of every site', () => {
  it('the board names one site: one read per site of the scope, the teams put together once each; all failing = could not be read', () => {
    const page = source('./OrderStructuresPage.tsx')
    expect(page).toContain('const sites = scope.siteId ? [scope.siteId] : scope.sites.map((site) => site.id)')
    expect(page).toContain('Promise.all(sites.map((siteId) => getTeamsBoard(api, siteId).then((board) => board.teams, () => null)))')
    expect(page).toContain('if (lists.length > 0 && lists.every((list) => list === null)) return setTeams(null)')
    expect(page).not.toContain('getTeamsBoard(api, scope.siteId)')
  })
})

// ---- owr-s3-13 (owr-b-18 18.1, #2392; prototype rules.js:141 / :157 / :190 modalShell `wide`, css/v2.css:408 `.modal.wide`) ----
describe('owr-s3-13: the rule, structure and order windows are the design\'s 860 wide', () => {
  it('the three windows name `width={860}` (the frame\'s design width), not the DS 920 `size="xl"`', () => {
    const windows = source('./view/Windows.tsx')
    expect(windows.match(/<WindowShell\n/g)).toHaveLength(3)
    expect(windows.match(/\n {6}width=\{860\} \/\/ owr-s3-13/g)).toHaveLength(3)
    expect(windows).not.toContain('size="xl"')
    expect(windows).not.toMatch(/width=\{(?!860\})/)
  })
})

// ---- owr-s3-15 (look re-shoot 3: D3 on W2-6, W2-7, R-125; D5 on R-125, R-125r) ----
describe('owr-s3-15 (D3; ui.js:282 M_ICON `sliders`, index.html:64 `i-sliders`): the design\'s sliders stand upright', () => {
  it('the three windows\' head tile, "Build the route…", the page\'s answer line and the order\'s and the customer\'s parts wear the upright icon', () => {
    const windows = source('./view/Windows.tsx')
    const parts = source('./view/Parts.tsx')
    const view = source('./view/OrderStructuresView.tsx')
    expect(windows.match(/\n {6}icon=\{SlidersVertical\}\n/g)).toHaveLength(3)
    expect(windows).toContain("<SlidersVertical size={14} aria-hidden />\n            {t('structure.build')}")
    expect(parts).toContain("<SlidersVertical size={14} aria-hidden />\n            {t('order.another')}")
    expect(parts.match(/icon=\{<SlidersVertical size=\{16\} \/>\}/g)).toHaveLength(2)
    expect(view).toContain('icon={<SlidersVertical size={18} />}')
    for (const text of [windows, parts, view]) expect(text).not.toContain('SlidersHorizontal')
  })
})

describe('owr-s3-15 (D5; rules.js:187-195 oplanModal, v2.css:856-858 `.choice`, :1321-1322 `.rtres` `.rtrow`): the order window at the design\'s sizes', () => {
  const windows = source('./view/Windows.tsx')
  const css = source('./order-structures.css')

  // owr-s3-17: the second heading's pin MOVED — it was a `legend` inside the group of choices (0 px over the first card, 2 px to the
  // right); it is a part of the body of its own now, as the design's `.b` (the block "owr-s3-17 (R4-1)" below pins its spaces).
  it('the two headings are 13 px semibold (`fw-ostr-olabel`), not the 12 px medium label', () => {
    expect(windows).toContain("<span className=\"fw-ostr-olabel\">{t(started ? 'order.startedWith' : 'order.howRead')}</span>")
    expect(windows).toContain("<span id={handId} className=\"fw-ostr-olabel is-hand\">\n            {t('order.byHand')}\n          </span>")
    expect(css).toMatch(/\.fw-ostr-olabel \{\s*font-size: var\(--nds-font-size-base\);\s*font-weight: var\(--nds-font-weight-semibold\);\s*color: var\(--nds-text\);/)
    expect(css).toMatch(/\.fw-ostr-group-h \{[^}]*font-size: var\(--nds-font-size-base\);/)
  })

  it('a rule\'s line reads at 12.5 px (its end words, a `small`, at 10.4 px), its number at 11.5 px; the answer\'s second line at 12 px', () => {
    expect(css).toMatch(/\.fw-ostr-trace li \{[^}]*font-size: var\(--nds-font-size-sm-plus\);/)
    expect(css).toMatch(/\.fw-ostr-trace \.fw-ostr-no \{[^}]*font-size: var\(--nds-font-size-xs-plus\);/)
    expect(css).toMatch(/\.fw-ostr-res small \{\s*color: var\(--nds-text-2\);\s*font-size: var\(--nds-font-size-sm\);/)
    expect(windows).toContain("<small>{reason === 'wins' ? t('order.fitsTo', { name: rule.structure.name }) : t(`try.why.${reason}`)}</small>")
  })

  it('a choice is the design\'s card: 64 high, a 1.5 px line, corner 12; its tile 36 with a 17 px icon; the name 700; its line 12.5 px', () => {
    expect(css).toMatch(/\.nds-radiocard\.fw-ostr-ochoice \{[^}]*min-height: 64px;\s*border-width: 1\.5px;\s*border-radius: var\(--nds-radius-2xl\);/)
    expect(css).toMatch(/\.fw-ostr-choice-i \{[^}]*width: 36px;\s*height: 36px;[^}]*border-radius: var\(--nds-radius-xl\);/)
    expect(css).toMatch(/\.fw-ostr-choice \{\s*display: flex;\s*align-items: center;\s*gap: var\(--nds-space-12\);/)
    expect(css).toMatch(/\.fw-ostr-choice-t > b \{\s*font-weight: var\(--nds-font-weight-bold\);/)
    expect(css).toMatch(/\.fw-ostr-choice-t > small \{\s*font-size: var\(--nds-font-size-sm-plus\);\s*font-weight: var\(--nds-font-weight-normal\);/)
    expect(windows).toContain('{id ? <Layers size={17} aria-hidden /> : <Route size={17} aria-hidden />}')
  })

  it('the chosen card: the primary\'s line and soft ground, its tile solid, a check at its right (v2.css:858, rules.js:189)', () => {
    expect(css).toMatch(/\.nds-radiocard\.fw-ostr-ochoice\.on \{\s*background: var\(--nds-primary-soft\);/)
    expect(css).toMatch(/\.nds-radiocard\.fw-ostr-ochoice\.on \.fw-ostr-choice-i \{\s*background: var\(--nds-primary\);\s*color: var\(--nds-text-inverse\);/)
    expect(css).toMatch(/\.nds-radiocard\.fw-ostr-ochoice > \.rc-body \{\s*flex: 1 1 auto;/)
    expect(windows).toContain('{draft.structureId === id ? <Check size={16} aria-hidden /> : null}')
    // the radio stays for the keyboard and a reader (owr-s3-10): still one RadioCard per choice
    expect(windows).toContain('selected={draft.structureId === id}')
  })

  it('"Make a rule for …" is the design\'s small button, 30 high (base.css:136 `.btn.sm`)', () => {
    expect(windows).toMatch(/<Button size="sm" onClick=\{\(\) => actions\.onMakeRule\(/)
    expect(windows).not.toMatch(/<Button size="xs" onClick=\{\(\) => actions\.onMakeRule\(/)
    expect(css).toMatch(/\.fw-ostr-lock > \.nds-btn\.sm \{\s*height: 30px;/)
  })
})

describe('owr-s3-15: the section ⓘ is named in words ("About …"), never the raw key', () => {
  it('lib/record-sections InfoTip speaks the `orders` words: the page loads them (en + it)', () => {
    expect(source('../../../lib/record-sections/Kit.tsx')).toContain("triggerLabel={t('productionTab.info', { section })}")
    expect(source('./OrderStructuresPage.tsx')).toMatch(/<WithMessages namespaces=\{\[ORDER_STRUCTURES_NS, [^\]]*'orders'\]\}>/)
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['orders']?.['productionTab.info'], locale).toContain('{section}')
  })
})

// ---- owr-s3-16 (look re-shoot 3, D4 on W2-6; prototype js/rules.js:155 `ends`, :167-168; BASE's window foot place `before`, #2416 owr-b-23) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-16 (D4; rules.js:168): an open structure\'s foot reads Close this structure · Copy ‖ New rule with it… · Cancel · Save the structure', () => {
  const windows = source('./view/Windows.tsx')
  const css = source('./order-structures.css')
  const structure = windows.slice(windows.indexOf('export function StructureWindow('), windows.indexOf('// ── one rule ──'))

  it('Close this structure · Copy stand at the foot\'s left (`more`); New rule with it… on the right BEFORE the way out (`before`)', () => {
    expect(structure).toContain("      more={closeCopy('fw-ostr-foot-pc')}\n      before={newRule('fw-ostr-foot-pc')}\n    >")
    // the left group holds the two only: the rule door left it
    const closeCopy = structure.slice(structure.indexOf('const closeCopy = '), structure.indexOf('const newRule = '))
    expect(closeCopy).toContain("{t('structure.close')}")
    expect(closeCopy).toContain("{t('structure.copy')}")
    expect(closeCopy).not.toContain('structure.newRule')
    expect(closeCopy).toContain('row && model.manage ? (')
    const newRule = structure.slice(structure.indexOf('const newRule = '), structure.indexOf('const teamsById'))
    expect(newRule).toContain('row && model.write ? (')
    expect(newRule).toContain('<Button size="sm" className={place} onClick={actions.onNewRule}>')
    // who may not change it sees no left group; who may not write rules no rule door (rules.js:168 `old && may`, `ruleMay() && old`)
    expect(newRule).toContain(') : undefined')
    expect(closeCopy).toContain(') : undefined')
    // the frame draws the place (BASE's part, used as it is)
    expect(source('../../../lib/window-shell/view/WindowShell.tsx')).toContain('return <Fragment key="before">{before}</Fragment>')
    // the fixtures still show both readers: the production manager and sales
    expect(windowsScreen.cases.filter((item) => item.id === 'structure-manager' || item.id === 'structure-sales')).toHaveLength(2)
  })

  it('on a phone the foot holds Save and Cancel only: the three stand at the END of the body in one row that wraps (rules.js:155, :167; q-office.css:128)', () => {
    expect(structure).toContain('{row && (model.manage || model.write) ? (\n        <div className="fw-ostr-mend">\n          {closeCopy()}\n          {newRule()}\n        </div>\n      ) : null}\n    </WindowShell>')
    // ONE place shows at a time: the foot's on a PC, the body's on a phone
    expect(css).toMatch(/\.fw-ostr-mend \{\s*display: none;\s*\}\s*@media \(max-width: 719px\) \{\s*\.nds-btn\.fw-ostr-foot-pc,\s*\.fw-wsh-more:has\(> \.fw-ostr-foot-pc\) \{\s*display: none;\s*\}\s*\.fw-ostr-mend \{\s*display: flex;\s*flex-wrap: wrap;\s*gap: var\(--nds-space-8\);\s*margin-top: var\(--nds-space-14\);\s*padding-top: var\(--nds-space-12\);\s*border-top: 1px solid var\(--nds-border-subtle\);/)
    expect(css).toMatch(/\.fw-ostr-mend > \.nds-btn\.sm \{\s*height: 44px;/)
    // the phone breakpoint is the frame's own (the foot stacks there)
    expect(source('../../../lib/window-shell/window-shell.css')).toContain('@media (max-width: 719px) {\n  .nds-modal.fw-wsh > .nds-modal-f { flex-direction: column-reverse; align-items: stretch; }')
    // a new structure has neither place
    expect(structure).toContain('row && model.manage ? (')
    expect(structure).not.toContain('more={row && (model.manage || model.write) ? more : undefined}')
  })

  it('tokens only in the sheet', () => {
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
})

describe('owr-s3-16: the customer\'s part "How its orders are handled" names its ⓘ in words wherever it is mounted', () => {
  it('the part loads the `orders` words the kit\'s ⓘ speaks itself (as the order\'s part), not only through its host\'s tab', () => {
    expect(source('./parts/CustomerStructurePart.tsx')).toContain("<WithMessages namespaces={[ORDER_STRUCTURES_NS, 'orders']}>")
    expect(source('./parts/OrderStructurePart.tsx')).toContain("<WithMessages namespaces={[ORDER_STRUCTURES_NS, 'orders']}>")
    expect(source('./view/Parts.tsx')).toContain("info={t('customer.info')}")
    for (const locale of ['en', 'it'] as const) expect(CATALOGUE[locale]['orders']?.['productionTab.info'], locale).toContain('{section}')
  })
})

// ---- owr-s3-17 (look re-shoot 4, R4-1; prototype js/rules.js:191, :193-195, css/v2.css:851, :856, :1321-1322, :1331) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-17 (R4-1): Another structure for this order — the spaces between its parts are the design\'s', () => {
  const windows = source('./view/Windows.tsx')
  const order = windows.slice(windows.indexOf('export function OrderStructureWindow('))
  const css = source('./order-structures.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('"Or choose by hand…" is a part of the body of its own, before the group it names (as a heading inside the group it stood right on the first card, 2 px to the right)', () => {
    expect(order).not.toContain('<legend')
    expect(order).toContain('<fieldset className="fw-ostr-fieldset" aria-labelledby={handId}>')
    expect(order.indexOf('className="fw-ostr-olabel is-hand"')).toBeGreaterThan(-1)
    expect(order.indexOf('className="fw-ostr-olabel is-hand"')).toBeLessThan(order.indexOf('<fieldset className="fw-ostr-fieldset"'))
    // the id is asked before the window's first return (a hook after it broke the page once: owb-ss-lm4d)
    expect(order.indexOf('const handId = useId()')).toBeGreaterThan(-1)
    expect(order.indexOf('const handId = useId()')).toBeLessThan(order.indexOf('if (!read || !draft) return null'))
    expect(windows).toContain("import { useId, type ReactElement, type ReactNode } from 'react'")
  })

  it('rules.js:191, :193 — 12 px over the first heading, 14 over the second, 6 under both: with the body\'s 14 that is 26 / 20 and 36 / 20', () => {
    expect(css).toMatch(/\.fw-ostr-olabel \{[^}]*margin: var\(--nds-space-12\) 0 var\(--nds-space-6\);\s*\}/)
    expect(css).toMatch(/\.fw-ostr-olabel\.is-hand \{\s*margin-top: var\(--nds-space-14\);\s*\}/)
    // a heading that opens the body keeps no space of its own over it
    expect(css).toMatch(/\.fw-ostr-olabel:first-child \{\s*margin-top: 0;\s*\}/)
    // the body's own 14 is the window frame's (the design's `.mbody` gap)
    expect(source('../../../lib/window-shell/window-shell.css')).toMatch(/\.fw-wsh-body \{[^}]*gap: var\(--nds-space-14\);/)
  })

  it('v2.css:1331, :1322, :1321 — a category\'s box keeps 8 px under it; its rules stand 8 px under its head, a kept answer 10', () => {
    expect(css).toMatch(/\.fw-ostr-group \{\s*display: flex;\s*flex-direction: column;\s*margin-bottom: var\(--nds-space-8\);\s*padding: var\(--nds-space-10\) var\(--nds-space-12\);/)
    // the box has no gap of its own, and no rule takes the two parts' own space away
    expect(css).not.toMatch(/\.fw-ostr-group \.fw-ostr-(trace|res)/)
    expect(css).toMatch(/\.fw-ostr-trace \{\s*gap: var\(--nds-space-4\);\s*margin-top: var\(--nds-space-8\);\s*\}/)
    expect(css).toMatch(/\.fw-ostr-res \{[^}]*margin-top: var\(--nds-space-10\);/)
  })

  it('v2.css:856 — the choice cards stand 8 px apart', () => {
    expect(css).toMatch(/\.fw-ostr-fieldset \{\s*display: flex;\s*flex-direction: column;\s*gap: var\(--nds-space-8\);/)
  })

  it('rules.js:194-195 — "Why is this order different?" 10 px lower, the line under it 6, a reader\'s last line 10', () => {
    expect(order).toContain("<Field label={t('order.why')} className=\"fw-ostr-why\">")
    expect(css).toMatch(/\.nds-field-w\.fw-ostr-why \{\s*margin-top: var\(--nds-space-10\);\s*\}/)
    expect(order).toContain('<span className="fw-ostr-lock fw-ostr-sub fw-ostr-always">')
    expect(css).toMatch(/\.fw-ostr-always \{\s*margin-top: var\(--nds-space-6\);\s*\}/)
    expect(order).toContain('<span className="fw-ostr-lock fw-ostr-sub fw-ostr-who">')
    expect(css).toMatch(/\.fw-ostr-who \{\s*margin-top: var\(--nds-space-10\);\s*\}/)
  })

  it('tokens only in the sheet', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
})

// ---- owr-s3-17 (owr-s3-16's "Left, named" a; prototype js/rules.js:148-149, css/q-office.css:128 `.qo-mend`) ----
describe('owr-s3-17 (rules.js:148-149): on a phone "Close this rule" stands at the END of the body — the same way as the open structure', () => {
  const windows = source('./view/Windows.tsx')
  const rule = windows.slice(windows.indexOf('export function RuleWindow('), windows.indexOf('function DoesNow('))
  const css = source('./order-structures.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('ONE door, two places: the foot\'s left on a PC (`more`, marked `fw-ostr-foot-pc`), the end of the body on a phone (`fw-ostr-mend`)', () => {
    expect(rule).toContain("      more={closeRule('fw-ostr-foot-pc')}\n    >")
    expect(rule).toContain('      {model.rule ? <div className="fw-ostr-mend">{closeRule()}</div> : null}\n    </WindowShell>')
    const door = rule.slice(rule.indexOf('const closeRule = '), rule.indexOf('  return (\n    <WindowShell'))
    expect(door).toContain('model.rule ? (')
    expect(door).toContain('<Button size="sm" className={place} onClick={actions.onCloseRule}>')
    expect(door).toContain("<Lock size={14} aria-hidden />\n        {t('rule.close')}")
    // a new rule has neither place
    expect(door).toContain(') : undefined')
    // one press path: the same act in both places
    expect(rule.match(/actions\.onCloseRule/g)).toHaveLength(1)
  })

  it('no second way: the two classes and the sheet rules of the structure window (owr-s3-16), none written for the rule', () => {
    expect(windows.match(/className="fw-ostr-mend"/g)).toHaveLength(2)
    expect(css.match(/\.fw-ostr-mend \{/g)).toHaveLength(2) // hidden on a PC, drawn on a phone
    expect(css.match(/\.fw-ostr-foot-pc/g)).toHaveLength(2) // the button, and the foot's left group that holds it
    expect(css).toMatch(/@media \(max-width: 719px\) \{\s*\.nds-btn\.fw-ostr-foot-pc,\s*\.fw-wsh-more:has\(> \.fw-ostr-foot-pc\) \{\s*display: none;\s*\}/)
    expect(css).toMatch(/\.fw-ostr-mend > \.nds-btn\.sm \{\s*height: 44px;/)
    // the design's foot on a phone: Save over Cancel, nothing else (the frame stacks the foot there)
    expect(source('../../../lib/window-shell/window-shell.css')).toContain('@media (max-width: 719px) {\n  .nds-modal.fw-wsh > .nds-modal-f { flex-direction: column-reverse; align-items: stretch; }')
  })
})

// ---- owr-s3-20 (look re-shoot 7, R7-4 = row R-120; prototype js/rules.js:112-125, css/v2.css:854, :1312-1329) ----
// Written, not run by the builder (the lead runs the checks).
describe('owr-s3-20 R7-4 (rules.js:120, v2.css:854 `.mfield`): the two choices of "Try an order" are the design\'s fields', () => {
  const view = source('./view/OrderStructuresView.tsx')
  const css = source('./order-structures.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const tryPart = view.slice(view.indexOf('function TrySection('), view.indexOf('function HowSection('))

  it('a label is 12.5 px semibold in the second text colour, 6 px over its choice; the type is on the words only', () => {
    expect(css).toMatch(/\.fw-ostr-field \{\s*display: flex;\s*flex-direction: column;\s*gap: var\(--nds-space-6\);\s*min-width: 0;\s*font-size: var\(--nds-font-size-sm\);\s*font-weight: var\(--nds-font-weight-medium\);\s*\}/)
    expect(css).toMatch(/\.fw-ostr-field > span:first-child \{\s*font-size: var\(--nds-font-size-sm-plus\);\s*font-weight: var\(--nds-font-weight-semibold\);\s*color: var\(--nds-text-2\);\s*\}/)
    // the words are the label's first child, the choice comes right after them
    expect(tryPart).toContain("<label className=\"fw-ostr-field\">\n          <span>{t('try.customer')}</span>\n          <Select size=\"sm\" value={partyId ?? ''}")
    expect(tryPart).toContain("<label className=\"fw-ostr-field\">\n          <span>{t('try.category')}</span>\n          <Select size=\"sm\" value={category}")
    expect(tryPart.match(/<label className="fw-ostr-field">/g)).toHaveLength(2)
  })

  it('a choice is 40 high (not the DS small select\'s 28) at every width — the design has ONE height here', () => {
    expect(css).toMatch(/\.fw-ostr-field > \.nds-select\.sm > select \{\s*height: 40px;\s*\}/)
    expect(css.match(/\.fw-ostr-field > \.nds-select/g)).toHaveLength(1)
    // only this page's two choices wear the class: the windows' fields have their own rules
    expect(source('./view/Windows.tsx')).not.toContain('fw-ostr-field"')
    expect(source('./view/Parts.tsx')).not.toContain('fw-ostr-field"')
  })

  it('as drawn: the label\'s words, then the DS small select — the two shapes the sheet\'s rules name', () => {
    const drawn = render(createElement(OrderStructuresView, { model: designScreen.cases.find((item) => item.id === 'owner')!.model }))
    expect(drawn).toMatch(/<label class="fw-ostr-field"><span>Customer<\/span><span class="nds-select sm"><select /)
    expect(drawn).toMatch(/<label class="fw-ostr-field"><span>Category<\/span><span class="nds-select sm"><select /)
  })
})

describe('owr-s3-20 R7-4 (rules.js:124, v2.css:1329 `.rh-r`, :1314 `.rn`): "How it works" — line 3\'s words and the rows\' type', () => {
  const css = source('./order-structures.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('line 3 names the way as the design does: "Production › Order structure ›" (en + it); its bold lead stays', () => {
    expect(CATALOGUE.en['order-structures']?.['how.order']).toBe('One order by hand: on the order, Production › Order structure › “Another structure for this order…”, with a reason.')
    expect(CATALOGUE.it['order-structures']?.['how.order']).toBe("Un ordine a mano: sull'ordine, Produzione › Struttura d'ordine › «Un'altra struttura per questo ordine…», con un motivo.")
    for (const locale of ['en', 'it'] as const) {
      const words = CATALOGUE[locale]['order-structures']!
      expect(words['how.order']!.startsWith(words['how.lead.order']!), locale).toBe(true)
    }
    const drawn = render(createElement(OrderStructuresView, { model: designScreen.cases.find((item) => item.id === 'owner')!.model }))
    expect(drawn).toContain('<b>One order by hand:</b> on the order, Production › Order structure › “Another structure for this order…”, with a reason.')
    expect(textOf(drawn)).not.toContain('its Production tab')
    expect(textOf(render(createElement(OrderStructuresView, { model: designScreen.cases.find((item) => item.id === 'owner')!.model }), 'it'))).not.toContain('la scheda Produzione')
  })

  it('a numbered row reads at 13.5 px, a plain row at 12.5 px in the second text colour; the lines are 1.4 high', () => {
    expect(css).toMatch(/\.fw-ostr-how-r \{\s*display: flex;\s*align-items: flex-start;\s*gap: var\(--nds-space-10\);\s*font-size: var\(--nds-font-size-base-plus\);\s*line-height: 1\.4;\s*\}/)
    expect(css).toMatch(/\.fw-ostr-how-r\.is-plain \{\s*padding-inline-start: var\(--nds-space-4\);\s*color: var\(--nds-text-2\);\s*font-size: var\(--nds-font-size-sm-plus\);\s*\}/)
  })

  it('the number of a row (and of a rule) is 12.5 px / 800; a rule\'s line in "Try an order" keeps its 11.5 px', () => {
    expect(css).toMatch(/\.fw-ostr-no \{[^}]*font-size: var\(--nds-font-size-sm-plus\);\s*font-weight: var\(--nds-font-weight-extrabold\);\s*flex: none;\s*\}/)
    // owr-s3-22 (look re-shoot 8, R8-1): in a rule's row the round mark fills the row's 34 px first place (v2.css:1313-1314)
    expect(css).toMatch(/\.fw-ostr-rule \{[^}]*grid-template-columns: 34px /)
    expect(css).toMatch(/\.fw-ostr-rule > \.fw-ostr-no \{\s*justify-self: stretch;\s*\}/)
    expect(css).toMatch(/\.fw-ostr-trace \.fw-ostr-no \{[^}]*font-size: var\(--nds-font-size-xs-plus\);/)
  })
})

describe('owr-s3-20 R7-4 (v2.css:1324-1325 `.plcard` `.pl-h` `.pl-f`): a structure\'s card — its name bold, a 12 px corner, its last line 12 px', () => {
  const view = source('./view/OrderStructuresView.tsx')
  const css = source('./order-structures.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('the name is a `b` at 15 px / 700 (it was 600)', () => {
    expect(view).toContain('<span className="fw-ostr-card-h">\n                  <b>{row.name}</b>\n                  <ChevronRight size={16} aria-hidden />')
    expect(css).toMatch(/\.fw-ostr-card-h \{[^}]*font-size: var\(--nds-font-size-md\);\s*\}/)
    expect(css).toMatch(/\.fw-ostr-card-h b \{\s*flex: 1 1 auto;\s*min-width: 0;\s*font-weight: var\(--nds-font-weight-bold\);\s*\}/)
  })

  it('the card: 12 px of room and a 12 px corner; its last line 12 px in the second text colour', () => {
    expect(css).toMatch(/\.fw-ostr-card \{[^}]*padding: var\(--nds-space-12\);\s*border: 1px solid var\(--nds-border-subtle\);\s*border-radius: var\(--nds-radius-2xl\);/)
    expect(css).toMatch(/\.fw-ostr-card-f \{[^}]*color: var\(--nds-text-2\);\s*font-size: var\(--nds-font-size-sm\);\s*\}/)
  })
})

describe('owr-s3-20 R-120 (v2.css:1312 `.rurow`, :1315 `.rchip`, :1318 `.ruse`, :1320 `.runote`): a rule\'s row at the design\'s sizes', () => {
  const view = source('./view/OrderStructuresView.tsx')
  const css = source('./order-structures.css').replace(/\/\*[\s\S]*?\*\//g, '')

  it('the row\'s 12 px corner; the structure it uses 14 px bold over a 12 px line; its note 12.5 px (the yellow one with an 8 px corner)', () => {
    expect(css).toMatch(/\.fw-ostr-rule \{[^}]*border-radius: var\(--nds-radius-2xl\);/)
    expect(css).toMatch(/\.fw-ostr-use b \{\s*font-size: var\(--nds-font-size-md-minus\);\s*font-weight: var\(--nds-font-weight-bold\);\s*\}/)
    expect(css).toMatch(/\.fw-ostr-use small \{[^}]*font-size: var\(--nds-font-size-sm\);/)
    expect(css).toMatch(/\.fw-ostr-note \{[^}]*font-size: var\(--nds-font-size-sm-plus\);\s*\}/)
    expect(css).toMatch(/\.fw-ostr-note\.is-warn \{[^}]*border-radius: var\(--nds-radius-lg\);/)
  })

  it('a rule\'s chips read at 12.5 px — the chips of its "when" only, so the structure window\'s chips keep their size', () => {
    expect(css).toMatch(/\.fw-ostr-when > \.fw-ostr-chip \{\s*font-size: var\(--nds-font-size-sm-plus\);\s*\}/)
    expect(view).toContain("<span className=\"fw-ostr-when\">\n      <Tag tone={rule.party ? 'info' : 'neutral'} className={rule.party ? 'fw-ostr-chip' : 'fw-ostr-chip is-any'}>")
    expect(view).toContain('<span className="fw-ostr-when">\n            <Tag tone="neutral" className="fw-ostr-chip is-any">')
    expect(source('./view/Windows.tsx')).not.toContain('fw-ostr-when')
  })

  it('tokens only in the sheet', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })
})

// ---- owr-s3-23 (look S2 round 7, S2R7-1; prototype rules.js:177-182 structSec, rec.js:12 `sec2 … quiet`, v2.css:882) ----

describe('owr-s3-23 S2R7-1: the order\'s structure answer reads in the FIRST text colour — this section is never the kit\'s quiet one', () => {
  const part = (read: typeof ORDER_ONE, locale: 'en' | 'it' = 'en') => render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part: orderPartOf(read), rules: open, structures: STRUCTURES, pageHref: '/w/demo/production/order-structures' } }), locale)

  it('the normal way with nothing kept (in work before the rules · chosen by hand): the answer is not quiet, and nothing is drawn under it', () => {
    for (const read of [ORDER_STARTED, ORDER_BY_HAND]) {
      const html = part(read)
      expect(html, read.orderId).toContain('<p class="fw-pt-answer is-lead">')
      expect(html, read.orderId).not.toContain('is-quiet')
      // the body the part hands the kit draws nothing: no facts row, no lines, no box
      expect(html, read.orderId).not.toContain('fw-ostr-facts')
      expect(html, read.orderId).not.toContain('fw-ostr-lines')
      expect(html, read.orderId).toMatch(/<p class="fw-pt-answer is-lead">.*?<\/p><\/div>/)
    }
    expect(textOf(part(ORDER_STARTED))).toContain('The normal way — this order started before the rules. Kept since the work started.')
    expect(part(ORDER_STARTED, 'it')).not.toContain('is-quiet')
  })

  it('every other state keeps its body and its first colour: a structure\'s facts, what an order kept, a row a line', () => {
    for (const read of [ORDER_ONE, ORDER_ONE_PRINTED, ORDER_MANY_PRINTED]) {
      const html = part(read)
      expect(html, read.orderId).toContain('<p class="fw-pt-answer is-lead">')
      expect(html, read.orderId).not.toContain('is-quiet')
    }
    expect(part(ORDER_ONE)).toContain('fw-ostr-facts')
    expect(part(ORDER_ONE_PRINTED)).toContain('fw-ostr-facts')
    expect(part(ORDER_MANY_PRINTED)).toContain('fw-ostr-lines')
  })

  it('the part hands the kit a body that draws nothing where it has no facts (the kit dims the answer of a section with NO body: the two cases above draw it)', () => {
    const view = source('./view/Parts.tsx')
    expect(view).toMatch(/\) : oneRow \? \(\s*<StructureFacts row=\{oneRow\} departments=\{model\.departments\} \/>\s*\) : \(\s*(?:\/\/[^\n]*\s*)+<><\/>\s*\)\s*\) : \(\s*<ul className="fw-ostr-lines">/)
  })
})

describe('owr-s3-26 (look R-123, the first rule rows on the look copy; P rules.js:108 `.pchip`, v2.css:696-697)', () => {
  it('a rule\'s On / Off is the design\'s 30-high pill, pressed = the primary\'s soft ground and line', () => {
    const view = readFileSync(new URL('./view/OrderStructuresView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('className="fw-ostr-onoff" aria-pressed={rule.active}')
    const css = readFileSync(new URL('./order-structures.css', import.meta.url), 'utf8')
    expect(css).toContain('.nds-btn.fw-ostr-onoff {\n  height: 30px;')
    expect(css).toContain(".nds-btn.fw-ostr-onoff[aria-pressed='true'] {\n  border-color: var(--nds-primary);")
  })
})

// ---- owr-s3-fin1 (finish audit row 7, HIGH; prototype rules.js:181 + :93 planStepsHTML, :85 planKeptHTML) ----------------------------
describe('owr-s3-fin1: the order\'s Order structure part draws the structure\'s OWN route, never always "as the product says"', () => {
  const DEPTS = [
    { no: 2, tone: 'orange' as const, icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'd-cut' },
    { no: 4, tone: 'cyan' as const, icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'd-stitch' },
    { no: 6, tone: 'yellow' as const, icon: 'package', name: 'Packing', shortName: 'Packing', id: 'd-pack' },
  ]
  const route = (kind: 'PRODUCT' | 'TEMPLATE' | 'OWN', ids: readonly string[]) => ({ kind, template: kind === 'TEMPLATE' ? { id: 'rt-1', name: 'Gloves · short way', closed: false } : null, steps: ids.map((departmentId) => ({ departmentId, minutes: null })) })
  const withRoute = (value: ReturnType<typeof route> | undefined) => STRUCTURES.map((row) => (row.id === 's-race' ? { ...row, route: value } : row))
  const draw = (order: typeof ORDER_ONE, structures: typeof STRUCTURES, departments: typeof DEPTS | null = DEPTS, locale: 'en' | 'it' = 'en') =>
    render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part: orderPartOf(order), rules: rulesOf(RULES).open, structures, departments: departments ?? undefined, pageHref: '/w/demo/production/order-structures' } }), locale)
  const flags = (html: string) => [...html.matchAll(/<span class="fw-rt-flag ([^"]*)"[^>]*>([\s\S]*?)<\/span><\/span>/g)].map((m) => ({ tone: m[1], text: textOf(m[2]!) }))

  it('its own route: numbered flags in their departments\' tones (the name for a reader and as the hint), no "as the product says"', () => {
    const html = draw(ORDER_ONE, withRoute(route('OWN', ['d-cut', 'd-stitch', 'd-pack'])))
    expect(textOf(html)).not.toContain('Route: as the product says')
    expect(html).toContain('class="fw-ostr-plsteps"')
    expect(flags(html)).toEqual([
      { tone: 'fw-dept-tone-orange', text: '1 Cutting' },
      { tone: 'fw-dept-tone-cyan', text: '2 Stitching' },
      { tone: 'fw-dept-tone-yellow', text: '3 Packing' },
    ])
    expect(html).toContain('title="Cutting"')
    expect(textOf(html)).toContain('Team Noor') // the team and the people stay beside the route (rules.js:181 planTeamsHTML, planPeopleHTML)
    expect(textOf(html)).toContain('Sam Sales, Dina Designer')
  })

  it('a ready-made route: its steps; the product\'s route (or a server with no route): "Route: as the product says"', () => {
    expect(flags(draw(ORDER_ONE, withRoute(route('TEMPLATE', ['d-cut', 'd-pack'])))).map((flag) => flag.text)).toEqual(['1 Cutting', '2 Packing'])
    for (const value of [route('PRODUCT', []), undefined]) {
      const html = draw(ORDER_ONE, withRoute(value))
      expect(textOf(html)).toContain('Route: as the product says')
      expect(html).not.toContain('fw-rt-flag')
    }
    expect(textOf(draw(ORDER_ONE, withRoute(route('PRODUCT', [])), DEPTS, 'it'))).not.toMatch(/\b(structures|route)\.[A-Za-z]/)
  })

  it('in work: the steps the order KEPT (planKeptHTML), not the structure\'s route of today; none kept: as the product says', () => {
    const keptWith = (steps: readonly string[] | undefined) => ({ ...ORDER_ONE_PRINTED, lines: ORDER_ONE_PRINTED.lines.map((line) => ({ ...line, keptAs: { ...line.keptAs!, ...(steps ? { steps: steps.map((departmentId) => ({ departmentId })) } : {}) } })) })
    const today = withRoute(route('OWN', ['d-pack']))
    expect(flags(draw(keptWith(['d-cut', 'd-stitch']), today)).map((flag) => flag.text)).toEqual(['1 Cutting', '2 Stitching'])
    expect(textOf(draw(keptWith([]), today))).toContain('Route: as the product says')
    expect(textOf(draw(keptWith(undefined), today))).toContain('Route: as the product says') // an older server sends no steps
    expect(orderStructureSchema.parse({ ...ORDER_ONE_PRINTED, lines: [{ ...ORDER_ONE_PRINTED.lines[0]!, keptAs: { ...ORDER_ONE_PRINTED.lines[0]!.keptAs!, steps: [{ departmentId: 'd-cut' }] } }] }).lines[0]!.keptAs!.steps).toEqual([{ departmentId: 'd-cut' }])
  })

  it('departments not read yet: plain numbered flags, never a department the step is not', () => {
    const html = draw(ORDER_ONE, withRoute(route('OWN', ['d-cut', 'd-pack'])), null)
    expect(flags(html).map((flag) => flag.tone)).toEqual(['fw-dept-tone-slate', 'fw-dept-tone-slate'])
    expect(textOf(html)).not.toContain('Cutting')
    expect(source('./parts/OrderStructurePart.tsx')).toContain("const departments = depts.state === 'ready' ? depts.departments : undefined")
  })
})

// ---- owr-s3-fin2 (finish audit rows 20, 22, 23 of lane S3; prototype rules.js:180, :157, core.js:201) ------------------------------
describe('owr-s3-fin2: the line rows\' pictures, the read-only words, the race suit', () => {
  it('row 20 (rules.js:180 `itemPic(x.it, 28)`): with several structures each line row has its garment picture', () => {
    const withPictures = { ...ORDER_MANY_PRINTED, lines: ORDER_MANY_PRINTED.lines.map((line, index) => ({ ...line, picture: index === 0 ? { url: 'https://files.example/one.png', expiresAt: '2026-12-31T00:00:00.000Z' } : null })) }
    const html = render(createElement(OrderStructurePartView, { model: { state: 'ready', problem: null, part: orderPartOf(withPictures), rules: rulesOf(RULES).open, structures: STRUCTURES, pageHref: '/w/demo/production/order-structures' } }))
    const rows = html.slice(html.indexOf('class="fw-ostr-lines"'))
    expect(rows.match(/<li[^>]*>/g)).toHaveLength(2)
    expect(rows).toContain('https://files.example/one.png')
    expect(source('./view/Parts.tsx')).toContain('<RecordPicture source="order" recordId={line.salesOrderLineId} number={line.label} size="log"')
  })

  it('row 22 (rules.js:157): the read-only structure window says the production manager changes its route and its team', () => {
    expect(CATALOGUE.en['order-structures']?.['structure.readOnly']).toBe('You read this structure. The production manager changes its route and its team. You choose which orders use it: with a rule, or on one order.')
    expect(CATALOGUE.it['order-structures']?.['structure.readOnly']).toContain('cambia il suo percorso e la sua squadra')
  })

  it('row 23 (core.js:201 KIND_WORD, rules.js:111): "Race suit", first in the list (Try an order starts on it)', () => {
    expect(CATEGORIES[0]).toBe('SUIT')
    expect(CATEGORIES.slice(0, 3)).toEqual(['SUIT', 'JACKET', 'GLOVES'])
    expect(CATALOGUE.en['order-structures']?.['category.SUIT']).toBe('Race suit')
    expect(CATALOGUE.en['order-structures']?.['categoryMany.SUIT']).toBe('the race suits')
  })
})

// ---- owr-s3-fin3 (finish audit row 21; prototype rules.js:130) ----------------------------------------------------------------------------
describe('owr-s3-fin3 (finish audit row 21; rules.js:130): the routes made on ONE product for ONE customer are read before these rules', () => {
  const withRoutes = designScreen.cases.find((item) => item.id === 'customer-routes')!.model
  const html = (customerRoutes: typeof withRoutes.customerRoutes, locale: 'en' | 'it' = 'en') => render(createElement(OrderStructuresView, { model: { ...withRoutes, customerRoutes } }), locale)
  const noteOf = (page: string): string => page.slice(page.indexOf('class="fw-note is-info"'))

  it('two routes: the info note is the LAST block, after "Changes" — its lead, each link "{product} · {customer}" to the product\'s routing, joined by ", ", ending with "."', () => {
    const page = html(withRoutes.customerRoutes)
    expect(page.indexOf('class="fw-note is-info"')).toBeGreaterThan(page.indexOf('<section id="changes"'))
    const note = noteOf(page)
    expect(note).toContain('<span class="fw-note-lead">2 routes made on ONE product for ONE customer are read before these rules:</span>')
    expect(note.match(/href="[^"]+"/g)).toEqual(['href="/w/demo/products/styles/style-jacket?tab=routing&amp;rev=rev-jacket-2"', 'href="/w/demo/products/styles/style-gloves?tab=routing&amp;rev=rev-gloves-1"'])
    expect(note).toMatch(/>Touring jacket · Brand Alpha<\/span><\/a>, <a [^>]*><span class="fw-note-lead">Race gloves · Brand Beta<\/span><\/a>\.<\/div>/)
    expect(textOf(noteOf(html(withRoutes.customerRoutes, 'it')))).toContain('2 percorsi fatti su UN prodotto per UN cliente vengono letti prima di queste regole:')
  })

  it('one route: the words of one, one link, ending with "."', () => {
    const note = noteOf(html(withRoutes.customerRoutes!.slice(0, 1)))
    expect(textOf(note)).toContain('1 route made on ONE product for ONE customer is read before these rules: Touring jacket · Brand Alpha')
    expect(note.match(/href="[^"]+"/g)).toHaveLength(1)
    expect(note).toMatch(/>Touring jacket · Brand Alpha<\/span><\/a>\.<\/div>/)
    expect(textOf(noteOf(html(withRoutes.customerRoutes!.slice(0, 1), 'it')))).toContain('1 percorso fatto su UN prodotto per UN cliente viene letto prima di queste regole:')
  })

  it('none, or not read: no note (as the prototype draws none)', () => {
    for (const none of [[], null, undefined]) {
      const page = html(none)
      expect(page).not.toContain('class="fw-note is-info"')
      expect(textOf(page)).not.toContain('read before these rules')
    }
  })
})
