import type { FactoryClient } from '../src/client'
import type { ProtoContext } from './_proto'
import { readFacts, writeOrder, type OrderSpec } from './30-orders'
import { checkPlan, makeWorkOrder, planScans, printOrder, takeCardCodes, writeScans, type PackBasket, type PackWorkOrder } from './40-floor'
import { release } from './50-shipping'

/**
 * 85-walk: what somebody needs who walks the floor's day to its end and presses everything on the way. Knee sliders for Seed Racing: no personal
 * protective equipment, so no certificate and no signed paper of the maker stands in the way.
 *
 *   SEED-SO-0110   ONE basket at Quality's gate, open to everybody who checks and releases (the pack's other one, order 0103, is of a restricted order):
 *                  the check, the signature with the PIN, the ten minutes it holds, the release
 *   SEED-SO-0113   its garments are made, checked and released, and ONE box waits to be packed (a shipment still DRAFT, nothing in it): scan the
 *                  basket, close the box
 *
 * The same writers as the pack's other orders (30-orders, 40-floor, 50-shipping), with a block of card codes of its own, so that a practice copy made
 * before takes these two as well. Found by their ids: a second run writes nothing, and what somebody pressed since stays.
 */

const ID = { id: true } as const
const BLOCK = { key: 'block:bundle:walk', count: 2, request: 'request:walk-floor' } as const

const ORDERS: readonly OrderSpec[] = [
  {
    id: '0110', number: 'SEED-SO-0110', party: 'C1', subject: 'Knee sliders for the check', status: 'IN_PRODUCTION', confirmedDaysAgo: 9, promiseIn: 5, printed: true, sentBy: 'bianca', people: ['sam'], pagesOf: 'walk',
    lines: [{ style: 'slider', palette: 'slider', sizes: { 'One size': 6 }, leather: null, price: 18, source: 'HAND' }],
  },
  {
    id: '0113', number: 'SEED-SO-0113', party: 'C1', subject: 'Knee sliders for the box', status: 'READY', confirmedDaysAgo: 17, promiseIn: 2, printed: true, sentBy: 'bianca', people: ['sam'], pagesOf: 'walk',
    lines: [{ style: 'slider', palette: 'slider', sizes: { 'One size': 4 }, leather: null, price: 18, source: 'HAND' }],
  },
]

const WORK_ORDERS: readonly PackWorkOrder[] = [
  // Petra designed and molded them on two mornings on which the pack's other baskets were not hers (40-floor WORK_ORDERS).
  { order: '0110', line: 1, style: 'style:slider', status: 'IN_PROGRESS', baskets: [{ p: 'B-WALK-1', label: 'Knee sliders · 6 pieces', place: { at: 'step', department: 5 }, doneAgo: [7200, 6000] }] },
  { order: '0113', line: 1, style: 'style:slider', status: 'COMPLETED', baskets: [{ p: 'B-WALK-2', label: 'Knee sliders · 4 pieces', place: { at: 'ready' } }] },
]

export async function run(ctx: ProtoContext): Promise<void> {
  const facts = await ctx.inTenant((client) => readFacts(ctx, client))
  const { sam, olivia } = facts.people
  for (const order of ORDERS) await ctx.inTenant((client) => writeOrder(ctx, client, facts, order), sam)
  await ctx.inTenant((client) => floor(ctx, client, sam))
  await ctx.inTenant((client) => release(ctx, client, { sam, olivia, inspector: ctx.base('worker:A1:lead') }, { order: '0113', lines: [{ seq: 1, style: 'slider', sizes: ['One size'] }] }), olivia)
  await ctx.inTenant((client) => box(ctx, client, sam), sam)
}

async function floor(ctx: ProtoContext, client: FactoryClient, samId: string): Promise<void> {
  const baskets = WORK_ORDERS.flatMap((workOrder) => workOrder.baskets)
  const codes = await takeCardCodes(ctx, client, BLOCK)
  const codeOf = (basket: PackBasket): string => {
    const code = codes[baskets.indexOf(basket)]
    if (!code) throw new Error(`85-walk: no card code for basket:${basket.p}`)
    return code
  }
  for (const spec of WORK_ORDERS) {
    const made = [{ spec, workOrder: await makeWorkOrder(ctx, client, spec, samId) }]
    const printed = await printOrder(ctx, client, spec.order, made, codeOf, samId)
    const plan = planScans(ctx, spec, made[0]!.workOrder, printed)
    checkPlan(plan, ctx.now)
    await writeScans(ctx, client, plan, made)
  }
}

/** The box as the office's "Plan the shipment" leaves it: DRAFT, its lines in no parcel yet. What a packer did since stays. */
async function box(ctx: ProtoContext, client: FactoryClient, samId: string): Promise<void> {
  const order = await client.salesOrder.findUniqueOrThrow({ where: { id: ctx.key('order:0113') }, select: { id: true, partyId: true, shipTo: true } })
  const cell = await client.workOrderSize.findUniqueOrThrow({ where: { id: ctx.key('wo:0113:1:cell:One size') }, select: { id: true, workOrderId: true, salesOrderLineId: true, size: true, quantity: true } })
  const at = ctx.ago({ hours: 3 })
  const stamp = { createdAt: at, updatedAt: at, createdById: samId }
  const { id: shipmentId } = await ctx.put(client, 'Shipment', 'ship:walk', (id) =>
    client.shipment.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, partyId: order.partyId, salesOrderId: order.id, number: 'SH-WALK', shipTo: order.shipTo!, transportBy: 'SENDER', ...stamp }, select: ID }),
  )
  await ctx.put(client, 'ShipmentLine', 'ship:walk:line:1', (id) =>
    client.shipmentLine.create({
      data: { id, siteId: ctx.siteA1, partyId: order.partyId, shipmentId, workOrderId: cell.workOrderId, workOrderSizeId: cell.id, salesOrderLineId: cell.salesOrderLineId!, size: cell.size, quantity: cell.quantity, ...stamp },
      select: ID,
    }),
  )
}
