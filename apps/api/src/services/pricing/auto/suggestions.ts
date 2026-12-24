/**
 * Suggestions (`RepricingDecision` with a `state`): one row for a price that waits for a person. At most one waits for each
 * listing (`waitsFor`, unique). A look that finds the same wish again only stamps it; another wish changes the row; no wish
 * any more: GONE. After a "No" (or a price that was used and taken back) the same wish is not asked again for 30 days.
 */
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import type { Wish } from './rules.js'

export interface PriceWish extends Wish { ruleId: string; listingId: string; oldCents: number; currency: string; boxCents?: number | null; sellerCents?: number | null }
export interface WishCount { made: number; same: number; changed: number; gone: number }
const AGAIN_AFTER_DAYS = 30

/** `looked`: the rules that looked now; what one of them asked before and does not ask any more goes away. */
export async function writeWishes(wishes: readonly PriceWish[], looked: readonly string[], now = new Date()): Promise<WishCount> {
  const count: WishCount = { made: 0, same: 0, changed: 0, gone: 0 }
  // The first rule that wants a price wins: the caller gives them in order.
  const first = new Map<string, PriceWish>()
  for (const w of wishes) if (!first.has(w.listingId)) first.set(w.listingId, w)
  const [waiting, refused] = await Promise.all([
    prisma.repricingDecision.findMany({ where: { state: 'WAITS' }, select: { id: true, ruleId: true, waitsFor: true, oldPrice: true, newPrice: true, reason: true } }),
    prisma.repricingDecision.findMany({ where: { OR: [{ state: 'NO' }, { state: 'USED', applied: false }], channelListingId: { in: [...first.keys()] }, decidedAt: { gte: new Date(now.getTime() - AGAIN_AFTER_DAYS * 86_400_000) } }, select: { channelListingId: true, newPrice: true, oldPrice: true } }),
  ])
  const said = new Set(refused.map((r) => `${r.channelListingId}|${Number(r.oldPrice)}|${Number(r.newPrice)}`))
  const waits = new Map(waiting.map((d) => [d.waitsFor!, d]))
  const rows: Prisma.RepricingDecisionCreateManyInput[] = []
  const same: string[] = []
  for (const w of first.values()) {
    const [oldPrice, newPrice] = [w.oldCents / 100, w.newCents / 100]
    const known = waits.get(w.listingId)
    if (!known && said.has(`${w.listingId}|${oldPrice}|${newPrice}`)) { first.delete(w.listingId); continue }
    const facts = { ruleId: w.ruleId, oldPrice, newPrice, reason: w.reason, currency: w.currency, facts: w.facts as Prisma.InputJsonValue, buyBoxPrice: w.boxCents == null ? null : w.boxCents / 100, lowestCompPrice: w.sellerCents == null ? null : w.sellerCents / 100, seenAt: now }
    if (!known) { rows.push({ id: randomUUID(), ...facts, applied: false, state: 'WAITS', channelListingId: w.listingId, waitsFor: w.listingId, createdAt: now }); count.made++; continue }
    if (Number(known.oldPrice) === oldPrice && Number(known.newPrice) === newPrice && known.ruleId === w.ruleId && known.reason === w.reason) { same.push(known.id); count.same++; continue }
    await prisma.repricingDecision.updateMany({ where: { id: known.id, state: 'WAITS' }, data: facts })
    count.changed++
  }
  // `skipDuplicates`: two looks at once (two scheduler machines) make one row.
  if (rows.length) await prisma.repricingDecision.createMany({ data: rows, skipDuplicates: true })
  if (same.length) await prisma.repricingDecision.updateMany({ where: { id: { in: same } }, data: { seenAt: now } })
  const rules = new Set(looked)
  const over = waiting.filter((d) => rules.has(d.ruleId) && !first.has(d.waitsFor!)).map((d) => d.id)
  count.gone = await goneNow(over, now)
  return count
}

/** The reason went away, or the rule was stopped. */
export async function goneNow(ids: readonly string[], now = new Date()): Promise<number> {
  if (!ids.length) return 0
  return (await prisma.repricingDecision.updateMany({ where: { id: { in: [...ids] }, state: 'WAITS' }, data: { state: 'GONE', waitsFor: null, decidedAt: now } })).count
}
