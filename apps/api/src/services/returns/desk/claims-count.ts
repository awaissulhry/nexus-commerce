/** Returns › Claims — the state of a claim, worked out from its own columns, as a test and as a filter. */
import type { Prisma, ReturnClaim } from '@prisma/client'
import { CLAIM_STATES, type ClaimState } from '@nexus/shared/returns'
import prisma from '../../../db.js'

/** null = nobody asks for it any more: left on purpose, or its last day is over. */
export function claimState(c: Pick<ReturnClaim, 'result' | 'sentAt' | 'opensAt' | 'lastDay' | 'kind' | 'takenAt'>, now: Date): ClaimState | null {
  if (c.result === 'PAID' || c.result === 'PART') return 'paid'
  if (c.result === 'NO') return 'no'
  if (c.result) return null
  if (c.sentAt) return 'sent'
  if ((c.opensAt && c.opensAt > now) || (c.kind === 'SAFET' && !c.takenAt)) return 'early'
  return c.lastDay && c.lastDay < now ? null : 'send'
}
const OPEN: Prisma.ReturnClaimWhereInput = { result: null, sentAt: null }
export function claimWhere(state: ClaimState, now: Date): Prisma.ReturnClaimWhereInput {
  const early: Prisma.ReturnClaimWhereInput = { OR: [{ opensAt: { gt: now } }, { kind: 'SAFET', takenAt: null }] }
  switch (state) {
    case 'paid': return { result: { in: ['PAID', 'PART'] } }
    case 'no': return { result: 'NO' }
    case 'sent': return { result: null, sentAt: { not: null } }
    case 'early': return { AND: [OPEN, early] }
    case 'send': return { AND: [OPEN, { OR: [{ opensAt: null }, { opensAt: { lte: now } }] }, { OR: [{ kind: { not: 'SAFET' } }, { takenAt: { not: null } }] }, { OR: [{ lastDay: null }, { lastDay: { gte: now } }] }] }
  }
}
export async function claimCounts(now = new Date()): Promise<Record<ClaimState, number>> {
  const states = Object.keys(CLAIM_STATES) as ClaimState[]
  const counts = await Promise.all(states.map((s) => prisma.returnClaim.count({ where: claimWhere(s, now) })))
  return Object.fromEntries(states.map((s, i) => [s, counts[i]])) as Record<ClaimState, number>
}
