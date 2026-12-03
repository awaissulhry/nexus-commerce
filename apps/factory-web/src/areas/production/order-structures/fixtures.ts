import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { ChangesRead, OrderStructure, RuleRow, RulesRead, StructureChange, StructureRow } from './api'
import { OrderStructuresView, type OrderStructuresViewModel } from './view/OrderStructuresView'

/**
 * owb-ss8 + owb-ss-lm4a — Production › Order structures with made-up data (design index `/design/SCR-owb-order-structures`): three
 * structures (one closed), four rules — the customer's gloves above the customer's everything, … — one never used, Try on Brand Alpha's
 * gloves, the counts on top (by a rule, by hand, the normal way), "Changes" (owb-ss-lm4c), sales's and the manager's read.
 * The tests read the same data. Made-up names and codes only.
 */

const team = (id: string, name: string, icon: string | null, colour: string) => ({ id, name, picture: { kind: icon ? ('ICON' as const) : ('LETTERS' as const), icon, colour, letters: '' } })

export const STRUCTURES: readonly StructureRow[] = [
  { id: 's-race', name: 'Brand Alpha · race team', teams: [team('team-noor', 'Team Noor', 'scissors', 'orange')], people: [{ userId: 'user-sam', name: 'Sam Sales', role: 'Sales' }, { userId: 'user-dina', name: 'Dina Designer', role: 'Designer' }], note: null, closed: false, usedByRules: 1, openOrders: { count: 2, orders: [{ id: 'order-100', number: 'SO-2026-0100' }, { id: 'order-107', number: 'SO-2026-0107' }] }, version: 2 },
  { id: 's-gloves', name: 'Gloves · short way', teams: [team('team-kian', 'Team Kian', 'shirt', 'cyan'), team('team-lia', 'Team Lia', null, 'violet')], people: [], note: 'Two teams together for gloves.', closed: false, usedByRules: 2, openOrders: { count: 1, orders: [{ id: 'order-104', number: 'SO-2026-0104' }] }, version: 1 },
  { id: 's-old', name: 'Old way', teams: [], people: [], note: null, closed: true, usedByRules: 0, version: 5 },
]

const rule = (id: string, sortOrder: number, party: RuleRow['party'], category: string | null, structureId: string, over: Partial<RuleRow> = {}): RuleRow => {
  const structure = STRUCTURES.find((each) => each.id === structureId)!
  return { id, sortOrder, party, category, structure: { id: structure.id, name: structure.name, closed: structure.closed }, active: true, note: null, closed: false, dead: false, deadBecause: null, fitsNow: { count: 0, orders: [] }, version: 1, ...over }
}

const ALPHA = { id: 'party-alpha', name: 'Brand Alpha' }

export const RULES: readonly RuleRow[] = [
  rule('r-gloves', 10, ALPHA, 'GLOVES', 's-gloves', { fitsNow: { count: 1, orders: [{ id: 'order-104', number: 'SO-2026-0104' }] } }),
  rule('r-alpha', 20, ALPHA, null, 's-race', { fitsNow: { count: 2, orders: [{ id: 'order-100', number: 'SO-2026-0100' }, { id: 'order-107', number: 'SO-2026-0107' }] } }),
  rule('r-alpha-suits', 30, ALPHA, 'SUIT', 's-gloves', { dead: true, deadBecause: { ruleId: 'r-alpha' } }),
  rule('r-any-gloves', 40, null, 'GLOVES', 's-gloves', { note: 'Every customer’s gloves.' }),
  rule('r-closed', 50, null, 'VEST', 's-race', { closed: true }),
]

export const RULES_READ: RulesRead = { rules: [...RULES], neverUsed: 1, byHand: 1, normalNow: 1, may: { write: true } }

const SAM = { face: 'PERSON', name: 'Sam Sales' }
const OTTO = { face: 'PERSON', name: 'Otto Owner' }
const change = (id: string, at: string, who: StructureChange['who'], kind: StructureChange['kind'], over: Partial<StructureChange> = {}): StructureChange => ({ id, at, who, kind, place: null, when: null, wasWhen: null, structure: null, wasStructure: null, order: null, ...over })
const RACE = { id: 's-race', name: 'Brand Alpha · race team' }
const GLOVES = { id: 's-gloves', name: 'Gloves · short way' }

