import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../../../messages/en/orders.json'
import it_ from '../../../../../messages/it/orders.json'
import { actWordsOf, changesOf, handChipOf, keepsOf, manyDoneWords, sayText, stepCardsOf, stepHeld, stepOffered, stepPlanOf, type StepOrder } from './model'
import { StepChip } from './StepChip'
import { factsOfRow, handOfRow, oneCustomerOf, stepRowsPlanOf } from '../list/office-sheet/step-rows'
import { barAllowed, barHeld, NO_BAR_CAN } from '../list/sheet/bar'

/** N16 "Step by hand" (owner round 2026-12-17, Session 3): the window's pure rules. Made-up orders and names only. */
const READY: StepOrder = { id: 'o1', number: 'SO-2026-0001', status: 'READY', version: 3, hand: null }
const SHIPPED_BY_HAND: StepOrder = { ...READY, hand: 'SHIPPED' }

const flat = (tree: Record<string, unknown>, prefix = ''): Record<string, string> =>
  Object.fromEntries(Object.entries(tree).flatMap(([key, value]) => (typeof value === 'string' ? [[`${prefix}${key}`, value]] : Object.entries(flat(value as Record<string, unknown>, `${prefix}${key}.`)))))
const words = flat(en as Record<string, unknown>)
const t = (key: string, params: Record<string, string | number> = {}): string => (words[key] ?? `!${key}`).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`))

describe('N16: Move to a step — the window', () => {
  it('one order: the five cards; the facts say "now: the facts" and cannot be picked; a closed order offers nothing', () => {
    const cards = stepCardsOf([READY], 'en')
    expect(cards.map((card) => card.step)).toEqual(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DELIVERED'])
    expect(cards.find((card) => card.step === 'READY')).toMatchObject({ facts: true, held: 'The facts already say this step: no move by hand is needed.' })
    expect(cards.find((card) => card.step === 'SHIPPED')).toMatchObject({ facts: false, shown: false, held: null })
    expect(stepCardsOf([SHIPPED_BY_HAND], 'it').find((card) => card.step === 'SHIPPED')).toMatchObject({ shown: true, held: "L'ordine mostra già questa fase, impostata a mano." })
    expect(stepOffered(true, 'READY')).toBe(true)
    expect(['CLOSED', 'CANCELLED', 'PENDING_APPROVAL'].map((status) => stepOffered(true, status as 'CLOSED'))).toEqual([false, false, false])
    expect(stepOffered(false, 'READY')).toBe(false)
  })

  it('the act holds until a step and a reason; its words name the step and the count', () => {
    const cards = stepCardsOf([READY], 'en')
    expect(stepHeld({ step: null, reason: '', cards, count: 1 })).toEqual({ key: 'stepByHand.held.pick' })
    expect(stepHeld({ step: 'READY', reason: 'because', cards, count: 1 })).toEqual({ key: 'stepByHand.held.card' })
    expect(stepHeld({ step: 'SHIPPED', reason: ' a ', cards, count: 1 })).toMatchObject({ key: 'stepByHand.held.reason' })
    expect(stepHeld({ step: 'SHIPPED', reason: 'The courier took it', cards, count: 1 })).toBeNull()
    expect(stepHeld({ step: 'SHIPPED', reason: 'The courier took it', cards: stepCardsOf([READY, READY], 'en'), count: 51 })).toMatchObject({ key: 'stepByHand.held.tooMany' })
    expect(sayText(actWordsOf('SHIPPED', 1), t)).toBe('Move to Shipped')
    expect(sayText(actWordsOf('SHIPPED', 3), t)).toBe('Move 3 to Shipped')
    expect(sayText(actWordsOf(null, 1), t)).toBe('Move to a step')
  })

  it('What changes names the customer (ticked or not); What does NOT move gives each part its real door', () => {
    expect(changesOf({ customer: 'Made-up Racing', showCustomer: true, count: 1 }).map((line) => sayText(line, t))[1]).toBe('Made-up Racing reads it on their order as a plain word. No mail is sent.')
    expect(changesOf({ customer: 'Made-up Racing', showCustomer: false, count: 1 }).map((line) => sayText(line, t))[1]).toBe('Made-up Racing keeps reading the real step.')
    expect(keepsOf('/w/acme').map((line) => `${line.key} ${line.door.href}`)).toEqual(['stock /w/acme/warehouse/stock', 'work /w/acme/production/baskets', 'shipments /w/acme/warehouse/shipments', 'ddt /w/acme/warehouse/shipments', 'money /w/acme/finance/invoices'])
  })

  it('a move of many: the open orders go, the stays are told with the domain words, the unseen only counted', () => {
    expect(stepPlanOf([{ status: 'READY' }, { status: 'CLOSED' }, { status: 'PENDING_APPROVAL' }]).go).toHaveLength(1)
    const said = manyDoneWords({ moved: [{}, {}], stay: [{ number: 'SO-2', code: 'CLOSED' }], unseen: 1 }, 'SHIPPED', 'en').map((line) => sayText(line, t))
    expect(said).toEqual(['2 orders now show “Shipped”. Nothing else moved.', '1 stay as they are: SO-2: The order is closed: its step is no longer moved by hand.', '1 are out of your reach.'])
  })

  it('the header chip: the facts, Undo for orders.step only, the whole group when it was a move of many', () => {
    const hand = { step: 'SHIPPED' as const, factStatus: 'READY', setAt: '2026-12-16T09:10:00.000Z', setBy: { name: 'Sam Sales' }, reason: 'Made-up reason', showCustomer: false, group: null }
    expect(handChipOf(hand, true)).toMatchObject({ step: 'SHIPPED', facts: 'stepByHand.facts.READY', undo: { key: 'stepByHand.undo' }, by: 'Sam Sales', hidden: true })
    expect(handChipOf(hand, false)?.undo).toBeNull()
    expect(handChipOf({ ...hand, group: { id: 'g1', standing: 3 } }, true)?.undo).toEqual({ key: 'stepByHand.undoGroup', params: { count: 3 } })
    expect(handChipOf(null, true)).toBeNull()
  })

  it('no hand step stands: the chip and the Where line draw nothing and ask nothing of the session (the page draws outside the office layout)', () => {
    for (const stepByHand of [undefined, null])
      for (const line of [false, true]) expect(renderToStaticMarkup(createElement(StepChip, { order: { id: 'o1', version: 1, stepByHand }, may: true, onUndone: () => undefined, line }))).toBe('')
  })

  it('every word is in both languages', () => {
    const itWords = flat(it_ as Record<string, unknown>)
    const ours = Object.keys(words).filter((key) => key.startsWith('stepByHand.'))
    expect(ours.length).toBeGreaterThan(40)
    expect(ours.filter((key) => !(key in itWords))).toEqual([])
  })
})

describe('N16: the sheets', () => {
  const row = (over: Record<string, unknown>) => ({ kind: 'ORDER', id: 'o1', version: 1, number: 'SO-1', life: 'READY_TO_SHIP', byHand: null, party: { id: 'p1', code: 'C1', name: 'Made-up Racing Srl', tradeName: 'Made-up Racing' }, ...over }) as never
  it('Sales › Orders: the facts of a row, its hand step, the plan (orders only, ≤ 50), one customer named', () => {
    expect(factsOfRow(row({}))).toBe('READY')
    expect(factsOfRow(row({ life: 'SHIPPED', byHand: { factsLife: 'READY_TO_SHIP' } }))).toBe('READY')
    expect(handOfRow(row({ life: 'SHIPPED', byHand: { factsLife: 'READY_TO_SHIP' } }))).toBe('SHIPPED')
    expect(handOfRow(row({}))).toBeNull()
    expect(stepRowsPlanOf([row({}), row({ id: 'r1', kind: 'REQUEST', life: 'SENT' }), row({ id: 'o2', life: 'WITHDRAWN' })], ['ORDER:o1', 'REQUEST:r1', 'ORDER:o2'])).toMatchObject({ other: 2 })
    expect(oneCustomerOf([row({}), row({ id: 'o2' })])).toBe('Made-up Racing')
    expect(oneCustomerOf([row({}), row({ id: 'o2', party: { id: 'p2', code: 'C2', name: 'Other' } })])).toBeNull()
  })
  it('the bar: Move N to a step… only with orders.step; held when none may move or more than 50', () => {
    expect(barAllowed('step', NO_BAR_CAN)).toBe(false)
    expect(barAllowed('step', { ...NO_BAR_CAN, step: true })).toBe(true)
    const bar = (status: string) => ({ id: 'o', number: 'SO', customerRef: null, partyId: 'p', partyName: 'n', companyId: 'c', status, units: 1, shippedUnits: 0, production: null, customerUrgencyState: null }) as never
    expect(barHeld('step', [bar('READY')], { ...NO_BAR_CAN, step: true }, { locked: null })).toBeNull()
    expect(barHeld('step', [bar('CLOSED')], { ...NO_BAR_CAN, step: true }, { locked: null })).toEqual({ ns: 'orders', key: 'stepByHand.held.none' })
    expect(barHeld('step', Array.from({ length: 51 }, () => bar('READY')), { ...NO_BAR_CAN, step: true }, { locked: null })).toMatchObject({ key: 'stepByHand.held.tooMany' })
  })
})
