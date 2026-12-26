/**
 * What moved in the last days and stands there still: a day budget, the % of a place, a bid. The numbers of a page are of the days before
 * it, so they would ask for the same step again, and once more after that; a page that knows it can say who did it and when.
 *
 * A read of the change history (`CampaignBidHistory`), nothing else: no engine asks here. A change that was stopped or taken back, or that the shop
 * holds another value for by now, does not stand there and is not named.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { normalBidSql } from '../normal-bid.js'
import { moverOf, type MoverKind } from './pure.js'
import { moverNames, peopleNames } from './shared.js'

/** The reason in the history of a bid that "Pay less in the weak places" lowered, and how to find it. */
export const payLessReason = (lessPct: number): string => `pay ${lessPct}% less in the weak places`
const PAY_LESS_LIKE = 'pay %\\% less in the weak places'
/** So long the numbers do not show what a change did. */
export const JUST_MOVED_DAYS = 3
/** `from`, `to`: as the history has them, a budget in whole money, a bid in cents, a place in percent. */
export interface JustMoved { at: string; way: 'up' | 'down'; kind: MoverKind; /** The person, the rule, the schedule or the plan. */ name: string | null; from: number; to: number }
export const movedKey = (id: string, field: string): string => `${id}|${field}`

/** `now`: the value of each one today, in the unit of its field. */
export async function justMoved(entityType: 'CAMPAIGN' | 'AD_TARGET', items: ReadonlyArray<{ id: string; field: string; now: number }>, now: Date = new Date()): Promise<Map<string, JustMoved>> {
  if (!items.length) return new Map()
  const rows = await prisma.campaignBidHistory.findMany({
    where: { entityType, field: { in: [...new Set(items.map((i) => i.field))] }, entityId: { in: [...new Set(items.map((i) => i.id))] }, changedAt: { gte: new Date(now.getTime() - JUST_MOVED_DAYS * 86_400_000) } },
    select: { entityId: true, field: true, oldValue: true, newValue: true, changedAt: true, changedBy: true }, orderBy: [{ changedAt: 'asc' }, { id: 'asc' }],
  })
  // A place that had no percent of its own was at 0%; an old budget or bid that nobody wrote down is not known.
  const value = (field: string, v: string | null) => (v != null ? Number(v) : field.startsWith('PLACEMENT_') ? 0 : NaN), same = (a: number, b: number) => Math.abs(a - b) < 0.005
  type Step = { from: number; to: number; r: (typeof rows)[number] }
  const lines = new Map<string, Step[]>()
  for (const r of rows) { const key = movedKey(r.entityId, r.field); lines.set(key, [...lines.get(key) ?? [], { from: value(r.field, r.oldValue), to: value(r.field, r.newValue), r }]) }
  /** The last change that stands. One whose value was not there any more when the next one came, or is not there now, never held (the shop said no). */
  const standing = (all: readonly Step[], at: number): Step | undefined => {
    const held = all.filter((s, k) => { const next = all[k + 1]; return next ? !Number.isFinite(next.from) || same(s.to, next.from) : same(s.to, at) }), left: Step[] = []
    // A change that was taken back is over, and so is the way back itself: what stood before the two stands again.
    for (const s of held) { const top = left.at(-1); if (top && same(top.from, s.to) && same(top.to, s.from)) left.pop(); else left.push(s) }
    return left.at(-1)
  }
  const found = items.flatMap((i) => { const key = movedKey(i.id, i.field), x = standing(lines.get(key) ?? [], i.now); return x && Number.isFinite(x.from) && same(x.to, i.now) && !same(x.from, x.to) ? [{ key, ...x, who: moverOf(x.r.changedBy) }] : [] })
  const [things, people] = await Promise.all([moverNames(found.map((f) => f.who)), peopleNames(found.map((f) => f.r.changedBy))])
  return new Map(found.map(({ key, r, from, to, who }) => [key, { at: r.changedAt.toISOString(), way: to > from ? 'up' as const : 'down' as const, kind: who.kind, name: who.id ? things.get(who.id) ?? null : people.get(r.changedBy) ?? null, from, to }]))
}
/** As the pages of the money get it. The amounts of a budget stand under keys that a person without the right to see money does not get; a percent is no money. */
export const movedBudget = (m: JustMoved | undefined) => { if (!m) return null; const { from, to, ...rest } = m; return { ...rest, fromCents: Math.round(from * 100), toCents: Math.round(to * 100) } }
export const movedPlace = (m: JustMoved | undefined) => { if (!m) return null; const { from, to, ...rest } = m; return { ...rest, fromPct: from, toPct: to } }

const NORMAL_BID = Prisma.raw(normalBidSql('t'))
/** Campaigns with bids that "Pay less in the weak places" lowered in the last days and that stand there still: who, when and how many. */
export async function paidLess(campaignIds: readonly string[], now: Date = new Date()): Promise<Map<string, Omit<JustMoved, 'from' | 'to'> & { bids: number }>> {
  const rows = campaignIds.length ? await prisma.$queryRaw<Array<{ campaignId: string; actor: string; at: Date; bids: number }>>`
    SELECT g."campaignId", (ARRAY_AGG(h."changedBy" ORDER BY h."changedAt" DESC))[1] AS actor, MAX(h."changedAt") AS at, COUNT(DISTINCT t.id)::int AS bids
      FROM "CampaignBidHistory" h JOIN "AdTarget" t ON t.id = h."entityId" JOIN "AdGroup" g ON g.id = t."adGroupId"
     WHERE h."entityType" = 'AD_TARGET' AND h.field = 'bid' AND h.reason LIKE ${PAY_LESS_LIKE} AND h."changedAt" >= ${new Date(now.getTime() - JUST_MOVED_DAYS * 86_400_000)}
       AND h."newValue" = (${NORMAL_BID})::text AND g."campaignId" = ANY(${[...campaignIds]}::text[]) GROUP BY 1` : []
  const who = rows.map((r) => moverOf(r.actor)), [things, people] = await Promise.all([moverNames(who), peopleNames(rows.map((r) => r.actor))])
  return new Map(rows.map((r, i) => [r.campaignId, { at: r.at.toISOString(), way: 'down' as const, kind: who[i]!.kind, name: who[i]!.id ? things.get(who[i]!.id!) ?? null : people.get(r.actor) ?? null, bids: r.bids }]))
}
