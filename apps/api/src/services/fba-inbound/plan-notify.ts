/**
 * Easy send slice 7 — the bell for a Send-to-FBA plan: "You can close this window. The bell tells you when the price is
 * there." One notice per event, to the person who pressed, that opens the send.
 *
 *   WAITING_FOR_CHOICE  Amazon's price is ready; with a reason (`lastError`): nothing was booked, the send came back
 *   READY_TO_SHIP       the labels are ready to print
 *   FAILED              Amazon (or Nexus) stopped the send: the reason in its own words
 *   Amazon shows it shipped, Nexus did not mark it (the status poll's flag): once per send
 *
 * Not HELD: it goes round every few minutes and goes on by itself.
 *
 * Once per event: the runner writes the notice in the transaction of the status change (its compare-and-set), so a step
 * that runs again writes none. Who pressed: the booking's `confirmedBy`, else the actor on the holds "Get Amazon's price"
 * made (their stock movement; the plan's `createdBy` is who made the draft). A send Auto started has no such person: its
 * card on Today speaks. A person who is no active member any more is replaced by the owners.
 */
import type { Prisma } from '@prisma/client'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { MARKETPLACE_ID_TO_CODE } from '../../utils/marketplace-code.js'

/** `Notification.type`; the bell counts it (apps/web notifications/supplyBellModel.ts). */
export const FBA_SEND_NOTICE = 'fba-send'

type Words = { severity: 'info' | 'success' | 'warn'; title: string; body: string }
export type FbaSendNotice = Words & { status: string }

/** What the bell says when a plan enters `status`; null = nobody is told. `reason` = the `lastError` written with it. */
export function fbaSendNotice(status: string, reason: string | null): FbaSendNotice | null {
  if (status === 'WAITING_FOR_CHOICE') {
    return reason
      ? { status, severity: 'warn', title: 'A send to Amazon needs you', body: reason }
      : { status, severity: 'info', title: 'Amazon\'s price is ready', body: 'Nothing is booked yet: choose a price.' }
  }
  if (status === 'READY_TO_SHIP') return { status, severity: 'success', title: 'Labels are ready', body: 'Print them, and mark the send shipped when the boxes leave.' }
  if (status === 'FAILED') return { status, severity: 'warn', title: 'A send to Amazon stopped', body: reason ?? 'Open it to see why.' }
  return null
}
export const FBA_SHIPPED_REMINDER: FbaSendNotice = {
  status: 'AMAZON_SHOWS_SHIPPED', severity: 'warn', title: 'Did these boxes leave?',
  body: 'Amazon shows them on the way. Mark the send shipped, so the units leave your stock.',
}

export interface FbaSendAddress { planId: string; people: string[]; what: string }

const isAuto = (actor: string) => /^auto(:|$)/.test(actor)

/** Who is told about a plan, and its "36 units to Amazon IT". Read before the status changes; a failed read tells nobody
 *  and never stops the send. */
export async function readSendAddress(planId: string): Promise<FbaSendAddress | null> {
  try {
    const plan = await prisma.fbaInboundPlanV2.findFirst({
      where: { id: planId }, select: { confirmedBy: true, createdBy: true, marketplaceId: true, lines: { select: { quantity: true, reservationId: true } } },
    })
    if (!plan) return null
    const people = await peopleOf(plan)
    if (!people.length) return null
    const units = plan.lines.reduce((n, l) => n + l.quantity, 0)
    return { planId, people, what: `${units} ${units === 1 ? 'unit' : 'units'} to Amazon ${MARKETPLACE_ID_TO_CODE[plan.marketplaceId ?? ''] ?? ''}`.trim() }
  } catch (error) {
    logger.warn('[fba-send-notify] could not read who to tell', { planId, error: String(error).slice(0, 160) })
    return null
  }
}

async function peopleOf(plan: { confirmedBy: string | null; createdBy: string | null; lines: Array<{ reservationId: string | null }> }): Promise<string[]> {
  let actors = plan.confirmedBy && !isAuto(plan.confirmedBy) ? [plan.confirmedBy] : []
  if (!actors.length) {
    const holds = plan.lines.flatMap((l) => l.reservationId ?? [])
    const made = holds.length
      ? await prisma.stockMovement.findMany({ where: { referenceType: 'StockReservation', referenceId: { in: holds }, reason: 'RESERVATION_CREATED' }, select: { actor: true } })
      : []
    actors = [...new Set(made.flatMap((m) => m.actor ?? []))]
    if (!actors.length && plan.createdBy) actors = [plan.createdBy]
    if (actors.length && actors.every(isAuto)) return []
  }
  const active = { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' } }
  const pressed = await prisma.workspaceMembership.findMany({
    where: { ...active, user: { status: 'active', OR: [{ id: { in: actors } }, { email: { in: actors } }] } }, select: { userId: true },
  })
  if (pressed.length) return pressed.map((m) => m.userId)
  const owners = await prisma.workspaceMembership.findMany({ where: { ...active, roles: { some: { role: { key: 'OWNER' } } } }, select: { userId: true } })
  return owners.map((m) => m.userId)
}

/** Writes the notice, one per person, in the caller's transaction (the one that writes the event). */
export async function writeSendNotice(tx: Pick<Prisma.TransactionClient, 'notification'>, to: FbaSendAddress, notice: FbaSendNotice): Promise<void> {
  for (const userId of to.people) {
    await tx.notification.create({
      data: {
        userId, type: FBA_SEND_NOTICE, severity: notice.severity, title: notice.title, body: `${to.what}. ${notice.body}`.slice(0, 500),
        entityType: 'FbaInboundPlanV2', entityId: to.planId,
        // A bare path: the bell's router adds the business prefix.
        href: `/fulfillment/outbound/fba?view=shipments&plan=${encodeURIComponent(to.planId)}`,
        meta: { planId: to.planId, status: notice.status },
      },
    })
  }
}
