/**
 * Easy Send slice 1 (Owner 2026-12-22) — "Send 36 units": what Amazon needs now becomes ONE draft in one press.
 * POST /api/fba/inbound/drafts/from-need → `FbaDraftFromNeedAnswer` (@nexus/shared/fba-send).
 *
 * The need is `computeFbaSendQty` (the number every page shows) and the lines go in through "Add to draft"
 * (`addToDraftIn`): no Amazon call, no hold. A SKU that is in the draft already is NEVER changed: it comes back with its
 * need and the line to save for "Use 25".
 *
 * Two presses at once: one at a time per business (NEED_LOCK), and inside the lock the units in drafts and sends are read
 * again, so the second press sees what the first one put in. The lock is per business and not per From + To, because the
 * need belongs to Amazon's stock: IT and DE share it, and so do two warehouses.
 */
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import {
  FBA_SEND_COPY, FBA_SEND_MAX_SKUS, FBA_SEND_MAX_UNITS_PER_SKU, lineUnits, nextWorkingDay,
  type FbaDraftFromNeedAnswer, type FbaDraftFromNeedRequest, type FbaDraftNeedLine, type FbaNeedLeftOut, type FbaNeedLeftOutCode,
  type FbaSendLine, type FbaSendSku,
} from '@nexus/shared/fba-send'
import { fbaSkuNeed, fbaUse, type FbaPack } from '@nexus/shared/fba-send-qty'
import prisma from '../../db.js'
import { defaultStockLocation } from '../default-stock-location.js'
import { computeFbaSendQty, draftInPool, FbaSendQtyError, type FbaSendQtyAnswer, type FbaSendQtyQuery, type FbaSendQtyRow } from '../replenishment/fba-send-qty.service.js'
import { FbaSendError, type FbaActor } from './contract.js'
import { addToDraftIn, lockDraftKey, prepareAdd } from './draft.service.js'
import { openDraftLineUnits, openDraftOf, openPlanUnits } from './read.service.js'
import { draftLineOf, lockPlan, readSendDraft, romeToday, sendableProducts } from './send.service.js'

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const NEED_LOCK = 'nexus-fba-need'
const COPY = FBA_SEND_COPY.fromNeed

