import { describe, expect, it } from 'vitest'
import { customerNoticeHandler } from '../../../../modules/shipping/notices/handler'
import { takenBackNoticeHandler } from '../../../../modules/shipping/notices/taken-back'
import { shipDocumentsHandler } from '../../../../modules/shipping/documents/handler'
import { trackingLinkHandler } from '../../../../modules/shipping/tracking-link/handler'
import { paymentNoticeHandler } from '../../../../modules/receivables/notices/customer'
import { partnerNotificationsHandler } from '../fan-out'
import { RECORD_RULES } from './records'
import { REQUEST_NEWS_RULES } from './requests'
import type { PartnerRuleContext } from './types'

/**
 * No news of what was undone: an act with an Undo waits 12 seconds on the server, then its rule reads the record again. The database reads
 * are stand-ins (a small audit list answered as the rule asks for it); the real ones: order-news.pg. Made-up records.
 */
const ID = { order: '01900000-0000-7000-8000-000000000011', party: '01900000-0000-7000-8000-000000000012', company: '01900000-0000-7000-8000-000000000013', shipment: '01900000-0000-7000-8000-000000000014' }
const at = '2026-12-22T09:00:00.000Z'
const later = (ms: number): string => new Date(Date.parse(at) + ms).toISOString()

interface Move {
  readonly at: string
  readonly from: string | null
  readonly to: string
}
interface World {
  readonly status: string
  /** The order's audit rows that carry a status, oldest first (its making: from null). */
  readonly moves?: readonly Move[]
  /** What its customer was told so far, the newest last. */
  readonly told?: readonly string[]
  readonly shipment?: { readonly status: string; readonly shippedAt: Date | null }
}

/** Answers the three audit questions of the rules: the newest yes, and the first row that names the wait. */
const auditOf = (moves: readonly Move[]) => ({
  findFirst: async (query: { where: { OR?: unknown }; select: { at?: boolean } }) => {
    if (query.where.OR) {
      const first = moves.find((move) => move.to === 'PENDING_APPROVAL' || move.from === 'PENDING_APPROVAL')
      return first ? { before: first.from === null ? null : { status: first.from } } : null
    }
    const yes = [...moves].reverse().find((move) => move.from === 'PENDING_APPROVAL' && move.to === 'CONFIRMED')
    return yes ? { at: new Date(yes.at) } : null
  },
})

async function told(type: string, occurredAt: string, payload: object, world: World): Promise<string[]> {
  const tx = {
    salesOrder: { findUnique: async () => ({ id: ID.order, number: 'SEED-SO-1', companyId: ID.company, partyId: ID.party, status: world.status, customerSeq: 12 }) },
    shipment: { findUnique: async () => (world.shipment ? { id: ID.shipment, companyId: ID.company, partyId: ID.party, ...world.shipment, salesOrder: { id: ID.order, customerSeq: 12 } } : null) },
    salesOrderLine: { findMany: async () => [] },
    // No order of a return: one that is for a return says so in its own words (somebody-is-told.pg).
    returnAuthorisation: { findFirst: async () => null },
    auditLog: auditOf(world.moves ?? []),
    notification: { findFirst: async () => (world.told?.length ? { messageKey: world.told.at(-1) } : null) },
  }
  const context = { tx, event: { type, occurredAt } } as unknown as PartnerRuleContext
  const drafts = await Promise.all(RECORD_RULES.filter((rule) => rule.events.includes(type)).map((rule) => rule.drafts(context, payload)))
  return drafts.flat().map((draft) => draft.messageKey)
}
const created = (world: World, occurredAt = at) => told('sales_order.created', occurredAt, { orderId: ID.order, number: 'SEED-SO-1', quoteId: null, versionId: null, partyId: ID.party, depositRequestIds: [] }, world)
const moved = (from: string, to: string, world: World, occurredAt = at) => told('sales_order.status_changed', occurredAt, { orderId: ID.order, number: 'SEED-SO-1', from, to, by: 'person', partyId: ID.party }, world)
const left = (world: World, occurredAt = at) => told('shipment.status_changed', occurredAt, { shipmentId: ID.shipment, number: 'SEED-SH-1', from: 'PACKED', to: 'SHIPPED', partyId: ID.party }, world)

const MADE_CONFIRMED: Move = { at, from: null, to: 'CONFIRMED' }
const MADE_WAITING: Move = { at, from: null, to: 'PENDING_APPROVAL' }
const yes = (ms: number): Move => ({ at: later(ms), from: 'PENDING_APPROVAL', to: 'CONFIRMED' })
const back = (ms: number): Move => ({ at: later(ms), from: 'CONFIRMED', to: 'PENDING_APPROVAL' })

