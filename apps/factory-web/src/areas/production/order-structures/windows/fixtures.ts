import { createElement, type ReactElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { ORDER_BY_HAND, ORDER_MANY_PRINTED, ORDER_ONE, RULES, STRUCTURES } from '../fixtures'
import { newRuleDraftOf, orderDraftOf, ruleDraftOf, rulesOf, structureDraftOf, newStructureDraftOf } from '../model'
import { OrderStructureWindow, RuleWindow, StructureWindow, type OrderWindowModel, type RuleWindowModel, type StructureWindowModel } from '../view/Windows'

/**
 * owb-ss-lm4b — the windows of Order structures in the design index (`/design/SCR-owb-order-structures-windows`), as the prototype's
 * rules.js ruleModal and planModal: a new rule (its place), a rule that fits open orders (Close this rule), two rules for the same
 * orders, the production manager's structure (Where it is used), a new structure, sales reading a structure; another structure for one
 * order (by the rules, by hand) and how the rules read an order in work (oplanModal). owr-s3-5: "1 · The route" (a ready-made route, its
 * own route) and what a new rule does now (G5). Made-up data only.
 */

const noop = () => undefined
const { open } = rulesOf(RULES)
const CUSTOMERS = [
  { id: 'party-alpha', name: 'Brand Alpha' },
  { id: 'party-beta', name: 'Brand Beta' },
]
const TEAMS = [
  { id: 'team-noor', name: 'Team Noor', picture: { kind: 'ICON' as const, icon: 'scissors', colour: 'orange', letters: '' } },
  { id: 'team-kian', name: 'Team Kian', picture: { kind: 'ICON' as const, icon: 'shirt', colour: 'cyan', letters: '' } },
  { id: 'team-lia', name: 'Team Lia', picture: { kind: 'LETTERS' as const, icon: null, colour: 'violet', letters: '' } },
]
// owr-s3-5 step 3: ready-made routes and departments (made up) for "1 · The route", and what a new rule would do now (G5).
const TEMPLATES = [
  { id: 'rt-short', name: 'Gloves · short way', steps: [{ departmentId: 'd-1', minutes: null }, { departmentId: 'd-3', minutes: null }, { departmentId: 'd-5', minutes: null }] },
  { id: 'rt-molded', name: 'Molded, checked twice', steps: [{ departmentId: 'd-1', minutes: null }, { departmentId: 'd-4', minutes: null }, { departmentId: 'd-4', minutes: null }, { departmentId: 'd-5', minutes: null }] },
]
const DEPARTMENTS = [
  { no: 1, tone: 'orange' as const, icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'd-1' },
  { no: 3, tone: 'pink' as const, icon: 'needle', name: 'Sewing', shortName: 'Sewing', id: 'd-3' },
  { no: 4, tone: 'blue' as const, icon: 'shield-check', name: 'Quality', shortName: 'Quality', id: 'd-4' },
  { no: 5, tone: 'emerald' as const, icon: 'package', name: 'Packing', shortName: 'Packing', id: 'd-5' },
]
const PREVIEW = {
  fits: { count: 2, lines: 3, orders: [{ id: 'so-41', number: 'SO-2026-0041' }, { id: 'so-43', number: 'SO-2026-0043' }] },
  changes: [
    { orderId: 'so-41', orderNumber: 'SO-2026-0041', lineId: 'l-1', label: 'Line 1 · DEMO-JKT-01', from: { structureId: null, name: null }, to: { structureId: 's-race', name: 'Race team' } },
    { orderId: 'so-43', orderNumber: 'SO-2026-0043', lineId: 'l-2', label: 'Line 1 · DEMO-JKT-02', from: { structureId: 's-gloves', name: 'Gloves · short way' }, to: { structureId: 's-race', name: 'Race team' } },
  ],
}
const PEOPLE = [
  { id: 'user-sam', name: 'Sam Sales', role: 'Sales' },
  { id: 'user-dina', name: 'Dina Designer', role: 'Designer' },
  { id: 'user-sara', name: 'Sara Sales', role: 'Sales' },
]

type Model = { readonly rule: RuleWindowModel | null; readonly structure: StructureWindowModel | null; readonly order?: OrderWindowModel }

function WindowsPreview({ model }: { model: Model }): ReactElement {
  return createElement(
    'div',
    null,
    model.rule ? createElement(RuleWindow, { model: model.rule, actions: { onClose: noop, onParty: noop, onCategory: noop, onStructure: noop, onNote: noop, onSave: noop, onCloseRule: noop, onOpenStructure: noop } }) : null,
    model.structure ? createElement(StructureWindow, { model: model.structure, actions: { onClose: noop, onName: noop, onNote: noop, onTeam: noop, onPerson: noop, onSave: noop, onCloseStructure: noop, onCopy: noop, onNewRule: noop } }) : null,
    model.order ? createElement(OrderStructureWindow, { model: model.order, actions: { onClose: noop, onPick: noop, onWhy: noop, onSave: noop, onMakeRule: noop } }) : null,
  )
}

const rule = (over: Partial<RuleWindowModel>): Model => ({
  rule: { open: true, draft: newRuleDraftOf({ partyId: 'party-beta', category: 'JACKET', structureId: 's-race' }), rule: null, ruleNo: 0, structures: STRUCTURES, customers: CUSTOMERS, place: 5, total: 4, under: null, openStructure: true, manageStructures: true, held: null, busy: false, problem: null, ...over },
  structure: null,
})
const structure = (over: Partial<StructureWindowModel>): Model => ({
  rule: null,
  structure: { open: true, draft: structureDraftOf(STRUCTURES[0]!), row: STRUCTURES[0]!, rules: open, teams: TEAMS, people: PEOPLE, manage: true, write: true, held: null, busy: false, problem: null, ...over },
})

const order = (read: OrderWindowModel['read'] & object, may: boolean): Model => ({
  rule: null,
  structure: null,
  order: { open: true, read, draft: orderDraftOf(read), structures: STRUCTURES, rules: open, may, makeRule: may, held: may ? { key: 'order.held.pick' } : null, busy: false, problem: null },
})

export const designScreen = defineDesignScreen<Model>({
  screen: 'SCR-owb-order-structures-windows',
  title: 'Production › Order structures — the rule window and the structure window (owb-ss-lm4b)',
  view: WindowsPreview,
  cases: [
    { id: 'rule-new', label: 'A new rule: Brand Beta · Jacket → a structure; it goes to the last place', model: rule({}) },
    { id: 'rule-new-above', label: 'A new rule that goes above the rule that would take its orders', model: rule({ draft: newRuleDraftOf({ partyId: 'party-alpha', category: 'VEST', structureId: 's-gloves' }), place: 2, under: open[1]! }) },
    { id: 'rule-edit', label: 'Rule 2: it fits two open orders; Close this rule', model: rule({ draft: ruleDraftOf(open[1]!), rule: open[1]!, ruleNo: 2 }) },
    { id: 'rule-new-does-now', label: 'A new rule: what it does now — the open orders it fits, the lines that change (G5)', model: rule({ preview: PREVIEW }) },
    { id: 'rule-new-no-change', label: 'A new rule that fits no open order now (G5)', model: rule({ preview: { fits: { count: 0, lines: 0, orders: [] }, changes: [] } }) },
    { id: 'rule-same', label: 'Two rules for the same orders: held, in words', model: rule({ draft: newRuleDraftOf({ partyId: 'party-alpha', category: null, structureId: 's-gloves' }), held: { key: 'rule.held.same', params: { n: 2 } } }) },
    { id: 'structure-manager', label: 'The production manager: a structure, where it is used, Close · Copy · New rule with it…', model: structure({}) },
    { id: 'structure-new', label: 'A new structure', model: structure({ draft: newStructureDraftOf(), row: null, templates: TEMPLATES, departments: DEPARTMENTS }) },
    {
      id: 'structure-template',
      label: '1 · The route: a ready-made route chosen (owr-s3-5)',
      model: structure({ draft: { ...structureDraftOf(STRUCTURES[0]!), route: { kind: 'TEMPLATE', templateId: 'rt-short', name: 'Gloves · short way', steps: TEMPLATES[0]!.steps } }, templates: TEMPLATES, departments: DEPARTMENTS }),
    },
    {
      id: 'structure-own-route',
      label: '1 · The route: its own route, built in the route builder (owr-s3-5)',
      model: structure({ draft: { ...structureDraftOf(STRUCTURES[0]!), route: { kind: 'OWN', steps: [{ departmentId: 'd-1', minutes: null }, { departmentId: 'd-3', minutes: null }, { departmentId: 'd-4', minutes: null }, { departmentId: 'd-5', minutes: null }] } }, templates: TEMPLATES, departments: DEPARTMENTS }),
    },
    { id: 'structure-sales', label: 'Sales reads a structure (Close; New rule with it…)', model: structure({ manage: false, teams: null, people: null }) },
    { id: 'order-change', label: 'Another structure for this order: how the rules read it, then a structure or the normal way, with why', model: order(ORDER_ONE, true) },
    { id: 'order-by-hand', label: 'An order chosen by hand: the rules are not used for it', model: order(ORDER_BY_HAND, true) },
    { id: 'order-read', label: 'How the rules read this order, after the first print (Close)', model: order(ORDER_MANY_PRINTED, false) },
  ],
})