export async function draftFromNeed(req: FbaDraftFromNeedRequest, who: FbaActor): Promise<FbaDraftFromNeedAnswer> {
  const askedIds = idsOf(req?.productIds)
  const prepared = await prepareAdd({
    from: req?.from ?? (await defaultStockLocation().catch(() => null))?.code ?? '', market: req?.market ?? 'IT', lines: [],
  }, 'matrix')
  const { location, market } = prepared.target

  /* ── what is asked, and the need (read before any lock) ── */

  const asked = askedIds === null ? null : await askedProducts(askedIds)
  // With two drafts open, the one that holds the asked SKUs already is the one to go on with; else the newest.
  const draftOf = (db: Parameters<typeof openDraftOf>[0]) => openDraftOf(db, location.id, market.marketplaceId, asked?.products.map((p) => p.id))
  const openDraft = await draftOf(prisma)
  const inDraft = openDraft === null ? [] : (await prisma.fbaInboundPlanLine.findMany({ where: { planRowId: openDraft }, select: { productId: true } })).map((l) => l.productId)
  const answer = await needOf({ from: location.code, market: market.code, productIds: asked === null ? null : [...new Set([...asked.products.map((p) => p.id), ...inDraft])] })
  const rowOf = new Map(answer.rows.map((r) => [r.productId, r]))
  const leftOut: FbaNeedLeftOut[] = asked === null ? [] : [...asked.leftOut]
  const leave = (row: Pick<FbaSendQtyRow, 'productId' | 'sku'>, need: number | null, code: FbaNeedLeftOutCode, words: string) => leftOut.push({ productId: row.productId, sku: row.sku, need, code, words })

  // The SKUs that may go in, the one that runs out first at Amazon first.
  const wanted: FbaSendQtyRow[] = []
  for (const p of asked === null ? answer.rows.map((r) => ({ id: r.productId, sku: r.sku })) : asked.products) {
    if (inDraft.includes(p.id)) continue
    const row = rowOf.get(p.id)
    if (!row) leave({ productId: p.id, sku: p.sku }, null, 'NOT_FBA', COPY.notFba(p.sku))
    else if (row.skip && row.skip.code !== 'NO_CASE_SIZE') { if (asked !== null || row.speed > 0) leave(row, null, 'NOT_READ', COPY.notRead(row.sku, row.skip.words)) }
    else if (row.need > 0) wanted.push(row)
    else if (asked !== null) leave(row, 0, 'NO_NEED', row.speed > 0 ? COPY.noNeed(row.sku, row.inOpenPlansOrDrafts) : COPY.noSales(row.sku))
  }
  wanted.sort((a, b) => (a.fbaCover ?? 0) - (b.fbaCover ?? 0) || a.sku.localeCompare(b.sku))
  const facts = await factsOf([...wanted.map((r) => r.productId), ...inDraft], location.code, market.code)

  /* ── the draft, one press at a time ── */

  const known = [...wanted.map((r) => r.productId), ...inDraft]
  const { settings } = answer
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([NEED_LOCK, workspaceIdForQuery()])}, 0))`
    await lockDraftKey(tx, location.id, market.marketplaceId)
    let planId = await draftOf(tx)
    if (planId) {
      // Nobody edits, sends or deletes it under this press.
      await lockPlan(tx, planId)
      if ((await draftOf(tx)) !== planId) throw new FbaSendError('WRONG_STATE', 'The draft changed meanwhile: press again.')
    }
    const plan = planId === null ? null : await tx.fbaInboundPlanV2.findUniqueOrThrow({
      where: { id: planId },
      select: { readyToShipOn: true, lines: { select: { productId: true, caseCounts: true, looseUnits: true, quantity: true, product: { select: { sku: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    })
    const planned = await openPlanUnits(tx, known)
    const drafts = await openDraftLineUnits(tx, known)
    const inPool = draftInPool(answer.pool.markets)
    // The SKU's numbers as they are now, this draft's own units left out.
    const now = (row: FbaSendQtyRow) => {
      const others = (drafts.get(row.productId) ?? []).filter((d) => d.planId !== planId)
      const sum = (list: typeof others) => list.reduce((n, d) => n + d.units, 0)
      const n = fbaSkuNeed({
        ...row, inOpenPlansOrDrafts: (planned.get(row.productId) ?? 0) + sum(others.filter((d) => inPool(d.marketplaceId))),
        inOpenDraftsFromHere: sum(others.filter((d) => d.sourceLocationId === location.id)),
      }, settings, 0)
      return { ...n, use: fbaUse(n, row.fromFreeSealed, settings, FBA_SEND_MAX_UNITS_PER_SKU) }
    }
    const noWeight = (productId: string, line: FbaSendLine) => line.looseUnits > 0 && facts.has(productId) && facts.get(productId)!.unitWeightKg === null

    const lines: FbaDraftNeedLine[] = (plan?.lines ?? []).map((stored) => {
      const line = draftLineOf(stored)
      const row = rowOf.get(stored.productId)
      const base = { productId: stored.productId, sku: stored.product.sku, units: stored.quantity, added: false, weightMissing: noWeight(stored.productId, line) }
      if (!row || (row.skip && row.skip.code !== 'NO_CASE_SIZE')) {
        return { ...base, need: null, free: null, use: null, words: row?.skip ? COPY.notRead(row.sku, row.skip.words) : COPY.notFba(stored.product.sku) }
      }
      const n = now(row)
      return { ...base, need: n.need, free: n.free, use: n.use.units > stored.quantity ? lineOf(stored.productId, n.use) : null, words: null }
    })

    const there = new Set(lines.map((l) => l.productId))
    const left: FbaNeedLeftOut[] = []
    const add: FbaSendLine[] = []
    for (const row of wanted) {
      if (there.has(row.productId)) continue
      const n = now(row)
      const out = (code: FbaNeedLeftOutCode, words: string) => left.push({ productId: row.productId, sku: row.sku, need: n.need, code, words })
      const sku = facts.get(row.productId)
      if (n.need === 0) { if (asked !== null) out('NO_NEED', COPY.noNeed(row.sku, n.others)) }
      else if (!sku) continue // it has variations of its own: they are in this list themselves
      else if (sku.msku === null) out('NO_LISTING', FBA_SEND_COPY.problem.noListing(row.sku, market.code))
      else if (n.free === 0) out('NO_STOCK', row.fromAvailable > 0 ? COPY.noneFree(row.sku, row.fromAvailable, location.code) : COPY.noStock(row.sku, location.code))
      else if (n.use.units === 0) out('NO_CASE', COPY.noCase(row.sku, location.code))
      else if (lines.length === FBA_SEND_MAX_SKUS) out('DRAFT_FULL', COPY.draftFull(row.sku))
      else {
        const line = lineOf(row.productId, n.use)
        add.push(line)
        lines.push({ productId: row.productId, sku: row.sku, units: lineUnits(line), need: n.need, free: n.free, use: null, added: true, weightMissing: noWeight(row.productId, line), words: null })
      }
    }

    const day = plan?.readyToShipOn?.toISOString().slice(0, 10) ?? null
    const today = romeToday()
    const moved = day !== null && day < today ? { from: day, to: nextWorkingDay(today) } : null
    if (add.length > 0 || moved) planId = (await addToDraftIn(tx, { ...prepared, lines: add, readyToShipOn: moved?.to ?? null }, who, 'matrix', { planId })).planId
    return { planId, lines, left, day: moved?.to ?? day, moved }
  }, TX_OPTIONS)

  leftOut.push(...outcome.left)
  return {
    planId: outcome.planId, from: location.code, market: market.code, readyToShipOn: outcome.day, readyDayMoved: outcome.moved,
    units: outcome.lines.reduce((n, l) => n + l.units, 0), lines: outcome.lines, leftOut,
    message: outcome.planId !== null ? null : leftOut.length === 0 ? COPY.nothing : leftOut.length === 1 ? leftOut[0].words : COPY.noneCanGo(leftOut.length),
    truncated: answer.truncated,
  }
}

const lineOf = (productId: string, pack: FbaPack): FbaSendLine => ({ productId, cases: pack.cases, looseUnits: pack.looseUnits })

/** `productIds` as sent: absent = every SKU (null). An empty or broken list is refused, never read as "every SKU". */
function idsOf(value: unknown): string[] | null {
  if (value == null) return null
  const ids = Array.isArray(value) ? value.map((id) => (typeof id === 'string' ? id.trim() : '')) : []
  if (ids.length === 0 || ids.some((id) => !id)) throw new FbaSendError('REFUSED', '`productIds` must name the SKUs; leave it out for every SKU that needs units')
  return [...new Set(ids)]
}

/** The asked products as they are sent (a parent stands for its variations); the ids that name nothing are left out. */
async function askedProducts(ids: string[]) {
  const products = await sendableProducts(ids)
  if (products.length === 0) throw new FbaSendError('NOT_FOUND', COPY.notFound)
  const found = new Set(products.flatMap((p) => [p.id, p.parentId]))
  const leftOut: FbaNeedLeftOut[] = ids.filter((id) => !found.has(id)).map((id) => ({ productId: id, sku: id, need: null, code: 'NOT_FOUND', words: COPY.notFound }))
  return { products, leftOut }
}

/** The need sum; its refusals (no FBA location, a market code that is none) become this route's. */
async function needOf(query: FbaSendQtyQuery): Promise<FbaSendQtyAnswer> {
  try {
    return await computeFbaSendQty(query)
  } catch (error) {
    if (error instanceof FbaSendQtyError) throw new FbaSendError('REFUSED', error.message)
    throw error
  }
}

/** The Amazon SKU and the unit weight, as the send window reads them. */
async function factsOf(productIds: string[], from: string, market: string): Promise<Map<string, FbaSendSku>> {
  const out = new Map<string, FbaSendSku>()
  for (let i = 0; i < productIds.length; i += FBA_SEND_MAX_SKUS) {
    const chunk = await readSendDraft({ productIds: productIds.slice(i, i + FBA_SEND_MAX_SKUS), from, market })
    for (const sku of chunk.skus) out.set(sku.productId, sku)
  }
  return out
}
