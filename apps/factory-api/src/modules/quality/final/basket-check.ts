import { answersPackaging } from '@nexus/factory-domain/quality/final/tiles'
import type { PageWhy } from '@nexus/factory-domain/quality/release/basket'
import { applicablePlans } from '@nexus/factory-domain/quality/final/plan'
import type { LabelHeader } from '../../production/serials/store'
import { checklistAnswers } from './inspections'
import { finalPlans, workOrderFacts } from './plan'
import type { Reader } from './store'

/**
 * The final check of ONE basket, as the basket's page and the Quality check page read it (production/baskets/check-once.ts writes it).
 *
 *   checkWayOf        how the garments of a work order are checked at the quality step: on the basket's page with its points (TILES), or
 *                     on the inspection's own page as before (PAGE) — a sampling plan applies (its checks and measures are recorded there), or
 *                     a check of the whole lot is under way: an open one is finished, a passed one is released from, first.
 *   standingChecksOf  the check that stands for each basket: the newest PASSED one naming the basket, signed since it was last sent back,
 *                     and its release. One whose release was taken back is used up: a garment is released again only from a new check.
 */

export type CheckWay = { readonly way: 'TILES' } | { readonly way: 'PAGE'; readonly why: PageWhy; readonly inspectionId: string | null }

/** A sampling plan applies to the final check of this work order. */
export async function planApplies(db: Reader, header: Pick<LabelHeader, 'id' | 'styleId' | 'companyId'>): Promise<boolean> {
  const plans = await finalPlans(db, header.companyId)
  return plans.length > 0 && applicablePlans(plans, (await workOrderFacts(db, header)).facts).suggestedId !== null
}

/** The check of the whole lot that is under way: open, or passed with garments of it still to release. Null: none. */
export async function lotCheckOf(db: Reader, workOrderId: string): Promise<{ readonly why: 'OPEN_CHECK' | 'PASSED_CHECK'; readonly inspectionId: string } | null> {
  const lots = await db.inspection.findMany({ where: { workOrderId, bundleId: null, status: { in: ['OPEN', 'PASSED'] } }, select: { id: true, status: true, lotSize: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const open = lots.find((row) => row.status === 'OPEN')
  if (open) return { why: 'OPEN_CHECK', inspectionId: open.id }
  if (lots.length === 0) return null
  const released = new Map((await db.qualityRelease.groupBy({ by: ['inspectionId'], where: { inspectionId: { in: lots.map((row) => row.id) } }, _sum: { quantity: true } })).map((row) => [row.inspectionId, row._sum.quantity ?? 0]))
  const left = lots.find((row) => row.lotSize > (released.get(row.id) ?? 0))
  return left ? { why: 'PASSED_CHECK', inspectionId: left.id } : null
}

export async function checkWayOf(db: Reader, header: Pick<LabelHeader, 'id' | 'styleId' | 'companyId'>): Promise<CheckWay> {
  const lot = await lotCheckOf(db, header.id)
  if (lot) return { way: 'PAGE', ...lot }
  return (await planApplies(db, header)) ? { way: 'PAGE', why: 'PLAN', inspectionId: null } : { way: 'TILES' }
}

export interface StandingCheck {
  readonly inspectionId: string
  readonly number: string | null
  readonly decidedAt: Date
  readonly inspectorWorkerId: string | null
  readonly inspectorUserId: string | null
  /** Passed over a point that was not quite good, in words. */
  readonly overrideReason: string | null
  readonly answersPackaging: boolean
  readonly release: { readonly id: string; readonly number: string | null; readonly releasedAt: Date; readonly releasedByWorkerId: string | null; readonly releasedById: string | null; readonly quantity: number } | null
}

export async function standingChecksOf(db: Reader, baskets: readonly { readonly bundleId: string; readonly sentBackAt: Date | null }[]): Promise<Map<string, StandingCheck>> {
  const ids = baskets.map((basket) => basket.bundleId)
  if (ids.length === 0) return new Map()
  const checks = await db.inspection.findMany({
    where: { bundleId: { in: ids }, status: 'PASSED' },
    select: { id: true, number: true, bundleId: true, decidedAt: true, inspectorWorkerId: true, inspectorUserId: true, overrideReason: true, checklist: true },
    orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
  })
  if (checks.length === 0) return new Map()
  const releases = await db.qualityRelease.findMany({ where: { inspectionId: { in: checks.map((check) => check.id) } }, select: { id: true, number: true, inspectionId: true, releasedAt: true, releasedByWorkerId: true, releasedById: true, quantity: true } })
  const takenBack = new Set((releases.length ? await db.qualityReleaseReversal.findMany({ where: { releaseId: { in: releases.map((release) => release.id) } }, select: { releaseId: true } }) : []).map((row) => row.releaseId))
  return new Map(
    baskets.flatMap(({ bundleId, sentBackAt }) => {
      const check = checks.find((row) => row.bundleId === bundleId)
      if (!check || !check.decidedAt || (sentBackAt !== null && check.decidedAt.getTime() <= sentBackAt.getTime())) return []
      const release = releases.find((row) => row.inspectionId === check.id) ?? null
      if (release && takenBack.has(release.id)) return []
      const { id, bundleId: _bundleId, checklist, decidedAt, ...rest } = check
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

/** The baskets whose release still stands, whenever it was made (a released basket is not sent back before its release is taken back). */
export async function releasedBaskets(db: Reader, bundleIds: readonly string[]): Promise<Set<string>> {
  if (bundleIds.length === 0) return new Set()
  const rows = await db.qualityRelease.findMany({ where: { bundleId: { in: [...bundleIds] }, reversals: { none: {} } }, select: { bundleId: true } })
  return new Set(rows.flatMap((row) => (row.bundleId ? [row.bundleId] : [])))
}

/** The work order's newest check of the whole lot passed without the packaging answers: packing ticks them. */
export async function lotLeavesPackaging(db: Reader, workOrderId: string): Promise<boolean> {
  const lot = await db.inspection.findFirst({ where: { workOrderId, bundleId: null, planVersionId: null, status: 'PASSED' }, select: { checklist: true }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] })
  return lot !== null && !answersPackaging(checklistAnswers(lot.checklist))
}
