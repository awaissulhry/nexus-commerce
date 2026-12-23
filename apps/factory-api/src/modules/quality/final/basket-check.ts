import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { checkedOperationOf, type ScanOperation, type ScanRefusal } from '@nexus/factory-domain/production/scans/rules'
import { answersPackaging, checkedBasketOf, leavesPackaging, passStepOf, type CheckedBasket } from '@nexus/factory-domain/quality/final/tiles'
import { checkSignedRefusal, releasedBasketRefusal, type PageWhy } from '@nexus/factory-domain/quality/release/basket'
import type { OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import type { LotBasket } from '@nexus/factory-domain/quality/final/lots'
import { applicablePlans } from '@nexus/factory-domain/quality/final/plan'
import { readEdits, readMoves } from '../../production/baskets/store'
import { readOperationsOf } from '../../production/scans/store'
import type { LabelHeader } from '../../production/serials/store'
import { checklistAnswers } from './inspections'
import { finalPlans, workOrderFacts } from './plan'
import type { Reader } from './store'

/**
 * The final check of ONE basket, as the basket's page and the Quality check page read it (production/baskets/check-once.ts writes it).
 *
 *   checkWayOf        how the garments of a work order are checked at the quality step: on the basket's page with its points (TILES), or
 *                     on the inspection's own page as before (PAGE) — a sampling plan applies (its checks and measures are recorded there), or
 *                     a check of the whole lot is under way: an open one is finished, a passed one is released from, first; or the basket
 *                     was released with such a check before and came back: that release is taken back first (oldReleasesOf).
 *   standingChecksOf  is a signed check still good for its basket? The ONE answer of every screen, of the press and of the release (./facts.ts
 *                     cellGate): the newest PASSED check naming the basket, signed since its garments were last before the quality step of
 *                     its own route (factory-domain quality/final/tiles checkedBasketOf), and its release. One whose release was taken back,
 *                     or whose report was (the inspector's undo), is used up: garments are released again only from a new check. A writer
 *                     asks it behind the basket's scan lock (production/scans/store lockBundleScans: every move, report and route edit
 *                     of the basket takes it).
 */

export type CheckWay = { readonly way: 'TILES' } | { readonly way: 'PAGE'; readonly why: PageWhy; readonly inspectionId: string | null }

/**
 * The work orders whose garments are not checked on the basket, each with how: the check of the whole order that is under way (the newest open one, else one
 * that passed with garments still to release), or their plan. For many at once: a page over every order on the floor asks it (./waits-inspection.ts).
 */
export async function orderChecksOf(db: Reader, workOrderIds: readonly string[]): Promise<Map<string, OrderCheck>> {
  const found = new Map<string, OrderCheck>()
  const lots = await db.inspection.findMany({ where: { workOrderId: { in: [...workOrderIds] }, bundleId: null, status: { in: ['OPEN', 'PASSED'] } }, select: { id: true, status: true, lotSize: true, workOrderId: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const done = lots.length === 0 ? [] : await db.qualityRelease.groupBy({ by: ['inspectionId'], where: { inspectionId: { in: lots.map((lot) => lot.id) } }, _sum: { quantity: true } })
  for (const lot of lots) {
    // One whose garments are all released is over: more garments of the order need a check of their own.
    if (lot.status === 'PASSED' && lot.lotSize <= (done.find((row) => row.inspectionId === lot.id)?._sum.quantity ?? 0)) continue
    const before = found.get(lot.workOrderId)
    if (!before || (before.why === 'PASSED_CHECK' && lot.status === 'OPEN')) found.set(lot.workOrderId, { why: lot.status === 'OPEN' ? 'OPEN_CHECK' : 'PASSED_CHECK', inspectionId: lot.id })
  }
  const rest = workOrderIds.filter((id) => !found.has(id))
  if (rest.length === 0) return found
  const orders = await db.workOrder.findMany({ where: { id: { in: rest } }, select: { id: true, styleId: true, companyId: true } })
  for (const companyId of new Set(orders.map((order) => order.companyId))) {
    const plans = await finalPlans(db, companyId)
    if (plans.length === 0) continue
    for (const order of orders.filter((one) => one.companyId === companyId)) {
      if (applicablePlans(plans, (await workOrderFacts(db, order)).facts).suggestedId !== null) found.set(order.id, { why: 'PLAN', inspectionId: null })
    }
  }
  return found
}

/**
 * The baskets that were released with a check of the whole order (it names no basket) and came back to be mended since, while that release
 * still counts their garments: each with the check it was released from. Released again, a garment would be released twice; so the office
 * takes the old release back first, then the basket is checked on its own page. A release that names no basket says only how many: what
 * was taken back of the cell is counted against every basket of it that came back, each with the garments its quality step called good; when
 * nothing of the cell stays released, none of them waits.
 */
export async function oldReleasesOf(db: Reader, workOrderId: string): Promise<Map<string, string>> {
  const releases = await db.qualityRelease.findMany({ where: { workOrderId, bundleId: null }, select: { id: true, workOrderSizeId: true, inspectionId: true, quantity: true, releasedAt: true, inspection: { select: { decidedAt: true } } }, orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }] })
  if (releases.length === 0) return new Map()
  const reversed = await db.qualityReleaseReversal.groupBy({ by: ['workOrderSizeId'], where: { releaseId: { in: releases.map((release) => release.id) } }, _sum: { quantity: true } })
  const bundles = await db.bundle.findMany({ where: { workOrderId, status: 'ACTIVE', part: null, workOrderSizeId: { in: [...new Set(releases.map((release) => release.workOrderSizeId))] } }, select: { id: true, workOrderSizeId: true, quantity: true } })
  const ids = bundles.map((bundle) => bundle.id)
  const moves = await readMoves(db, ids)
  const edits = await readEdits(db, ids)
  const operations = (await readOperationsOf(db, [workOrderId])).get(workOrderId) ?? []
  const reports = ids.length === 0 ? [] : await db.operationScan.findMany({ where: { bundleId: { in: ids }, kind: 'REPORT' }, select: { bundleId: true, workOrderOperationId: true, serverTime: true, goodQuantity: true } })
  const back = bundles.flatMap((bundle) => {
    const { passStepId, since } = checkedBasketOf(bundle.id, basketRoute(operations, edits.get(bundle.id) ?? []), moves.get(bundle.id) ?? [])
    const own = reports.filter((report) => report.bundleId === bundle.id && report.workOrderOperationId === passStepId)
    const first = own.map((report) => report.serverTime.getTime())
    // It had passed the quality step when that check was signed, and it went back after the release.
    const old = since === null || first.length === 0 ? undefined : releases.find((release) => release.workOrderSizeId === bundle.workOrderSizeId && release.releasedAt.getTime() < since.getTime() && Math.min(...first) <= (release.inspection.decidedAt ?? release.releasedAt).getTime())
    return old ? [{ ...bundle, quantity: Math.min(bundle.quantity, Math.max(...own.map((report) => report.goodQuantity))), inspectionId: old.inspectionId }] : []
  })
  return new Map(
    back.flatMap((bundle) => {
      const asked = back.filter((other) => other.workOrderSizeId === bundle.workOrderSizeId).reduce((sum, other) => sum + other.quantity, 0)
      const taken = reversed.find((row) => row.workOrderSizeId === bundle.workOrderSizeId)?._sum.quantity ?? 0
      const released = releases.reduce((sum, release) => sum + (release.workOrderSizeId === bundle.workOrderSizeId ? release.quantity : 0), 0)
      return taken < Math.min(asked, released) ? [[bundle.id, bundle.inspectionId] as const] : []
    }),
  )
}

/** How the garments of a work order are checked; `bundleId`: this basket of it. */
export async function checkWayOf(db: Reader, header: Pick<LabelHeader, 'id' | 'styleId' | 'companyId'>, bundleId?: string): Promise<CheckWay> {
  const check = (await orderChecksOf(db, [header.id])).get(header.id)
  if (check && check.inspectionId !== null) return { way: 'PAGE', ...check }
  const old = bundleId === undefined ? undefined : (await oldReleasesOf(db, header.id)).get(bundleId)
  if (old) return { way: 'PAGE', why: 'OLD_RELEASE', inspectionId: old }
  return check ? { way: 'PAGE', ...check } : { way: 'TILES' }
}

export interface StandingCheck {
  readonly inspectionId: string
  readonly number: string | null
  readonly decidedAt: Date
  readonly inspectorWorkerId: string | null
  readonly inspectorUserId: string | null
  /** The garments it judged. */
  readonly lotSize: number
  /** Passed over a point that was not quite good, in words. */
  readonly overrideReason: string | null
  readonly answersPackaging: boolean
  readonly release: { readonly id: string; readonly number: string | null; readonly releasedAt: Date; readonly releasedByWorkerId: string | null; readonly releasedById: string | null; readonly quantity: number } | null
}

export async function standingChecksOf(db: Reader, baskets: readonly CheckedBasket[]): Promise<Map<string, StandingCheck>> {
  const ids = baskets.flatMap((basket) => (basket.passStepId === null ? [] : [basket.bundleId]))
  if (ids.length === 0) return new Map()
  const checks = await db.inspection.findMany({
    where: { bundleId: { in: ids }, status: 'PASSED' },
    select: { id: true, number: true, bundleId: true, decidedAt: true, inspectorWorkerId: true, inspectorUserId: true, lotSize: true, overrideReason: true, checklist: true },
    orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
  })
  if (checks.length === 0) return new Map()
  const releases = await db.qualityRelease.findMany({ where: { inspectionId: { in: checks.map((check) => check.id) } }, select: { id: true, number: true, inspectionId: true, releasedAt: true, releasedByWorkerId: true, releasedById: true, quantity: true } })
  const takenBack = new Set((releases.length ? await db.qualityReleaseReversal.findMany({ where: { releaseId: { in: releases.map((release) => release.id) } }, select: { releaseId: true } }) : []).map((row) => row.releaseId))
  const undone = await db.operationScan.findMany({ where: { kind: 'UNDO', bundleId: { in: checks.map((check) => check.bundleId!) } }, select: { bundleId: true, workOrderOperationId: true, serverTime: true } })
  return new Map(
    baskets.flatMap(({ bundleId, passStepId, upTo, since }) => {
      const check = passStepId === null ? undefined : checks.find((row) => row.bundleId === bundleId)
      const decidedAt = check?.decidedAt
      if (!check || !decidedAt || (since !== null && decidedAt.getTime() <= since.getTime())) return []
      if (undone.some((row) => row.bundleId === bundleId && upTo.includes(row.workOrderOperationId) && row.serverTime.getTime() > decidedAt.getTime())) return []
      const release = releases.find((row) => row.inspectionId === check.id) ?? null
      if (release && takenBack.has(release.id)) return []
      const { id, bundleId: _bundleId, checklist, decidedAt: _decidedAt, ...rest } = check
      const standing: StandingCheck = {
        ...rest,
        inspectionId: id,
        decidedAt,
        answersPackaging: answersPackaging(checklistAnswers(checklist)),
        release: release ? { id: release.id, number: release.number, releasedAt: release.releasedAt, releasedByWorkerId: release.releasedByWorkerId, releasedById: release.releasedById, quantity: release.quantity } : null,
      }
      return [[bundleId, standing] as const]
    }),
  )
}

/** The same for baskets whose route and moves the caller has not read. */
export async function standingChecksOfBaskets(db: Reader, baskets: readonly { readonly bundleId: string; readonly workOrderId: string }[]): Promise<Map<string, StandingCheck>> {
  return baskets.length === 0 ? new Map() : standingChecksOf(db, await checkedBasketsOf(db, baskets))
}

/** `stepOf`: the step they are judged at (an inspection of a lot: the checked step of any routing). */
async function checkedBasketsOf(db: Reader, baskets: readonly { readonly bundleId: string; readonly workOrderId: string }[], stepOf: (route: readonly ScanOperation[]) => ScanOperation | null = passStepOf): Promise<CheckedBasket[]> {
  const ids = baskets.map((basket) => basket.bundleId)
  const moves = await readMoves(db, ids)
  const edits = await readEdits(db, ids)
  const operations = await readOperationsOf(db, baskets.map((basket) => basket.workOrderId))
  return baskets.map(({ bundleId, workOrderId }) => {
    const route = basketRoute(operations.get(workOrderId) ?? [], edits.get(bundleId) ?? [])
    return checkedBasketOf(bundleId, route, moves.get(bundleId) ?? [], stepOf(route))
  })
}

/** Of the baskets an inspection of a lot named, the ones that did not go back since it was opened, and of which no report was taken back: what it looked at still stands. */
export async function stillAsThen(db: Reader, workOrderId: string, lot: readonly LotBasket[]): Promise<LotBasket[]> {
  if (lot.length === 0) return []
  const baskets = new Map((await checkedBasketsOf(db, lot.map(({ bundleId }) => ({ bundleId, workOrderId })), checkedOperationOf)).map((basket) => [basket.bundleId, basket]))
  const undone = await db.operationScan.findMany({ where: { kind: 'UNDO', bundleId: { in: [...baskets.keys()] } }, select: { bundleId: true, workOrderOperationId: true, serverTime: true } })
  return lot.filter(({ bundleId, at }) => {
    const basket = baskets.get(bundleId)
    const then = Date.parse(at)
    if (!basket || (basket.since !== null && then <= basket.since.getTime())) return false
    return !undone.some((row) => row.bundleId === bundleId && basket.upTo.includes(row.workOrderOperationId) && row.serverTime.getTime() > then)
  })
}

/** The code of the basket a signed check of ONE basket no longer speaks of; null: it still does, or it is a check of the whole lot. */
export async function outdatedCheckOf(db: Reader, inspection: { readonly id: string; readonly status: string; readonly bundleId: string | null; readonly workOrderId: string }): Promise<string | null> {
  const { bundleId, workOrderId } = inspection
  if (bundleId === null || inspection.status !== 'PASSED') return null
  const standing = (await standingChecksOfBaskets(db, [{ bundleId, workOrderId }])).get(bundleId)
  if (standing?.inspectionId === inspection.id) return null
  return (await db.bundle.findUnique({ where: { id: bundleId }, select: { code: true } }))?.code ?? ''
}

/** Why garments of this basket are not scrapped, sent to rework or split off now: its final check stands for all of them. Null: they may be. Asked behind the basket's lock. */
export async function checkStopsParting(db: Reader, basket: { readonly id: string; readonly code: string; readonly workOrderId: string }): Promise<ScanRefusal | null> {
  if ((await releasedBaskets(db, [basket.id])).has(basket.id)) return releasedBasketRefusal(basket.code)
  return (await standingChecksOfBaskets(db, [{ bundleId: basket.id, workOrderId: basket.workOrderId }])).has(basket.id) ? checkSignedRefusal(basket.code) : null
}

/**
 * The baskets whose release still stands, whenever it was made (a released basket is not sent back before its release is taken back). One
 * the office took back in part (the rest is on a shipment) is open again: what is in the house of it is checked again.
 */
export async function releasedBaskets(db: Reader, bundleIds: readonly string[]): Promise<Set<string>> {
  if (bundleIds.length === 0) return new Set()
  const rows = await db.qualityRelease.findMany({ where: { bundleId: { in: [...bundleIds] }, reversals: { none: {} } }, select: { bundleId: true } })
  return new Set(rows.flatMap((row) => (row.bundleId ? [row.bundleId] : [])))
}

/** A check of the whole lot passed without the packaging answers: packing ticks them (nobody knows which lot a basket was in: one is enough). */
export async function lotLeavesPackaging(db: Reader, workOrderId: string): Promise<boolean> {
  const lots = await db.inspection.findMany({ where: { workOrderId, bundleId: null, planVersionId: null, status: 'PASSED' }, select: { checklist: true } })
  return lots.some((lot) => leavesPackaging(checklistAnswers(lot.checklist)))
}

/** Garments of this basket that are released and not taken back (all of them, none, or the rest that is on a shipment). */
export async function netReleasedOf(db: Reader, bundleId: string): Promise<number> {
  const releases = await db.qualityRelease.findMany({ where: { bundleId }, select: { quantity: true, reversals: { select: { quantity: true } } } })
  return releases.reduce((sum, release) => sum + release.quantity - release.reversals.reduce((back, reversal) => back + reversal.quantity, 0), 0)
}