/** "Changes" (owb-ss-lm4c; prototype rulesPage S.ruleLog): the newest six of nine, newest first. */
export const CHANGES: ChangesRead = {
  count: 9,
  changes: [
    change('c-9', '2026-11-26T07:00:00.000Z', SAM, 'ORDER_BY_HAND', { structure: null, order: { id: 'order-107', number: 'SO-2026-0107' } }),
    change('c-8', '2026-11-26T06:40:00.000Z', OTTO, 'RULE_MOVED', { place: 1, when: { party: ALPHA, category: 'GLOVES' }, structure: GLOVES }),
    change('c-7', '2026-11-25T16:10:00.000Z', SAM, 'RULE_OFF', { place: 4, when: { party: null, category: 'GLOVES' }, structure: GLOVES }),
    change('c-6', '2026-11-25T15:00:00.000Z', SAM, 'RULE_CHANGED', { place: 2, when: { party: ALPHA, category: null }, structure: RACE, wasWhen: { party: ALPHA, category: 'SUIT' }, wasStructure: GLOVES }),
    change('c-5', '2026-11-25T14:30:00.000Z', SAM, 'RULE_ADDED', { place: 3, when: { party: ALPHA, category: 'SUIT' }, structure: GLOVES }),
    change('c-4', '2026-11-25T09:00:00.000Z', OTTO, 'STRUCTURE_ADDED', { structure: GLOVES }),
  ],
}

export const ORDER_ONE: OrderStructure = {
  orderId: 'order-100',
  order: { number: 'SO-2026-0100', subject: 'Race suits 2027', status: 'CONFIRMED', party: ALPHA },
  printed: false,
  byHand: null,
  lines: [
    { salesOrderLineId: 'line-1', label: 'Line 1 · Race suit', category: 'SUIT', structure: { id: 's-race', name: 'Brand Alpha · race team' }, rule: { id: 'r-alpha' }, from: 'RULE', why: '', kept: false },
    { salesOrderLineId: 'line-2', label: 'Line 2 · Race suit, size run', category: 'SUIT', structure: { id: 's-race', name: 'Brand Alpha · race team' }, rule: { id: 'r-alpha' }, from: 'RULE', why: '', kept: false },
  ],
  may: { change: true },
}

/** What a line kept at the first print (owb-ss-lm4c): the structure's name and the rule's when then, its teams and people. */
const KEPT_RACE = {
  name: 'Brand Alpha · race team',
  when: { party: ALPHA, category: null },
  teams: [{ id: 'team-noor', name: 'Team Noor', picture: { kind: 'ICON' as const, icon: 'scissors', colour: 'orange', letters: '' } }],
  people: [{ id: 'user-sam', name: 'Sam Sales' }],
}

export const ORDER_MANY_PRINTED: OrderStructure = {
  orderId: 'order-104',
  order: { number: 'SO-2026-0104', status: 'IN_PRODUCTION', party: ALPHA },
  printed: true,
  byHand: null,
  lines: [
    { salesOrderLineId: 'line-1', label: 'Line 1 · Suit', category: 'SUIT', structure: { id: 's-race', name: 'Brand Alpha · race team' }, rule: { id: 'r-alpha' }, from: 'RULE', why: '', kept: true, keptAs: KEPT_RACE },
    { salesOrderLineId: 'line-2', label: 'Line 2 · Gloves', category: 'GLOVES', structure: { id: 's-gloves', name: 'Gloves · short way' }, rule: { id: 'r-gloves' }, from: 'RULE', why: '', kept: true, keptAs: { ...KEPT_RACE, name: 'Gloves · short way', when: { party: ALPHA, category: 'GLOVES' }, teams: [], people: [] } },
  ],
  may: { change: true },
}

