import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../../../messages/en/orders.json'
import it_ from '../../../../../messages/it/orders.json'
import { readFileSync } from 'node:fs'
import { STEP_SET_REFUSAL_WORDS } from '@nexus/factory-domain/sales/orders/step-set'
import { apiErrorFrom } from '../../../../lib/api/errors'
import { stepRowOpen } from '../list/office-sheet/map'
import { actWordsOf, changesOf, failedWordsOf, handChipOf, keepsOf, lifeHandOf, manyDoneWords, noteKeyOf, sayText, showHintOf, showWordsOf, stepCardsOf, staysOf, stepHeld, stepOffered, stepPlanOf, stepSmallKey, windowLineOf, type StepOrder } from './model'
import { StepChip } from './StepChip'
import { customersOf, handOfRow, stepOrderOfRow, stepRowsPlanOf } from '../list/office-sheet/step-rows'
import { handLifeStepsOf } from '../record/view/overview/FlowParts'
import { lifeOfOrder } from '../record/band/model'
import { barAllowed, barHeld, NO_BAR_CAN } from '../list/sheet/bar'

/** N16 "Step by hand" (owner round 2026-12-17, Session 3): the window's pure rules. Made-up orders and names only. */
const READY: StepOrder = { id: 'o1', number: 'SO-2026-0001', status: 'READY', version: 3, hand: null }
const SHIPPED_BY_HAND: StepOrder = { ...READY, hand: 'SHIPPED' }

const flat = (tree: Record<string, unknown>, prefix = ''): Record<string, string> =>
  Object.fromEntries(Object.entries(tree).flatMap(([key, value]) => (typeof value === 'string' ? [[`${prefix}${key}`, value]] : Object.entries(flat(value as Record<string, unknown>, `${prefix}${key}.`)))))
