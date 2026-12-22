import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { actsCanOf, rowActsOf } from '../../../../../../lib/production/work-order-acts/model'
import { abilitiesOf, recordTabs } from '../../../model'
import { ORDER_FLOW_NS } from '../../flow-words'
import { shownActsOf } from '../../production/work'
import { BasketRows, basketStateKeyOf } from './FlowProduction'
import { howFarOf } from '../../production/flow-now'

/**
 * owb-of6 step 1 — the Production tab re-faced (design plan § 5k): sales draws no Move and no hold door; the four parts other sessions
 * fill stay mounted once each in the design's order; the Baskets rows read S5's board ("Step k of n", late) and until then today's
 * work orders (L8); Rush, Print again…, Place the scan code…; the designer has the tab only with "Allow production". Written, not run.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, node))
const SALES = ['orders.view', 'orders.manage', 'workorders.view', 'production.print.start', 'shipping.plan']

describe('owb-of6 step 1: sales draws no Move and no hold door', () => {
  it('a work order row offers sales Hold… held for its right, and the section draws only the doors the reader may use', () => {
    const row = { id: 'wo-1', number: 'WO-0001', status: 'RELEASED', held: false, rush: false, due: null, sharedWithOtherCustomers: false, version: 1, rights: { manage: false, hold: false, release: false, why: null } }
    const offer = rowActsOf(row as unknown as Parameters<typeof rowActsOf>[0], actsCanOf(SALES))
    const shown = shownActsOf(offer)
    expect(shown.acts).not.toContain('hold')
    expect(shown.acts).not.toContain('lift')
    expect(shown.inline).toBe(false)
    expect(read('./WorkOrdersSection.tsx')).toContain('shownActsOf(')
  })
  it('the words are the design\'s: Put on hold… (the reason stays required, L1), Lift the hold…, the section is Baskets', () => {
    expect(CATALOGUE.en.orders?.['wo.act.hold']).toBe('Put on hold…')
    expect(CATALOGUE.en.orders?.['wo.act.lift']).toBe('Lift the hold…')
    expect(CATALOGUE.en.orders?.['productionTab.wo.title']).toBe('Baskets')
  })
})

describe('owb-of6 step 1: the four parts still mounted once each, in the design order', () => {
  it('the real page: where each basket is · problems | the team and who had it · plan and material folded — each part once', () => {
    const tab = read('../ProductionTab.tsx')
    const real = tab.slice(tab.indexOf('{model.flow ? ('), tab.indexOf(') : ('))
    const at = ['<NowSection ', '<WorkOrdersSection ', '<ProblemsSection ', '<OrderTeamPart ', '<WhoHadItPart ', '<PlanFold>', '<DatesSection ', '<MaterialsSection '].map((part) => real.indexOf(part))
    expect(at.every((place) => place > -1)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    for (const name of ['FromTheFloorPart', 'OrderStructurePart', 'OrderTeamPart', 'RouteOfEachLinePart', 'WhoHadItPart']) expect(real.match(new RegExp(`<${name} `, 'g'))?.length, name).toBe(1)
  })
})

describe('owb-of6 step 1: the Baskets rows (S5\'s board read, L8)', () => {
  const dept = { no: 3, tone: 'pink' as const, icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'dept-3' }
  // owr-s2-4 step 4 (O11, M-3; pins moved): the rows are the design's TABLE — Basket · Piece · Where it is · How far · Worker · Open — and
  // "Step k of n" names the step the basket is AT (S5's `done` counts the steps done: 2 done → Step 3 of 6), as the prototype's progB.
  it('one row per basket: its code, where, its state, "Step k of n"; the ready ones say Ready to ship', () => {
    // owr-ord-fin1 (pin moved): + who may move ("Move or give…") and the window's opener.
    const drawn = html(createElement(BasketRows, { baskets: [{ card: { bundleId: 'b-1', code: 'BN-0001', state: 'WORKING', progress: { done: 2, total: 6 }, late: { days: 2 }, worker: null }, dept }, { card: { bundleId: 'b-2', code: 'BN-0002', state: 'READY', progress: null, late: null }, dept: null }], mayMove: false, onOpen: () => undefined }))
    expect(drawn).toContain('BN-0001')
    expect(drawn).toContain('Step 3 of 6')
    for (const head of ['Basket', 'Piece', 'Where it is', 'How far', 'Worker']) expect(drawn).toContain(`>${head}<`)
    expect(drawn).toContain('fw-flow-btable')
    // owr-a-f8b (pin moved; row 29, P rec.js:452): no "Late · n days" on a row — the basket's late warning is in "From the floor"
    expect(drawn).not.toContain('Late · 2 days')
    expect(drawn).toContain('Working')
    expect(drawn).toContain('Ready to ship')
    expect(howFarOf({ progress: { done: 9, total: 6 }, state: 'WORKING' }, false)).toEqual({ pct: 100, words: { kind: 'done', n: 6 } })
    expect(howFarOf({ progress: { done: 2, total: 6 }, state: 'WORKING' }, false)).toEqual({ pct: 33, words: { kind: 'step', k: 3, n: 6 } })
    expect(howFarOf({ progress: null, state: 'WAITING' }, false)).toEqual({ pct: null, words: null })
    expect(basketStateKeyOf('paused')).toBe('baskets.state.PAUSED')
    expect(basketStateKeyOf('SOMETHING')).toBeNull()
  })
  it('the section switches to them only once the read answers; until then today\'s work-order rows', () => {
    const section = read('./WorkOrdersSection.tsx')
    // owr-ord-fin1 (pin moved; P/rec.js:450-453): a row opens the office basket window, not the work order's page.
    // owr-s5-f3 (pin moved; row 19): + `shipped` — an order that went out whole says Shipped on its ready baskets
    // owr-a-f15b (pin moved; F15 W10, P rec.js:43 pieceName): + `pieceOf` — a basket's Piece is its order line's name ("Race suit 1")
    // owr-a-f8b (pin moved; row 29, P ui.js:15 basketPic): + `pictureOf` — the line's garment picture; a row opens the TAB's basket window
    expect(section).toContain('else if (model.flow?.baskets && model.flow.baskets.length > 0) body = <BasketRows baskets={model.flow.baskets} mayMove={!!model.can.moveBaskets} onOpen={(card) => setBasket(card.bundleId)} shipped={SHIPPED_WHOLE.includes(order.status)} pieceOf={pieceOf} pictureOf={pictureOf} />')
    expect(section).toContain('const setBasket = useContext(BasketWindowContext)')
    // owr-s2-4 (M-3): no basket yet: the answer says it, never "0 work orders · 0 pieces"
    expect(section).toContain('else if (model.flow?.baskets) body = null')
    expect(section.indexOf('<BasketRows')).toBeLessThan(section.indexOf('body = <Rows order={order}'))
  })
})

describe('owb-of6 step 1: Rush, Print again…, Place the scan code…, Restrict; the designer\'s tab', () => {
  it('each door is drawn only for who may: Rush where Set priority… acts, Print again for production.print.start, the code for print.start or the designer', () => {
    expect(read('./NowSection.tsx')).toContain("priorityItem && !priorityItem.disabled && stateNow !== 'after' ? <RushButton")
    expect(read('./WorkOrdersSection.tsx')).toContain('const printAgain = model.can.printStart &&')
    expect(read('./MakeToSection.tsx')).toContain('const mayPlace = (!!model.can.printStart || !!model.can.viewOwn)')
    // owr-s2-16 (pin moved; design rec.js:461): Restrict is a head button of Problems & holds, with Put on hold… before it.
    const problems = read('./ProblemsSection.tsx')
    expect(problems).toContain('model.flow && model.flow.restrict.may && !readOnly && !isFinal(order) ? <RestrictDoor key="restrict" short')
    expect(problems).toContain('buttons={flow ? [...(holdDoor ? [holdDoor] : []), ...(restrictDoor ? [restrictDoor] : [])] : undefined}')
  })
  it('the designer (orders.view.own) has no Money and no Shipments tab, and Production only with "Allow production"', () => {
    const designer = abilitiesOf(['orders.view.own', 'files.read', 'threads.read'])
    expect(recordTabs(designer)).toEqual(['overview', 'lines', 'changes', 'files'])
    expect(recordTabs(abilitiesOf(['orders.view.own', 'workorders.view']))).toEqual(['overview', 'lines', 'production', 'changes', 'files'])
    expect(recordTabs(abilitiesOf(SALES))).toEqual(['overview', 'lines', 'production', 'changes', 'money', 'shipments', 'files'])
  })
  it('every new word in English and Italian', () => {
    // owr-a-f8b (pin moved): baskets.late_* left with the row's late tag (P has none)
    const keys = ['production.rush', 'production.printAgain', 'production.placeCode', 'baskets.label', 'baskets.ready', 'baskets.step', 'baskets.byHand', 'baskets.state.WORKING', 'baskets.state.PAUSED', 'baskets.state.WAITING', 'baskets.state.READY']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
