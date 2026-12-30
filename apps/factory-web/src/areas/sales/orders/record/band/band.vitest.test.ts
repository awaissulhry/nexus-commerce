import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ORDER_LIFE, type OrderLife } from '@nexus/factory-domain/sales/order-life'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { BACK_KINDS, backPlaceOf } from '../../../../../lib/record-frame/back'
import { FRAME_NS } from '../../../../../lib/record-frame/model'
import { previousAddresses } from '../../../../../lib/record-frame/use-back'
import { abilitiesOf, bandStepOf, BAND_ACT_KINDS, closeInMenuOf, isBandAct } from '../../model'
import { order } from '../../_demo/fixtures'
import { ORDER_FLOW_NS } from '../flow-words'
import { BAND_TAGS, bandTagsOf, designerSendsOf, directShippedOf, lifeOfOrder, openProblemsOf, orderActOf, warehouseFactsOf, type LegFacts } from './model'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import type { Department } from '../../../../../lib/department/model'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { leadOf, type Baskets } from '../production/flow-now'
import { BandStateChip, bandChipOf } from './view/BandStateChip'

/**
 * owb-of5 step 1 — the order band (design plan § 5i "ONE frame"; prototype rec.js orderBand, office.js officeNext): each life → its ONE
 * act; in production → none; an act this reader may not do is not drawn (sales without production.print.start: no Print button);
 * the tags in the design's order; Back says where it goes (§ 5p point 2). Written, not run (Owner rule: checks at the end).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const ALL = { confirm: true, print: true, ship: true }
const leg = (state: LegFacts['state'], may: Partial<LegFacts['may']> = {}): LegFacts => ({ shipmentId: 'shipment-1', state, may: { arrived: true, sendOn: true, ...may } })

describe('owb-of5 step 1: each life → its ONE act', () => {
  it('Draft · Sent → Confirm · Confirmed → Print · Ready to ship → Ship · a leg on its way → It arrived · at our warehouse → Send on', () => {
    expect(orderActOf({ life: 'DRAFT', may: ALL })).toEqual({ act: 'CONFIRM' })
    expect(orderActOf({ life: 'SENT', may: ALL })).toEqual({ act: 'CONFIRM' })
    expect(orderActOf({ life: 'CONFIRMED', may: ALL })).toEqual({ act: 'PRINT' })
    expect(orderActOf({ life: 'READY_TO_SHIP', may: ALL })).toEqual({ act: 'SHIP' })
    expect(orderActOf({ life: 'SHIPPED', may: ALL, legs: [leg('ON_THE_WAY')] })).toEqual({ act: 'ARRIVED', shipmentId: 'shipment-1' })
    expect(orderActOf({ life: 'AT_OUR_WAREHOUSE', may: ALL, legs: [leg('AT_OUR_WAREHOUSE')] })).toEqual({ act: 'SEND_ON', shipmentId: 'shipment-1' })
  })

  it('in production → none; delivered and withdrawn → none; a Sent order that waits for the office yes keeps the yes door', () => {
    expect(orderActOf({ life: 'IN_PRODUCTION', may: ALL })).toBeNull()
    expect(orderActOf({ life: 'DELIVERED', may: ALL })).toBeNull()
    expect(orderActOf({ life: 'WITHDRAWN', may: ALL })).toBeNull()
    expect(orderActOf({ life: 'SENT', note: { kind: 'WAITS_FOR_APPROVAL' }, may: ALL })).toBeNull()
    // Every life is answered (a new life would fail here first).
    for (const life of ORDER_LIFE) expect(() => orderActOf({ life: life as OrderLife, may: ALL }), life).not.toThrow()
  })

  it('an act this reader may not do is not drawn: no Print without production.print.start, no Ship without a shipping right, no leg act without its may', () => {
    expect(orderActOf({ life: 'CONFIRMED', may: { confirm: true, ship: true } })).toBeNull()
    expect(orderActOf({ life: 'READY_TO_SHIP', may: { print: true } })).toBeNull()
    expect(orderActOf({ life: 'DRAFT', may: { print: true, ship: true } })).toBeNull()
    expect(orderActOf({ life: 'SHIPPED', may: ALL, legs: [leg('ON_THE_WAY', { arrived: false })] })).toBeNull()
    expect(orderActOf({ life: 'AT_OUR_WAREHOUSE', may: ALL, legs: [leg('AT_OUR_WAREHOUSE', { sendOn: false })] })).toBeNull()
  })

  it('the page: a confirmed order — sales WITH production.print.start gets Print and start the work…; without it, no main button', () => {
    const sales = abilitiesOf(['orders.view', 'orders.manage', 'workorders.view', 'production.print.start'])
    const salesWithout = abilitiesOf(['orders.view', 'orders.manage', 'workorders.view'])
    expect(bandStepOf(order('CONFIRMED'), sales, false)).toEqual({ kind: 'printStart', held: null })
    expect(bandStepOf(order('CONFIRMED'), salesWithout, false)).toEqual({ kind: null, held: null })
    // "Make work orders" is never the band's act any more (it stays in the ⋯ for production roles).
    expect(bandStepOf(order('CONFIRMED'), abilitiesOf(['orders.view', 'workorders.manage']), false).kind).not.toBe('makeWorkOrders')
  })

  it('the page: in production → no main button (not Change promise date…); ready with pieces ready → Ship…; read-only → none', () => {
    const owner = abilitiesOf(['orders.view', 'orders.manage', 'orders.close', 'shipping.manage', 'shipping.plan', 'production.print.start'])
    expect(bandStepOf(order('IN_PRODUCTION'), owner, false)).toEqual({ kind: null, held: null })
    const ready = order('READY')
    expect(bandStepOf({ ...ready, progress: { ...ready.progress, readyNow: 4 } }, owner, false).kind).toBe('ship')
    expect(bandStepOf({ ...ready, progress: { ...ready.progress, readyNow: 0, released: 0, shipped: 0 } }, owner, false).kind).toBeNull()
    expect(bandStepOf({ ...ready, progress: { ...ready.progress, readyNow: 4 } }, abilitiesOf(['orders.view', 'shipping.plan']), false).kind).toBe('ship')
    expect(bandStepOf(order('CONFIRMED'), owner, true)).toEqual({ kind: null, held: null })
  })

  it('the page: a shipped order with a leg at our warehouse → Send on (its shipment); on its way → It arrived', () => {
    const owner = abilitiesOf(['orders.view', 'orders.manage', 'orders.close', 'shipping.manage'])
    expect(bandStepOf(order('SHIPPED'), owner, false, [leg('AT_OUR_WAREHOUSE')])).toEqual({ kind: 'sendOn', held: null, shipmentId: 'shipment-1' })
    expect(bandStepOf(order('SHIPPED'), owner, false, [leg('ON_THE_WAY')])).toEqual({ kind: 'arrived', held: null, shipmentId: 'shipment-1' })
    expect(lifeOfOrder(order('SHIPPED'), [leg('AT_OUR_WAREHOUSE')]).life).toBe('AT_OUR_WAREHOUSE')
    expect(BAND_ACT_KINDS.every((kind) => isBandAct(kind))).toBe(true)
    expect(isBandAct('makeWorkOrders')).toBe(false)
  })
})

describe('owb-of5 step 1: the tags beside the ONE state chip', () => {
  it('in the design order; a fact not known draws nothing; Customer on hold only on a Draft or Sent order', () => {
    expect(bandTagsOf({ life: 'CONFIRMED' })).toEqual([])
    const all = bandTagsOf({ life: 'SENT', customerOnHold: true, design: 'WAITS', restricted: true, problems: 2, remake: true })
    expect(all.map((tag) => tag.kind)).toEqual([...BAND_TAGS])
    expect(all.find((tag) => tag.kind === 'PROBLEMS')).toEqual({ kind: 'PROBLEMS', tone: 'danger', key: 'tag.PROBLEMS', params: { count: 2 } })
    expect(bandTagsOf({ life: 'IN_PRODUCTION', customerOnHold: true }).map((tag) => tag.kind)).toEqual([])
    expect(bandTagsOf({ life: 'CONFIRMED', design: 'APPROVED' })[0]).toMatchObject({ key: 'tag.DESIGN_APPROVED', tone: 'success' })
    expect(openProblemsOf([{ status: 'OPEN' }, { status: 'ANSWERED' }, { status: 'OPEN' }])).toBe(2)
  })
})

describe('owb-of5 step 1: Back says where it goes (design § 5p point 2)', () => {
  const input = { prefix: '/w/demo', here: '/w/demo/sales/orders/order-1', customer: { id: 'party-1', name: 'Seed Racing' } }
  it('the customer page of this order → its name, on its tab; the list → Orders; the Design desk → Design desk', () => {
    expect(backPlaceOf(['http://localhost/w/demo/sales/customers/party-1?tab=work'], input)).toEqual({ href: '/w/demo/sales/customers/party-1?tab=work', kind: 'customer', name: 'Seed Racing' })
    expect(backPlaceOf(['/w/demo/sales/orders?rows=late'], input)).toEqual({ href: '/w/demo/sales/orders?rows=late', kind: 'orders' })
    expect(backPlaceOf(['/w/demo/home/design-desk'], input)).toMatchObject({ kind: 'designDesk' })
    expect(backPlaceOf(['/w/demo/sales/customers/party-9'], input)).toMatchObject({ kind: 'customers' })
  })
  it('a change of tab on this same page is not a step; outside this office or nothing before → null (the band keeps ‹ Orders)', () => {
    expect(backPlaceOf(['/w/demo/sales/orders/order-1?tab=lines', '/w/demo/warehouse/ready-to-ship'], input)).toMatchObject({ kind: 'readyToShip' })
    expect(backPlaceOf(['/p/orders'], input)).toBeNull()
    expect(backPlaceOf([], input)).toBeNull()
    expect(previousAddresses(null)).toEqual([])
    expect(previousAddresses({ currentEntry: { index: 2 }, entries: () => [{ url: '/a' }, { url: '/b' }, { url: '/c' }] })).toEqual(['/b', '/a'])
  })
})

describe('owb-of5 step 1: the page draws the band through the base parts, words in both languages', () => {
  it('ONE state chip on the life (StateChip), the picture slot, People, the act windows mounted once; the draft page too', () => {
    const view = read('../view/OrderRecordView.tsx') + read('../view/OrderWindows.tsx')
    // owr-a-f15 (W1): the band's chip is BandStateChip — the life chip, and in production the department of the basket furthest behind.
    // s3-steps, pin moved: while a step set by hand stands, its ONE chip takes that place (N16, pictures 01–03).
    expect(view).toContain('status: order.stepByHand ? <StepChip')
    expect(view).toContain(': <BandStateChip life={life} baskets={model.flow?.baskets ?? null} />')
    expect(view).not.toContain('status: <StateChip')
    expect(view).not.toContain('<Pill tone={STATUS_TONE[order.status]}>')
    expect(view).toContain('<BandPicture')
    expect(view).toContain('<BandPeople')
    expect(view.match(/<OrderActWindows /g)?.length).toBe(1)
    const draft = read('../../draft/view/OfficeDraftView.tsx')
    expect(draft).toContain("{f('act.confirm')}")
    expect(draft).toContain('status: <StateChip life={life.life} note={life.note} />')
  })
  it('every band word in English and Italian', () => {
    const keys = ['act.confirm', ...BAND_ACT_KINDS.map((kind) => `act.${kind}`), 'tag.CUSTOMER_ON_HOLD', 'tag.DESIGN_WAITS', 'tag.DESIGN_APPROVED', 'tag.DESIGN_CHANGE', 'tag.RESTRICTED', 'tag.PROBLEMS_one', 'tag.PROBLEMS_other', 'tag.REMAKE', 'people.button', 'people.count_one', 'people.count_other', 'people.window', 'back.designDesk']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
    // owr-b-56: Back's place words are ONE copy for every record band, in the record frame's catalogue (lib/record-frame/back-words.ts)
    for (const locale of LOCALES) for (const kind of BACK_KINDS) expect(CATALOGUE[locale][FRAME_NS]?.[`backTo.${kind}`], `${locale} backTo.${kind}`).toBeTruthy()
  })
})

describe('owr-a-f15 (W1; prototype ui.js:33-37 lifeChip0): the band chip of an order in production = its department', () => {
  const patch: Department = { no: 3, tone: 'pink', icon: 'layers', name: 'Patchwork & printing', shortName: 'Patch & print', id: 'd3' }
  const stitching: Department = { no: 4, tone: 'cyan', icon: 'needle', name: 'Stitching', shortName: 'Stitching', id: 'd4' }
  const basket = (id: string, dept: Department | null, done: number | null): NonNullable<Baskets>[number] => ({ card: { bundleId: id, progress: done === null ? null : { done, total: 6 } }, dept })
  const inProduction = lifeOfOrder(order('IN_PRODUCTION'))

  it('the ONE rule of the basket furthest behind (flow-now leadOf): the least share of steps done; none open → ready; not read or none → nothing', () => {
    expect(leadOf(null)).toBeNull()
    expect(leadOf([])).toBeNull()
    expect(leadOf([basket('B-1', null, 6), basket('B-2', null, 6)])).toEqual({ kind: 'ready' })
    expect(leadOf([basket('B-1', stitching, 4), basket('B-2', patch, 1), basket('B-3', null, 6)])).toEqual({ kind: 'dept', dept: patch })
    // a basket with no steps counted is the least far (0)
    expect(leadOf([basket('B-1', patch, 2), basket('B-2', stitching, null)])).toEqual({ kind: 'dept', dept: stitching })
  })

  it('in production: the department chip; every basket at Ready → Ready to ship; baskets not read or none → In production', () => {
    expect(inProduction).toEqual({ life: 'IN_PRODUCTION', note: null })
    expect(bandChipOf(inProduction, [basket('B-1', stitching, 4), basket('B-2', patch, 1)])).toEqual({ kind: 'dept', dept: patch })
    expect(bandChipOf(inProduction, [basket('B-1', null, 6)])).toEqual({ kind: 'life', life: 'IN_PRODUCTION', note: { kind: 'WAITS_FOR_RELEASE' } })
    expect(bandChipOf(inProduction, null)).toEqual({ kind: 'life', life: 'IN_PRODUCTION', note: null })
    expect(bandChipOf(inProduction, [])).toEqual({ kind: 'life', life: 'IN_PRODUCTION', note: null })
  })

  it("the lead's guard (owr-a-f15): a basket at an outside step is never ready — In production, never Ready to ship", () => {
    const outside = { ...basket('B-9', null, 3), outside: true }
    expect(leadOf([outside])).toBeNull()
    expect(leadOf([outside, basket('B-1', null, 6)])).toBeNull()
    expect(bandChipOf(inProduction, [outside, basket('B-1', null, 6)])).toEqual({ kind: 'life', life: 'IN_PRODUCTION', note: null })
    // a department basket still leads, the outside one beside it
    expect(bandChipOf(inProduction, [outside, basket('B-2', patch, 1)])).toEqual({ kind: 'dept', dept: patch })
  })

  it('any other life: today\'s life chip, unchanged, even with baskets read', () => {
    const baskets = [basket('B-1', patch, 1)]
    for (const life of ORDER_LIFE.filter((entry) => entry !== 'IN_PRODUCTION' && entry !== 'READY_TO_SHIP')) expect(bandChipOf({ life, note: null }, baskets), life).toEqual({ kind: 'life', life, note: null })
    // quality released it all: with a basket still at a step it is being packed, with none (or none read) it is ready to ship
    const ready = { life: 'READY_TO_SHIP', note: null } as const
    expect(bandChipOf(ready, baskets)).toEqual({ kind: 'life', life: 'READY_TO_SHIP', note: { kind: 'BEING_PACKED' } })
    expect(bandChipOf(ready, [basket('B-1', null, 6)])).toEqual({ kind: 'life', ...ready })
    expect(bandChipOf(ready, null)).toEqual({ kind: 'life', ...ready })
    const partly = lifeOfOrder(order('PARTLY_SHIPPED'))
    expect(bandChipOf(partly, baskets)).toEqual({ kind: 'life', life: 'SHIPPED', note: partly.note })
  })

  it('drawn: the department chip (number, SHORT name, long name as hint) · the READY chip · In production, in both languages', () => {
    const html = (locale: (typeof LOCALES)[number], baskets: Baskets) => renderToString(createElement(I18nProvider, { locale, messages: {} }, createElement(BandStateChip, { life: inProduction, baskets })))
    for (const locale of LOCALES) {
      const dept = html(locale, [basket('B-1', stitching, 4), basket('B-2', patch, 1)])
      expect(dept, locale).toContain('data-dept="3"')
      expect(dept, locale).toContain('Patch &amp; print')
      expect(dept, locale).toContain('title="Patchwork &amp; printing"')
      expect(dept, locale).not.toContain('data-life=')
      expect(html(locale, [basket('B-1', null, 6)]), locale).toContain('data-life="IN_PRODUCTION"')
      expect(html(locale, null), locale).toContain('data-life="IN_PRODUCTION"')
    }
    expect(html('en', [basket('B-1', null, 6)])).toContain('Waits for the quality release')
    expect(html('it', [basket('B-1', null, 6)])).toContain('Attende il rilascio della qualità')
    expect(html('en', null)).toContain('In production')
  })
})

// ---- owr-buildc-f5 (OFFICE-ORDERS rows 11, 12, 15) ----
describe('owr-buildc-f5 row 12 (P office.js:71 + ship.js:120 deliver): shipped in full → "The carrier says: delivered" for shipping.manage', () => {
  const manager = abilitiesOf(['orders.view', 'orders.manage', 'orders.close', 'shipping.manage'])
  const sales = abilitiesOf(['orders.view', 'orders.manage', 'orders.close'])
  const shipped = order('SHIPPED')
  const left = shipped.chain.shipments.find((entry) => entry.status === 'SHIPPED')?.id ?? ''
  it('orderActOf: a shipment that left and the right → DELIVER on it; no right, none left, partly shipped, a leg on its way → none', () => {
    expect(orderActOf({ life: 'SHIPPED', may: { deliver: true }, delivers: 'shipment-9' })).toEqual({ act: 'DELIVER', shipmentId: 'shipment-9' })
    expect(orderActOf({ life: 'SHIPPED', may: { deliver: false }, delivers: 'shipment-9' })).toBeNull()
    expect(orderActOf({ life: 'SHIPPED', may: { deliver: true }, delivers: null })).toBeNull()
    expect(orderActOf({ life: 'SHIPPED', note: { kind: 'PARTLY_SHIPPED', shipped: 4, total: 14 }, may: { deliver: true }, delivers: 'shipment-9' })).toBeNull()
    expect(orderActOf({ life: 'SHIPPED', note: { kind: 'PARTLY_SHIPPED', shipped: 4, total: 14 }, may: { deliver: true, ship: true }, delivers: 'shipment-9' })).toEqual({ act: 'SHIP' })
    // A leg on its way that this reader may not mark arrived: never "delivered" (P: its act is the warehouse's It arrived).
    expect(orderActOf({ life: 'SHIPPED', may: { deliver: true }, delivers: 'shipment-9', legs: [leg('ON_THE_WAY', { arrived: false })] })).toBeNull()
  })
  it('directShippedOf: the first shipment that left (SHIPPED), never a leg to our warehouse; legs not read → none', () => {
    expect(directShippedOf(shipped.chain.shipments, [])).toBe(left)
    expect(left).not.toBe('')
    expect(directShippedOf(shipped.chain.shipments, null)).toBeNull()
    expect(directShippedOf(shipped.chain.shipments, [{ shipmentId: left, state: 'SENT_ON', may: { arrived: false, sendOn: false } }])).toBeNull()
    expect(directShippedOf([{ id: 's-1', status: 'DELIVERED' }, { id: 's-2', status: 'CANCELLED' }], [])).toBeNull()
  })
  it('the page: shipping.manage gets it on the shipment that left, Close order… then in the ⋯; without the right, Close order… stays the step', () => {
    const step = bandStepOf(shipped, manager, false, [])
    expect(step).toEqual({ kind: 'deliver', held: null, shipmentId: left })
    expect(closeInMenuOf(shipped, step)).toBe(true)
    expect(bandStepOf(shipped, sales, false, []).kind).toBe('close')
    // Legs not read (a design case): today's Close order….
    expect(bandStepOf(shipped, manager, false).kind).toBe('close')
    // Partly shipped stays Ship… / none; delivered stays none.
    expect(bandStepOf(order('DELIVERED'), manager, false, [])).toEqual({ kind: null, held: null })
  })
  it(`drawn: the design's plain button with its checks icon, ONE press through the shipment window's Mark delivered, its words in both languages`, () => {
    const view = read('../view/OrderRecordView.tsx') + read('../view/OrderWindows.tsx')
    expect(view).toContain("variant={step.kind === 'deliver' || (step.kind === 'printStart' && !printIsNext(model.beforePrint)) ? 'secondary' : 'primary'}")
    expect(view).toContain('deliver: CheckCheck')
    expect(view).toContain("onMarkDelivered: () => actions?.shipmentsTab?.onAct?.(step.shipmentId as string, 'delivered')")
    expect(view).toContain("{model.tab !== 'shipments' ? (model.shipmentDoor ?? null) : null}")
    const windows = read('./ActWindows.tsx')
    expect(windows).toContain("<ShipmentWindow open={open === 'deliver'} shipmentId={deliver.shipmentId} deliverAtOnce")
    expect(CATALOGUE.en[ORDER_FLOW_NS]?.['act.deliver']).toBe('The carrier says: delivered')
    expect(CATALOGUE.it[ORDER_FLOW_NS]?.['act.deliver']).toBe('Il corriere dice: consegnato')
  })
})

describe(`owr-buildc-f5 row 11 (P office.js:62 officeNext): the designer's band act "Send the design for approval"`, () => {
  const design = (state: 'HELP' | 'WAITS' | 'APPROVED' | 'CHANGE' | null, may = true) => ({ state, may })
  it('the designer who may send, while the design is with them (HELP) or the customer asked a change (CHANGE)', () => {
    expect(designerSendsOf({ viewOwn: true }, design('HELP'))).toBe(true)
    expect(designerSendsOf({ viewOwn: true }, design('CHANGE'))).toBe(true)
    for (const state of ['WAITS', 'APPROVED', null] as const) expect(designerSendsOf({ viewOwn: true }, design(state)), String(state)).toBe(false)
    expect(designerSendsOf({ viewOwn: true }, design('HELP', false))).toBe(false)
    // Not the designer (sales sends it from Changes › Agreement): the band keeps its own step.
    expect(designerSendsOf({ viewOwn: false }, design('HELP'))).toBe(false)
    expect(designerSendsOf({}, design('CHANGE'))).toBe(false)
    expect(designerSendsOf({ viewOwn: true }, null)).toBe(false)
  })
  it(`drawn as the band's primary with the send icon and the ONE send (use-order-flow onSendDesign), held while it sends`, () => {
    const view = read('../view/OrderRecordView.tsx')
    expect(view).toContain('const designerSends = designerSendsOf(model.can, design)')
    expect(view).toContain('if (designerSends) return actions?.flow?.onSendDesign?.()')
    expect(view).toContain("<Send size={14} aria-hidden /> {f(designSendKey(model.flow?.design.toOffice))}")
  })
})

describe('owr-buildc-f5 row 15 (P rec.js:141 nextBox, :102): what the next box reads of the legs', () => {
  it('a leg on its way → it travels to our warehouse; at our warehouse → its label and its place; none → nothing', () => {
    expect(warehouseFactsOf(null)).toEqual({ toWarehouse: false, here: null })
    expect(warehouseFactsOf([leg('ON_THE_WAY')])).toEqual({ toWarehouse: true, here: null })
    expect(warehouseFactsOf([{ ...leg('AT_OUR_WAREHOUSE'), label: false, place: 'North warehouse' }])).toEqual({ toWarehouse: false, here: { label: false, place: 'North warehouse' } })
    expect(warehouseFactsOf([{ ...leg('AT_OUR_WAREHOUSE'), label: true }])).toEqual({ toWarehouse: false, here: { label: true, place: null } })
    // An older leg answer (no label read): not known.
    expect(warehouseFactsOf([leg('AT_OUR_WAREHOUSE')]).here).toEqual({ label: null, place: null })
  })
})
