/**
 * "Join two into one" and its way back. A person says that two e-mail addresses are one buyer. No order changes, nothing is
 * copied and nothing is deleted: the joined row only points at the one that stays (`Customer.joinedIntoId`), and taking them
 * apart empties that again. Everything that reads a buyer reads the group (buyer-decision.ts, buyers.ts).
 */
import prisma from '../../db.js'
import { applyBuyerDecision } from './buyer-decision.js'

export type JoinAnswer = { status: 200; body: { id: string; joined: string[] } } | { status: 400 | 404 | 409; body: { error: string; code: string } }
const no = (status: 400 | 404 | 409, code: string, error: string): JoinAnswer => ({ status, body: { error, code } })

/** `into` stays; the others are joined into it. All or none. */
export async function joinBuyers(into: string, ids: readonly string[], actor: string | null): Promise<JoinAnswer> {
  const others = [...new Set(ids)].filter((id) => id !== into)
  if (!into || !others.length || others.length > 20) return no(400, 'BAD_INPUT', 'Pick the buyer that stays and at least one other.')
  return prisma.$transaction(async (tx): Promise<JoinAnswer> => {
    // Always in the same order, so that two people who join at the same moment wait for each other.
    await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ANY(${[into, ...others].sort()}::text[]) ORDER BY id FOR UPDATE`
    const rows = await tx.customer.findMany({ where: { id: { in: [into, ...others] } }, select: { id: true, email: true, manualReviewState: true, joinedIntoId: true, _count: { select: { joined: true } } } })
    const head = rows.find((r) => r.id === into)
    if (!head || rows.length !== others.length + 1) return no(404, 'NOT_FOUND', 'One of these buyers is not here.')
    if (head.joinedIntoId) return no(409, 'JOINED_ALREADY', `${head.email} is joined into another buyer. Pick that one as the one that stays.`)
    const joined = rows.filter((r) => r.id !== into)
    const busy = joined.find((r) => r.joinedIntoId || r._count.joined > 0)
    if (busy) return no(409, 'JOINED_ALREADY', busy.joinedIntoId ? `${busy.email} is joined already. Take it apart first.` : `Others are joined into ${busy.email}. Pick that one as the one that stays.`)
    // A block stops parcels: whether it holds for both is a decision, not a side effect of a join.
    if (joined.some((r) => (r.manualReviewState === 'REJECTED') !== (head.manualReviewState === 'REJECTED'))) return no(409, 'ONE_IS_BLOCKED', 'One of them is blocked and the other is not. Decide that first, then join them.')
    await tx.customer.updateMany({ where: { id: { in: others } }, data: { joinedIntoId: into, joinedAt: new Date(), joinedBy: actor } })
    await tx.auditLog.createMany({ data: others.map((id) => ({ userId: actor, entityType: 'Customer', entityId: id, action: 'buyer.join', after: { into } })) })
    return { status: 200, body: { id: into, joined: others } }
  })
}

/** Takes one buyer out of its group again. What a person decided about the group while they were joined is not theirs any more. */
export async function takeApart(id: string, actor: string | null): Promise<JoinAnswer> {
  const out = await prisma.$transaction(async (tx): Promise<JoinAnswer & { own?: string | null }> => {
    await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${id} FOR UPDATE`
    const row = await tx.customer.findUnique({ where: { id }, select: { joinedIntoId: true, manualReviewState: true } })
    if (!row) return no(404, 'NOT_FOUND', 'This buyer is not here.')
    if (!row.joinedIntoId) return no(409, 'NOT_JOINED', 'This buyer is not joined with another one.')
    await tx.customer.update({ where: { id }, data: { joinedIntoId: null, joinedAt: null, joinedBy: null } })
    await tx.auditLog.create({ data: { userId: actor, entityType: 'Customer', entityId: id, action: 'buyer.apart', before: { into: row.joinedIntoId } } })
    return { status: 200, body: { id: row.joinedIntoId, joined: [id] }, own: row.manualReviewState }
  })
  const { own, ...answer } = out
  if (answer.status === 200) await applyBuyerDecision(id, own ?? null, actor ?? 'system')
  return answer as JoinAnswer
}
