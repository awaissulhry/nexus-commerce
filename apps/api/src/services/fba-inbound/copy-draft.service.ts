/**
 * "Copy into a new draft" (POST /api/fba/inbound/plans/:id/copy): the SKUs and pieces of a send that ended become a draft in
 * Nexus. No Amazon call, no hold; a person looks at it and sends it, or deletes it.
 *
 * What may go is checked again now, not as it was then: a product that is gone, a SKU without an Amazon listing in the market or
 * with nothing free is left out with its reason; a SKU with too few pieces free goes in with the pieces of the old send, and the
 * answer says so. When a draft is open already for the warehouse and market, the SKUs go into it (the newest one: draft.service.ts),
 * and a SKU that is in an open draft is never changed and never put in twice.
 */
import { FBA_SEND_COPY, FBA_SEND_MAX_SKUS, lineUnits, type FbaSendLine } from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import { amazonMarketCode } from '../listings/reported-sku.js'
import { FbaSendError, type FbaActor } from './contract.js'
import { addToDraftIn, lockDraftKey, prepareAdd } from './draft.service.js'
import { openDraftsOf } from './read.service.js'
import { draftLineOf, lockPlan, readSendDraft } from './send.service.js'

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const COPY = FBA_SEND_COPY.fromNeed

export interface FbaPlanCopyAnswer {
  /** The draft; null = nothing could go in, and nothing was made. */
  planId: string | null
  from: string
  market: string
  /** The open draft that was there before took the SKUs. */
  joined: boolean
  added: Array<{ productId: string; sku: string; units: number; /** Free now, when that is less than `units`; else null. */ free: number | null }>
  leftOut: Array<{ productId: string; sku: string; units: number; words: string }>
}

/** A send that is still going on has its pieces on the way: only one that ended is copied. */
const ENDED = ['CANCELLED', 'CLOSED']

export async function copyIntoDraft(planId: string, who: FbaActor): Promise<FbaPlanCopyAnswer> {
  const plan = await prisma.fbaInboundPlanV2.findFirst({
    where: { id: planId, source: { not: null } },
    select: { status: true, sourceLocationId: true, marketplaceId: true, lines: { select: { productId: true, caseCounts: true, looseUnits: true, quantity: true, product: { select: { sku: true, deletedAt: true, isParent: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
  })
  if (!plan) throw new FbaSendError('NOT_FOUND', 'This send is not there any more.')
  if (!ENDED.includes(plan.status)) throw new FbaSendError('WRONG_STATE', 'Only a send that is closed or cancelled can be copied.')
  const [location, market] = await Promise.all([
    plan.sourceLocationId ? prisma.stockLocation.findUnique({ where: { id: plan.sourceLocationId }, select: { code: true } }) : null,
    plan.marketplaceId ? amazonMarketCode(prisma, plan.marketplaceId) : null,
  ])
  // Checked again: the warehouse is still one of ours, the market still has an account.
  const prepared = await prepareAdd({ from: location?.code ?? '-', market: market ?? '-', lines: [] }, 'matrix')
  const target = prepared.target
  const wanted = plan.lines.filter((l) => l.quantity > 0)
  const there = wanted.filter((l) => !l.product.deletedAt && !l.product.isParent)
  const facts = new Map(there.length === 0 ? [] : (await readSendDraft({ productIds: there.map((l) => l.productId), from: target.location.code, market: target.market.code })).skus.map((s) => [s.productId, s]))

  return prisma.$transaction(async (tx) => {
    await lockDraftKey(tx, target.location.id, target.market.marketplaceId)
    const drafts = (await openDraftsOf(tx, target.location.id, target.market.marketplaceId)).map((d) => d.id)
    const open = drafts[0] ?? null
    if (open) await lockPlan(tx, open)
    const draftLines = drafts.length ? await tx.fbaInboundPlanLine.findMany({ where: { planRowId: { in: drafts } }, select: { planRowId: true, productId: true } }) : []
    const inDraft = new Set(draftLines.filter((l) => l.planRowId === open).map((l) => l.productId))
    const inOlder = new Set(draftLines.filter((l) => l.planRowId !== open).map((l) => l.productId))
    const answer: FbaPlanCopyAnswer = { planId: null, from: target.location.code, market: target.market.code, joined: open !== null, added: [], leftOut: [] }
    const add: FbaSendLine[] = []
    for (const stored of wanted) {
      const { productId, quantity: units, product: { sku } } = stored
      const leave = (words: string) => answer.leftOut.push({ productId, sku, units, words })
      const now = facts.get(productId)
      if (!now) leave(`${sku} is not a product you can send any more.`)
      else if (now.msku === null) leave(FBA_SEND_COPY.problem.noListing(sku, target.market.code))
      else if (now.free === 0) leave(now.onHand > 0 ? COPY.noneFree(sku, now.onHand, target.location.code) : COPY.noStock(sku, target.location.code))
      else if (inDraft.has(productId)) leave(`${sku} is in the open draft already: its pieces stay as they are.`)
      else if (inOlder.has(productId)) leave(`${sku} is in another open draft already: its pieces stay as they are.`)
      else if (inDraft.size + add.length >= FBA_SEND_MAX_SKUS) leave(COPY.draftFull(sku))
      else {
        const line = draftLineOf(stored)
        // Sealed cases that are not there any more go as loose pieces: the same number of pieces.
        const sealed = line.cases.every((c) => (now.freeSealed.find((f) => f.unitsPerCase === c.unitsPerCase)?.cases ?? 0) >= c.cases)
        const next: FbaSendLine = sealed && lineUnits(line) === units ? line : { productId, cases: [], looseUnits: units }
        add.push(next)
        answer.added.push({ productId, sku, units, free: now.free < units ? now.free : null })
      }
    }
    if (add.length) answer.planId = (await addToDraftIn(tx, { ...prepared, lines: add }, who, 'matrix')).planId
    else { answer.planId = open; answer.joined = open !== null }
    return answer
  }, TX_OPTIONS)
}