const words = flat(en as Record<string, unknown>)
const t = (key: string, params: Record<string, string | number> = {}): string => (words[key] ?? words[`${key}_${params.count === 1 ? 'one' : 'other'}`] ?? `!${key}`).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`))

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

  it('picture 18: the name and the line under it; the small word of each step; many: one line for all', () => {
    const order: StepOrder = { ...READY, subject: 'Race suits 2027' }
    expect(t('stepByHand.title', { number: order.number })).toBe('Move SO-2026-0001 to a step')
    expect(windowLineOf([order], ['Made-up Racing'], t)).toBe('Race suits 2027 · Made-up Racing · the facts say: Ready to ship')
    expect(windowLineOf([READY], [], t)).toBe('the facts say: Ready to ship')
    expect(windowLineOf([order, { ...order, id: 'o2' }], ['Made-up Racing'], t)).toBe('The step shown on each order. The real work does not move.')
    expect((['CONFIRMED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DELIVERED'] as const).map((step) => t(stepSmallKey(step)))).toEqual(['before the work', 'the work runs', 'packed, not gone', 'gone to the customer', 'with the customer'])
  })

  it('What changes: the step shown (bold), the history, the order chat (the server writes both); What does NOT move gives each part its real door', () => {
    const said = (step: 'SHIPPED' | null, count: number) => changesOf(step, count).map((line) => [t(line.words), line.step ? sayText(line.step, t) : null].filter(Boolean).join(' '))
    expect(said('SHIPPED', 1)).toEqual(['The step shown on this order: Shipped · set by hand', 'A line in the history: who, when and why', 'A note in the order chat'])
    expect(said(null, 1)[0]).toBe('The step shown on this order: the one you pick')
    expect(said('SHIPPED', 3)[0]).toBe('The step shown on the order: Shipped · set by hand')
    const server = readFileSync(new URL('../../../../../../factory-api/src/modules/sales/orders/step-set.ts', import.meta.url), 'utf8')
    expect(server).toContain('noteOnOrder(')
    expect(keepsOf('/w/acme').map((line) => `${line.key} ${line.door.href}`)).toEqual(['stock /w/acme/warehouse/stock', 'work /w/acme/production/baskets', 'shipments /w/acme/warehouse/shipments', 'ddt /w/acme/warehouse/shipments', 'money /w/acme/finance/invoices'])
  })

  it('the tick names the customers (five, then + n) and says what they read; the last line says when the facts take over again', () => {
    expect(sayText(showWordsOf(['Made-up Racing']), t)).toBe('Show this step to Made-up Racing')
    expect(sayText(showWordsOf(['A', 'B', 'C']), t)).toBe('Show this step to the customers: A, B, C')
    expect(sayText(showWordsOf(['A', 'B', 'C', 'D', 'E', 'F', 'G']), t)).toBe('Show this step to the customers: A, B, C, D, E, + 2')
    expect(sayText(showWordsOf([]), t)).toBe('Show this step to the customer')
    expect(sayText(showHintOf('SHIPPED', true), t)).toBe('They read “Shipped” on their order. No mail is sent.')
    expect(sayText(showHintOf('SHIPPED', false), t)).toBe('They keep reading the real step.')
    expect(t(noteKeyOf('SHIPPED'))).toBe('When the real shipment leaves, the facts take over again by themselves.')
    expect(t(noteKeyOf('DELIVERED'))).toBe('When the real step moves, the facts take over again by themselves.')
  })

  it('a move of many: the open orders go, the stays are told with the domain words, the unseen only counted', () => {
    expect(stepPlanOf([{ status: 'READY' }, { status: 'CLOSED' }, { status: 'PENDING_APPROVAL' }]).go).toHaveLength(1)
    const said = manyDoneWords({ moved: [{}, {}], stay: [{ number: 'SO-2', code: 'CLOSED' }], unseen: 1 }, 'SHIPPED', 'en').map((line) => sayText(line, t))
    expect(said).toEqual(['2 orders now show “Shipped”. Nothing else moved.', '1 stays as it is: SO-2: The order is closed: its step is no longer moved by hand.', '1 is out of your reach.'])
  })

  it('the header chip: the facts, Undo for orders.step only, the whole group when it was a move of many', () => {
    const hand = { step: 'SHIPPED' as const, factStatus: 'READY', setAt: '2026-12-16T09:10:00.000Z', setBy: { name: 'Sam Sales' }, reason: 'Made-up reason', showCustomer: false, group: null }
    expect(handChipOf(hand, true)).toMatchObject({ step: 'SHIPPED', facts: 'stepByHand.facts.READY', undo: { key: 'stepByHand.undo' }, by: 'Sam Sales', hidden: true })
    expect(handChipOf(hand, false)?.undo).toBeNull()
    expect(handChipOf({ ...hand, group: { id: 'g1', standing: 3 } }, true)?.undo).toEqual({ key: 'stepByHand.undoGroup', params: { count: 3 } })
    expect(handChipOf(null, true)).toBeNull()
  })

  it('pictures 01, 03: the strip — the hand on the step shown, the pill after the facts\' own step, ticks only where the facts finished', () => {
    const hand = { step: 'SHIPPED' as const, factStatus: 'READY', setAt: '2026-12-16T09:10:00.000Z', setBy: { name: 'Sam Sales' }, reason: 'Made-up reason', showCustomer: true, group: null }
    const shown = lifeHandOf(hand, t)!
    expect(shown).toMatchObject({ step: 'SHIPPED', now: 'Now · set by hand', nowShort: 'by hand', facts: 'facts: Ready to ship', partly: false })
    expect(handLifeStepsOf('READY_TO_SHIP', shown).map((step) => `${step.id} ${step.state}${step.pill ? ' +pill' : ''}`)).toEqual(['SENT done', 'CONFIRMED done', 'IN_PRODUCTION done +pill', 'SHIPPED hand', 'DELIVERED todo'])
    expect(handLifeStepsOf('IN_PRODUCTION', { step: 'DELIVERED', partly: false }).filter((step) => step.state === 'done').map((step) => step.id)).toEqual(['SENT', 'CONFIRMED'])
    expect(lifeHandOf(null, t)).toBeNull()
  })

  it('the office page\'s own facts never follow the hand: next step, lines, chips read the facts\' life', () => {
    const order = { status: 'READY' as const, progress: { shipped: 0, ordered: 4 }, stepByHand: { step: 'SHIPPED' as const } }
    expect(lifeOfOrder(order).life).toBe('READY_TO_SHIP')
    const view = readFileSync(new URL('../record/view/OrderRecordView.tsx', import.meta.url), 'utf8')
    // ONE chip in the band: the hand's in the state chip's place; the toasts have their one place over the page (the shell's, or its own)
    expect(view).toContain('status: order.stepByHand ? <StepChip')
    expect(view.match(/<StepChip /g)).toHaveLength(1)
    expect(view).toContain('<OwnToasts>')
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
  const row = (over: Record<string, unknown>) => ({ kind: 'ORDER', id: 'o1', version: 1, number: 'SO-1', life: 'READY_TO_SHIP', byHand: null, factStatus: 'READY', party: { id: 'p1', code: 'C1', name: 'Made-up Racing Srl', tradeName: 'Made-up Racing' }, ...over }) as never
  it('Sales › Orders: the facts of a row, its hand step, the plan (orders only, ≤ 50), each customer once', () => {
    expect(handOfRow(row({ life: 'SHIPPED', byHand: { factsLife: 'READY_TO_SHIP' } }))).toBe('SHIPPED')
    expect(handOfRow(row({}))).toBeNull()
    expect(stepRowsPlanOf([row({}), row({ id: 'r1', kind: 'REQUEST', life: 'SENT', factStatus: null }), row({ id: 'o2', life: 'WITHDRAWN', factStatus: 'CANCELLED' })], ['ORDER:o1', 'REQUEST:r1', 'ORDER:o2'])).toMatchObject({ other: 2, later: 0 })
    expect(customersOf([row({}), row({ id: 'o2' })])).toEqual(['Made-up Racing'])
    expect(customersOf([row({}), row({ id: 'o2', party: { id: 'p2', code: 'C2', name: 'Other' } })])).toEqual(['Made-up Racing', 'Other'])
    expect(stepOrderOfRow(row({ subject: 'Race suits' }))).toMatchObject({ id: 'o1', number: 'SO-1', status: 'READY', hand: null, subject: 'Race suits' })
  })
  it('Sales › Orders reads the order\'s REAL status, never its life: Closed stays, Waiting for a yes stays, Partly shipped may go to Shipped', () => {
    // Closed reads as the life Shipped or Delivered: never offered.
    for (const life of ['SHIPPED', 'DELIVERED']) expect(stepOrderOfRow(row({ life, factStatus: 'CLOSED' }))).toBeNull()
    expect(stepRowOpen(row({ life: 'DELIVERED', factStatus: 'CLOSED' }))).toBe(false)
    // Waiting for a yes reads as the life Sent: never offered (and never "the facts say: Confirmed").
    expect(stepOrderOfRow(row({ life: 'SENT', factStatus: 'PENDING_APPROVAL' }))).toBeNull()
    // Partly shipped reads as the life Shipped: offered, and Shipped may be picked.
    const partly = stepOrderOfRow(row({ life: 'SHIPPED', factStatus: 'PARTLY_SHIPPED' }))!
    expect(partly.status).toBe('PARTLY_SHIPPED')
    expect(stepCardsOf([partly], 'en').find((card) => card.step === 'SHIPPED')!.held).toBeNull()
    // Delivered to our warehouse is Shipped in the facts: Shipped is the facts' own step.
    expect(stepCardsOf([stepOrderOfRow(row({ life: 'AT_OUR_WAREHOUSE', factStatus: 'SHIPPED' }))!], 'en').find((card) => card.step === 'SHIPPED')!.held).not.toBeNull()
    // A hand step keeps the facts beside it.
    expect(stepOrderOfRow(row({ life: 'SHIPPED', byHand: { factsLife: 'READY_TO_SHIP' } }))).toMatchObject({ status: 'READY', hand: 'SHIPPED' })
  })
  it('more than 50 ticked: the first 50 go, the window says how many stay and why', () => {
    const many = Array.from({ length: 53 }, (_, index) => row({ id: `m${index}` }))
    const plan = stepRowsPlanOf([...many, row({ id: 'c1', life: 'DELIVERED', factStatus: 'CLOSED' })], [...many.map((_, index) => `ORDER:m${index}`), 'ORDER:c1'])
    expect(plan.go).toHaveLength(50)
    expect(plan).toMatchObject({ other: 1, later: 3 })
    expect(staysOf(plan).map((entry) => sayText(entry, t))).toEqual([words['stepByHand.stays.later_other']!.replace('{max}', '50').replace('{count}', '3'), words['stepByHand.stays.other_one']!.replace('{count}', '1')])
    expect(staysOf({ other: 0, later: 0 })).toEqual([])
    expect(staysOf(undefined)).toEqual([])
  })
  it('a refusal says its own words in the person\'s language; "a moment ago" only for a stale version', () => {
    const said = (code: string, message: string, issues: { path: string; message: string }[], locale: 'it' | 'en' = 'it') => failedWordsOf(apiErrorFrom(409, { error: { code, message, issues } }), 'stepByHand.failed', locale, t)
    expect(said('conflict', 'changed', [{ path: 'version', message: 'x' }])).toBe(words['stepByHand.stale'])
    expect(said('invalid_state', STEP_SET_REFUSAL_WORDS.CLOSED.en, [{ path: 'refusal/CLOSED', message: 'x' }])).toContain(STEP_SET_REFUSAL_WORDS.CLOSED.it)
    expect(said('invalid_state', 'None …', [{ path: 'refusal/CLOSED/SO-1', message: 'x' }, { path: 'refusal/SAME_AS_FACTS/SO-2', message: 'x' }])).toContain(`SO-1: ${STEP_SET_REFUSAL_WORDS.CLOSED.it} SO-2: ${STEP_SET_REFUSAL_WORDS.SAME_AS_FACTS.it}`)
    expect(said('conflict', 'The rule said no.', [{ path: 'refusal/DATABASE_RULE', message: 'x' }])).toContain('The rule said no.')
    expect(failedWordsOf(new Error('x'), 'stepByHand.undoFailed', 'en', t)).toContain(words['stepByHand.refusedOther'])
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