/** One structure kept at the first print (owb-ss-lm4c, rows R18/R19): the part draws what it KEPT — a team and a person since gone from today's structure. */
export const ORDER_ONE_PRINTED: OrderStructure = {
  orderId: 'order-101',
  order: { number: 'SO-2026-0101', status: 'IN_PRODUCTION', party: ALPHA },
  printed: true,
  byHand: null,
  lines: [
    { salesOrderLineId: 'line-1', label: 'Line 1 · Race suit', category: 'SUIT', structure: { id: 's-race', name: 'Brand Alpha · race team' }, rule: { id: 'r-alpha' }, from: 'RULE', why: '', kept: true, keptAs: { ...KEPT_RACE, teams: [...KEPT_RACE.teams, { id: 'team-old', name: 'Team Ugo', picture: null }] } },
    { salesOrderLineId: 'line-2', label: 'Line 2 · Race suit, size run', category: 'SUIT', structure: { id: 's-race', name: 'Brand Alpha · race team' }, rule: { id: 'r-alpha' }, from: 'RULE', why: '', kept: true, keptAs: KEPT_RACE },
  ],
  may: { change: false },
}

/** An order in work with no first print and nothing kept (owb-ss-lm4d: the seed's older orders): it started before the rules. */
export const ORDER_STARTED: OrderStructure = {
  orderId: 'order-102',
  order: { number: 'SO-2026-0102', status: 'IN_PRODUCTION', party: ALPHA },
  printed: false,
  started: true,
  byHand: null,
  lines: [{ salesOrderLineId: 'line-1', label: 'Line 1 · Jacket', category: 'JACKET', structure: null, rule: null, from: 'NORMAL', why: 'The work on this order started before it kept a structure: the normal way.', kept: false, keptAs: null }],
  may: { change: false },
}

export const ORDER_BY_HAND: OrderStructure = {
  orderId: 'order-107',
  order: { number: 'SO-2026-0107', status: 'CONFIRMED', party: ALPHA },
  printed: false,
  byHand: { structureId: null, why: 'A show piece', by: 'Sam Sales', at: '2026-11-27T10:00:00.000Z' },
  lines: [{ salesOrderLineId: 'line-1', label: 'Line 1 · Jacket', category: 'JACKET', structure: null, rule: null, from: 'ORDER', why: 'A show piece', kept: false }],
  may: { change: true },
}

/** owr-s3-fin3 (finish audit row 21; prototype rules.js:130): two routes made on ONE product for ONE customer, as the page hands them to the view. */
export const CUSTOMER_ROUTES: NonNullable<OrderStructuresViewModel['customerRoutes']> = [
  { id: 'route-alpha', words: 'Touring jacket · Brand Alpha', href: '/w/demo/products/styles/style-jacket?tab=routing&rev=rev-jacket-2' },
  { id: 'route-beta', words: 'Race gloves · Brand Beta', href: '/w/demo/products/styles/style-gloves?tab=routing&rev=rev-gloves-1' },
]

const page = (over: Partial<OrderStructuresViewModel> = {}): OrderStructuresViewModel => ({
  state: 'ready',
  problem: null,
  structures: STRUCTURES,
  rules: RULES_READ,
  may: { manage: true, write: true },
  customers: [ALPHA, { id: 'party-beta', name: 'Brand Beta' }],
  tryTerms: { partyId: 'party-alpha', category: 'GLOVES' },
  moving: null,
  notice: null,
  changes: CHANGES,
  changesProblem: null,
  ...over,
})

export const designScreen = defineDesignScreen<OrderStructuresViewModel>({
  screen: 'SCR-owb-order-structures',
  title: 'Production › Order structures — rules read from the top, Try an order, structures (owb-ss8)',
  view: OrderStructuresView,
  cases: [
    { id: 'owner', label: 'The owner: four rules (one never used), the fixed last line, Try an order, three structures (one closed)', model: page() },
    { id: 'sales', label: 'Sales: writes rules, reads structures', model: page({ may: { manage: false, write: true } }) },
    { id: 'manager', label: 'The production manager: makes structures, reads rules', model: page({ may: { manage: true, write: false } }) },
    { id: 'failed', label: 'Not read', model: page({ state: 'failed', structures: null, rules: null, problem: 'error.offline' }) },
    { id: 'no-changes', label: 'Nothing changed yet: no "Changes" section (as the prototype)', model: page({ changes: { count: 0, changes: [] } }) },
    // owr-s3-fin3 (finish audit row 21; prototype rules.js:130): the last block, after "Changes".
    { id: 'customer-routes', label: 'Two routes made on ONE product for ONE customer: the info note after "Changes", each a link to the product\'s routing', model: page({ customerRoutes: CUSTOMER_ROUTES }) },
  ],
})
