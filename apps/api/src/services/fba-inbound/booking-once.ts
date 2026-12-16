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
 * After the wait the job reads Amazon once more: it has it → booked; it does not → the plan is FAILED and says so. The confirm
 * never goes again by itself: one press = at most one confirm. "Try again" by a person sends the next one. A person may cancel
 * then too: `readOpenBooking` reads Amazon first, so a booking that did go through, also very late, is a void with its money.
 */
import { Prisma } from '@prisma/client'
import { fbaUnknownConfirm } from '@nexus/shared/fba-booking'
import type { FbaAmazonOperation, FbaChoiceRequest, FbaPlanStepEntry } from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import * as amazon from '../../clients/amazon-fba-inbound-v2.client.js'
import { FBA_BOXES_WAIT_MS } from './boxes-once.js'

/** The same time as for the boxes. */
export const FBA_BOOKING_WAIT_MS = FBA_BOXES_WAIT_MS
export const FBA_BOOKING_UNCLEAR_WORDS = 'It is not known yet if Amazon booked this send: its answer did not come. Nexus reads Amazon again by itself and never books twice. Wait some minutes.'
/** The same, on a plan that stopped (FAILED): the job does not read Amazon by itself any more. */
export const FBA_BOOKING_STOPPED_WORDS = 'It is not known yet if Amazon booked this send: its answer did not come. Wait some minutes, then try again, or cancel: Nexus reads Amazon first and never books twice.'
export const bookingUnclearWords = (status: string | null | undefined) => (status === 'FAILED' ? FBA_BOOKING_STOPPED_WORDS : FBA_BOOKING_UNCLEAR_WORDS)
/** After the wait Amazon does not have it. */
export const FBA_BOOKING_ABSENT_WORDS: Record<'confirmPlacementOption' | 'confirmTransportationOptions', string> = {
  confirmPlacementOption: 'Amazon gave no clear answer, and it does not have this booking now. Try again, or cancel.',
  confirmTransportationOptions: 'Amazon gave no clear answer, and it does not have this booking now: no carrier is booked. Amazon has the placement. Try again, or cancel.',
}
/** The same, in the booking's facts. */
export const FBA_BOOKING_ABSENT_READ_WORDS = 'Not booked when Nexus read Amazon after no clear answer. A very late booking is possible: a cancel reads Amazon first.'
/** A cancel read Amazon and found the carrier booked. */
export const FBA_BOOKED_LATE_WORDS = 'Amazon did book the carrier: its answer came late. Void now (here or on Today) cancels the send and shows its money. Try again goes on to the labels.'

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
 * Before a cancel after the wait: read Amazon for the confirm Nexus does not know (`fbaUnknownConfirm`): open, or not there
 * when the job read it. It has it → the log says so (BOOKED). It does not → ABSENT. Amazon cannot be read → UNREAD: the
 * person decides. Nothing is sent.
 */
export async function readOpenBooking(planId: string, open: Pick<OpenBooking, 'call' | 'entry'>): Promise<'BOOKED' | 'ABSENT' | 'UNREAD'> {
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { planId: true, channelConnectionId: true, choice: true } })
  const choice = plan?.choice as unknown as FbaChoiceRequest | null
  if (!plan?.planId || !plan.channelConnectionId || !choice) return 'UNREAD'
  let there: boolean
  try {
    there = open.call === 'confirmPlacementOption'
      ? await placementAtAmazon(plan.channelConnectionId, plan.planId, /^placement (\S+)/.exec(open.entry.note ?? '')?.[1] ?? choice.placementOptionId)
      : await carriersAtAmazon(plan.channelConnectionId, plan.planId, choice)
  } catch {
    return 'UNREAD'
  }
  if (!there) return 'ABSENT'
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { steps: true, updatedAt: true, status: true } })
    if (!row) return 'UNREAD'
    const steps = (Array.isArray(row.steps) ? row.steps : []) as unknown as FbaPlanStepEntry[]
    // The log moved meanwhile: the job knows it now, or another confirm goes (the cancel's own check stops then).
    const last = fbaUnknownConfirm(steps)
    if (last?.call !== open.call || last.entry.startedAt !== open.entry.startedAt) return confirmStanding(steps, open.call, new Date()).state === 'DONE' ? 'BOOKED' : 'UNREAD'
    const at = new Date().toISOString()
    const done = { ...last.entry, unclear: undefined, problems: [], result: 'SUCCESS' as const, finishedAt: at, note: `${last.entry.note ? `${last.entry.note} · ` : ''}already done at Amazon` }
    // Not there when the job read it: that stays in the log, and the booking found now is its own entry.
    const next = last.open ? steps.map((e) => (e === last.entry ? done : e)) : [...steps, { ...done, startedAt: at }]
    const late = row.status === 'FAILED' && open.call === 'confirmTransportationOptions' ? { lastError: FBA_BOOKED_LATE_WORDS, lastErrorAt: new Date() } : {}
    const moved = await prisma.fbaInboundPlanV2.updateMany({
      where: { id: planId, updatedAt: row.updatedAt },
      data: { ...late, steps: next as unknown as Prisma.InputJsonValue, updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)) },
    })
    if (moved.count === 1) return 'BOOKED'
  }
  return 'UNREAD'
}
