import type { FactoryClient } from '@nexus/factory-db'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { basketWordsOf } from '@nexus/factory-domain/production/baskets/label'
import { askTo, isFloorAskCode, type FloorAskCode } from '@nexus/factory-domain/production/baskets/signals'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandTx } from '../../../core/command'
import { basketNameOfCode } from '../baskets/name'
import { designersOn, type DesignerOn } from './designer-asks'
import { asksRoutedTo } from './routing'

/**
 * The workers' questions to the designer that wait, and for WHOM: the designers on the order, else the office (./designer-asks.ts rings the same
 * people's bell). Read by Today (insights/sources/floor-asks.ts) and by what waits on an order (sales/orders/waits.ts), so the row on Today, the
 * number on the order and the bell always say the same. A question the customer has is not here, nor one that somebody of the office took.
 * No worker is named.
 */

export interface WaitingAsk {
  readonly callId: string
  readonly orderId: string
  readonly code: FloorAskCode
  /** The worker's own words; null: only the button they pressed. */
  readonly said: string | null
  readonly since: Date
  /** The basket, as people say it: its name, then what it is ("B-0001J2 · Race suit"). */
  readonly about: string
  /** The designers on the order; none: it waits for the office. */
  readonly designers: readonly DesignerOn[]
}

/** The open ones (of these orders, or of every order the caller's client reads), the oldest first. */
export async function asksWaiting(db: FactoryClient | CommandTx, input: { readonly orderIds?: readonly string[]; readonly take: number; readonly now: Date }): Promise<WaitingAsk[]> {
  if (input.orderIds?.length === 0) return []
  const calls = await db.helpCall.findMany({
    where: {
      AND: [
        { status: { in: [...OPEN_CALL_STATUSES] }, customerAskedAt: null },
        { bundle: { is: { workOrderSize: { salesOrderLine: { is: input.orderIds ? { orderId: { in: [...input.orderIds] } } : {} } } } } },
        asksRoutedTo('DESIGNER'),
      ],
    },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    take: input.take,
    select: { id: true, status: true, sentAt: true, note: true, askTo: true, type: { select: { code: true } }, bundle: { select: { code: true, part: true, quantity: true, workOrderSize: { select: { salesOrderLine: { select: { orderId: true, style: { select: { name: true } }, order: { select: { companyId: true } } } } } } } } },
  })
  const asks = calls.flatMap((call) => {
    const line = call.bundle?.workOrderSize.salesOrderLine
    const code = call.type.code
    return call.bundle && line && isFloorAskCode(code) && askTo(code, call.askTo) === 'DESIGNER' ? [{ call, bundle: call.bundle, line, code }] : []
  })
  if (asks.length === 0) return []
  const on = await designersOn(db, [...new Map(asks.map(({ line }) => [line.orderId, { id: line.orderId, companyId: line.order.companyId }])).values()], input.now)
  return asks.flatMap(({ call, bundle, line, code }) => {
    const designers = on.get(line.orderId) ?? []
    if (designers.length === 0 && call.status === 'ON_THE_WAY') return []
    const what = basketWordsOf({ styleName: line.style.name, part: bundle.part, quantity: bundle.quantity, smallParts: false }).label
    return [{ callId: call.id, orderId: line.orderId, code, said: call.note, since: call.sentAt, about: [basketNameOfCode(bundle.code), what].filter(Boolean).join(' · '), designers }]
  })
}

/** Whether this person is the one it waits for: a designer on the order; with none on it, who may put one on it (and answers it themself). */
export const waitsForPerson = (person: { readonly id: string; readonly actor: Actor }, ask: Pick<WaitingAsk, 'designers'>, order: { readonly companyId: string; readonly partyId: string }): boolean =>
  ask.designers.length > 0 ? ask.designers.some((designer) => designer.id === person.id) : can(person.actor, ORDERS_MANAGE, { companyId: order.companyId, partyId: order.partyId })
