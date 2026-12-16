/**
 * A booking goes to Amazon once, and Nexus never says "not booked" of a booking it does not know (plan mcp-tools PR 9). The
 * placement (final at Amazon) and the carriers (money) are two confirms. The job writes each in the plan's step log BEFORE
 * it sends it, and asks here first:
 *
 *   CLEAR     nothing was sent, or Amazon said it failed
 *   DONE      Amazon has it
 *   OPEN      it went to Amazon and the result is not known: asked by its operation id, or (no clear answer) by reading
 *             Amazon's plan. `mayBeLate` = inside FBA_BOOKING_WAIT_MS: nothing goes again and nobody cancels.
 *
 * After the wait the job reads Amazon once more: it has it → booked; it does not → the confirm may go again. A person may
 * cancel then too: `readOpenBooking` reads Amazon first, so a booking that did go through is shown as a void, with its money.
 */
import { Prisma } from '@prisma/client'
import type { FbaAmazonOperation, FbaChoiceRequest, FbaPlanStepEntry } from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import * as amazon from '../../clients/amazon-fba-inbound-v2.client.js'
import { FBA_BOXES_WAIT_MS } from './boxes-once.js'

/** The same time as for the boxes. */
export const FBA_BOOKING_WAIT_MS = FBA_BOXES_WAIT_MS
export const FBA_BOOKING_UNCLEAR_WORDS = 'It is not known yet if Amazon booked this send: its answer did not come. Nexus reads Amazon again by itself and never books twice. Wait some minutes.'

export type FbaConfirmCall = Extract<FbaAmazonOperation, 'confirmPlacementOption' | 'confirmTransportationOptions'>
const CONFIRMS: readonly FbaConfirmCall[] = ['confirmPlacementOption', 'confirmTransportationOptions']

export interface ConfirmStanding { state: 'CLEAR' | 'DONE' | 'OPEN'; entry: FbaPlanStepEntry | null; mayBeLate: boolean }
/** The last time this confirm went, over the WHOLE log: a failed read or "Try again" in between never hides it. */
export function confirmStanding(steps: unknown, call: FbaConfirmCall, now: Date, target?: string): ConfirmStanding {
  const entry = (Array.isArray(steps) ? (steps as FbaPlanStepEntry[]) : []).filter((e) => e.call === call && (!target || (e.note ?? '').startsWith(target))).at(-1) ?? null
  if (!entry || entry.result === 'FAILED') return { state: 'CLEAR', entry, mayBeLate: false }
  if (entry.result === 'SUCCESS') return { state: 'DONE', entry, mayBeLate: false }
  return { state: 'OPEN', entry, mayBeLate: now.getTime() - Date.parse(entry.startedAt) < FBA_BOOKING_WAIT_MS }
}

export interface OpenBooking { call: FbaConfirmCall; entry: FbaPlanStepEntry; mayBeLate: boolean }
/** The confirm whose result is not known now, the carrier's first; null = everything is known. */
export function openBookingOf(steps: unknown, now: Date): OpenBooking | null {
  for (const call of [...CONFIRMS].reverse()) {
    const s = confirmStanding(steps, call, now)
    if (s.state === 'OPEN') return { call, entry: s.entry!, mayBeLate: s.mayBeLate }
  }
  return null
}

/** Amazon's own state: did it take this placement? */
export async function placementAtAmazon(accountId: string, amazonPlanId: string, placementOptionId: string): Promise<boolean> {
  const list = await amazon.allPages(async (token) => {
    const page = await amazon.listPlacementOptions(accountId, amazonPlanId, token)
    return { items: page.placementOptions, nextToken: page.nextToken }
  })
  return list.some((o) => o.placementOptionId === placementOptionId && o.status === 'ACCEPTED')
}
/** Amazon's own state: is the chosen carrier on every shipment? */
export async function carriersAtAmazon(accountId: string, amazonPlanId: string, choice: FbaChoiceRequest): Promise<boolean> {
  for (const pick of choice.shipments) {
    if ((await amazon.getShipment(accountId, amazonPlanId, pick.shipmentId)).selectedTransportationOptionId !== pick.transportationOptionId) return false
  }
  return true
}

/**
 * Before a cancel after the wait: read Amazon for the open confirm. It has it → the log says so (BOOKED). It does not →
 * ABSENT. Amazon cannot be read → UNREAD: the person decides. Nothing is sent.
 */
export async function readOpenBooking(planId: string, open: OpenBooking): Promise<'BOOKED' | 'ABSENT' | 'UNREAD'> {
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { planId: true, channelConnectionId: true, choice: true } })
  const choice = plan?.choice as unknown as FbaChoiceRequest | null
  if (!plan?.planId || !plan.channelConnectionId || !choice) return 'UNREAD'
  let there: boolean
  try {
    there = open.call === 'confirmPlacementOption'
      ? await placementAtAmazon(plan.channelConnectionId, plan.planId, choice.placementOptionId)
      : await carriersAtAmazon(plan.channelConnectionId, plan.planId, choice)
  } catch {
    return 'UNREAD'
  }
  if (!there) return 'ABSENT'
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { steps: true, updatedAt: true } })
    if (!row) return 'UNREAD'
    const steps = (Array.isArray(row.steps) ? row.steps : []) as unknown as FbaPlanStepEntry[]
    const at = new Date().toISOString()
    const next = steps.map((e) => (e.call === open.call && e.startedAt === open.entry.startedAt && e.result !== 'SUCCESS' && e.result !== 'FAILED'
      ? { ...e, unclear: undefined, result: 'SUCCESS' as const, finishedAt: at, note: `${e.note ? `${e.note} · ` : ''}already done at Amazon` } : e))
    const moved = await prisma.fbaInboundPlanV2.updateMany({
      where: { id: planId, updatedAt: row.updatedAt },
      data: { steps: next as unknown as Prisma.InputJsonValue, updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)) },
    })
    if (moved.count === 1) return 'BOOKED'
  }
  return 'UNREAD'
}