describe('an order confirmed, then its yes taken back', () => {
  it('stands: told once, as before', async () => {
    expect(await created({ status: 'CONFIRMED', moves: [MADE_CONFIRMED] })).toEqual(['portal.order.confirmed'])
    expect(await moved('PENDING_APPROVAL', 'CONFIRMED', { status: 'CONFIRMED', moves: [MADE_WAITING, yes(0)] })).toEqual(['portal.order.confirmed'])
    // Work went on meanwhile: it was confirmed.
    expect(await created({ status: 'IN_PRODUCTION', moves: [MADE_CONFIRMED] })).toEqual(['portal.order.confirmed'])
  })
  it('taken back before the notice was made: the customer hears nothing, neither "confirmed" nor "waiting again"', async () => {
    const world: World = { status: 'PENDING_APPROVAL', moves: [MADE_CONFIRMED, back(5_000)] }
    expect(await created(world)).toEqual([])
    expect(await moved('CONFIRMED', 'PENDING_APPROVAL', world, later(5_000))).toEqual([])
    const waited: World = { status: 'PENDING_APPROVAL', moves: [{ ...MADE_WAITING, at: later(-60_000) }, yes(0), back(5_000)], told: ['portal.order.received'] }
    expect(await moved('PENDING_APPROVAL', 'CONFIRMED', waited)).toEqual([])
    expect(await moved('CONFIRMED', 'PENDING_APPROVAL', { ...waited, told: [] }, later(5_000))).toEqual([])
  })
  it('taken back and given again inside the wait: "confirmed" once, from the later yes', async () => {
    const world: World = { status: 'CONFIRMED', moves: [MADE_CONFIRMED, back(3_000), yes(6_000)] }
    expect(await created(world)).toEqual([])
    expect(await moved('CONFIRMED', 'PENDING_APPROVAL', world, later(3_000))).toEqual([])
    expect(await moved('PENDING_APPROVAL', 'CONFIRMED', world, later(6_000))).toEqual(['portal.order.confirmed'])
  })
  it('taken back later: a customer who was told it is confirmed hears that it waits again, once', async () => {
    const world: World = { status: 'PENDING_APPROVAL', moves: [MADE_CONFIRMED, back(3_600_000)], told: ['portal.order.confirmed'] }
    expect(await moved('CONFIRMED', 'PENDING_APPROVAL', world, later(3_600_000))).toEqual(['portal.order.waiting_again'])
    expect(await moved('CONFIRMED', 'PENDING_APPROVAL', { ...world, told: ['portal.order.confirmed', 'portal.order.waiting_again'] }, later(3_600_000))).toEqual([])
    // Confirmed again before this one was made: nothing about the wait.
    expect(await moved('CONFIRMED', 'PENDING_APPROVAL', { ...world, status: 'CONFIRMED' }, later(3_600_000))).toEqual([])
  })
  it('cancelled before the notice was made: never "confirmed"; made waiting for our yes: received, as before', async () => {
    expect(await created({ status: 'CANCELLED', moves: [MADE_CONFIRMED] })).toEqual([])
    expect(await created({ status: 'PENDING_APPROVAL', moves: [MADE_WAITING] })).toEqual(['portal.order.received'])
    expect(await created({ status: 'CONFIRMED', moves: [MADE_WAITING, yes(4_000)] })).toEqual(['portal.order.received'])
  })
})

describe('a cancel, or a no, taken back', () => {
  it('a cancel the customer was told of: "it goes on", once; one nobody told them of says nothing', async () => {
    expect(await moved('CANCELLED', 'CONFIRMED', { status: 'CONFIRMED', told: ['portal.order.confirmed', 'portal.order.cancel_accepted'] })).toEqual(['portal.order.goes_on'])
    expect(await moved('CANCELLED', 'IN_PRODUCTION', { status: 'IN_PRODUCTION', told: ['portal.order.goes_on'] })).toEqual([])
    expect(await moved('CANCELLED', 'CONFIRMED', { status: 'CONFIRMED', told: ['portal.order.confirmed'] })).toEqual([])
    // Cancelled once more meanwhile.
    expect(await moved('CANCELLED', 'CONFIRMED', { status: 'CANCELLED', told: ['portal.order.cancel_accepted'] })).toEqual([])
  })
  it('a no: silent when it was taken back in time; told of it, the customer hears that we look again', async () => {
    const news = async (type: string, world: { status: string; decidedAt?: Date | null; told?: string | null }): Promise<string[]> => {
      const tx = {
        portalOrderRequest: { findUnique: async () => ({ id: ID.order, customerRef: null, companyId: ID.company, partyId: ID.party, status: world.status, decidedAt: world.decidedAt ?? null, customerSeq: 7 }) },
        notification: { findFirst: async () => (world.told ? { messageKey: world.told } : null) },
      }
      const context = { tx, event: { type, occurredAt: at } } as unknown as PartnerRuleContext
      const payload = { requestId: ID.order, number: 'SEED-RQ-1', partyId: ID.party }
      return (await Promise.all(REQUEST_NEWS_RULES.filter((rule) => rule.events.includes(type)).map((rule) => rule.drafts(context, payload)))).flat().map((draft) => draft.messageKey)
    }
    expect(await news('portal_order_request.refused', { status: 'REFUSED', decidedAt: new Date(at) })).toEqual(['portal.order_request.refused'])
    expect(await news('portal_order_request.refused', { status: 'SENT' })).toEqual([])
    expect(await news('portal_order_request.refused', { status: 'REFUSED', decidedAt: new Date(later(6_000)) })).toEqual([])
    expect(await news('portal_order_request.open_again', { status: 'SENT', told: 'portal.order_request.refused' })).toEqual(['portal.order_request.open_again'])
    expect(await news('portal_order_request.open_again', { status: 'SENT' })).toEqual([])
    expect(await news('portal_order_request.open_again', { status: 'ACCEPTED', told: 'portal.order_request.refused' })).toEqual([])
  })
})

describe('a shipment that left, then packed again', () => {
  it('told while it is out; taken back: silent; shipped once more: told by the second leaving only', async () => {
    expect(await left({ status: 'SHIPPED', shipment: { status: 'SHIPPED', shippedAt: new Date(at) } })).toEqual(['portal.shipment.shipped'])
    expect(await left({ status: 'READY', shipment: { status: 'PACKED', shippedAt: null } })).toEqual([])
    const again = { status: 'SHIPPED', shipment: { status: 'SHIPPED', shippedAt: new Date(later(7_000)) } }
    expect(await left(again)).toEqual([])
    expect(await left(again, later(7_000))).toEqual(['portal.shipment.shipped'])
  })
})

describe('a shipment taken back later', () => {
  const taken = (world: World) => told('shipment.status_changed', later(3_600_000), { shipmentId: ID.shipment, number: 'SEED-SH-1', from: 'SHIPPED', to: 'PACKED', partyId: ID.party }, world)
  const packed = { status: 'PACKED', shippedAt: null }
  it('who was told that it left hears that it did not, once; who was told nothing hears nothing', async () => {
    expect(await taken({ status: 'READY', shipment: packed, told: ['portal.shipment.shipped'] })).toEqual(['portal.shipment.not_left'])
    expect(await taken({ status: 'READY', shipment: packed, told: ['portal.shipment.shipped', 'portal.shipment.not_left'] })).toEqual([])
    expect(await taken({ status: 'READY', shipment: packed })).toEqual([])
    // Left again meanwhile: the second leaving tells it.
    expect(await taken({ status: 'SHIPPED', shipment: { status: 'SHIPPED', shippedAt: new Date(later(3_700_000)) }, told: ['portal.shipment.shipped'] })).toEqual([])
  })
})

describe('every handler that tells somebody outside waits the Undo\'s seconds', () => {
  const event = (type: string) => ({ type, occurredAt: at, payload: {} }) as never
  it('the portal\'s notices, the shipping notice, the tracking link, the shipping papers, the payment received', () => {
    const portal = partnerNotificationsHandler({ cookieSecret: () => 'unused: no event is handled here' })
    for (const type of ['sales_order.created', 'sales_order.status_changed', 'shipment.status_changed', 'portal_order_request.refused']) expect(portal.delayMs!(event(type), new Date(at)), type).toBe(12_000)
    expect(portal.delayMs!(event('thread.message_posted'), new Date(at))).toBe(0)
    for (const handler of [customerNoticeHandler(), takenBackNoticeHandler(), trackingLinkHandler(), shipDocumentsHandler()]) expect(handler.delayMs!(event('shipment.status_changed'), new Date(later(2_000))), handler.name).toBe(10_000)
    // The DDT replaced later is no leaving: its papers go at once.
    expect(shipDocumentsHandler().delayMs!(event('ddt.issued'), new Date(at))).toBe(0)
    expect(paymentNoticeHandler().delayMs!(event('payment.recorded'), new Date(at))).toBe(12_000)
  })
})
