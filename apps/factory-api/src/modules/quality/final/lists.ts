import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { QUALITY_INSPECTIONS_VIEW } from '@nexus/factory-domain/quality/final/permissions'
import { inspectionLabel, inspectionOverdue, type InspectionStatus } from '@nexus/factory-domain/quality/final/rules'
import { lotBasketsOf } from '@nexus/factory-domain/quality/final/lots'
import { inspectionHold, judgedAgain } from '@nexus/factory-domain/quality/release/rules'
// B-W2b-127: the units counted on a plan (the counter's system entry).
import { inspectedNow } from '@nexus/factory-domain/quality/final/plan'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { sitesToday } from '../../../core/today'
import { officeOf } from './access'
// B-PR-06: the brand wall (an inspection follows its work order's customer).
import { workOrderWhere } from '../../production/work-orders/scope'
import { finalBar } from '../inspections-bar' // N33
import { assignedView, assigneeNames } from './assign'
import { decidedChecksOf, INSPECTION_COLUMNS, type InspectionRow, type Reader } from './store'
import { serverClock } from '../../../core/time'

/**
 * The Inspections list (B-W1-45; A2 SCR-075; design quality.inspections qi-grid; Owner answer Q3 (a): goods on hold are
 * reached from here before the Holds page of W2a): newest first, within the caller's companies and sites; `onHold`
 * keeps the inspections through which a work order's garments are on hold (its newest decided inspection FAILED, or its
 * released garments were taken back since), `waitingRelease` the four-eyes queue (PASSED with garments still to release).
 */

export interface InspectionQuery {
  readonly companyId?: string | undefined
  readonly siteId?: string | undefined
  readonly workOrderId?: string | undefined
  /** B-PR-06: the customer filter. */
  readonly partyId?: string | undefined
  readonly status?: InspectionStatus | undefined
  readonly onHold?: boolean | undefined
  readonly waitingRelease?: boolean | undefined
  /** W2a (B-W2a-67): FAILED, the newest decided of its work order, no hold and no NCR from it yet. */
  readonly failedUndecided?: boolean | undefined
  /** W2a: assigned to the caller, or open and assigned to nobody. */
  readonly assigned?: 'me' | 'none' | undefined
  /** B-W2b-17: open and past its due time. */
  readonly overdue?: boolean | undefined
  /** B-W2b-127: a correction of its signed result was countersigned (design qi-grid "Amended results"). */
  readonly amended?: boolean | undefined
  /** N33: the filter bar's term. */
  readonly f?: string | undefined
  readonly limit: number
}

/** The workers linked to the caller's office user (an assignment to the caller's floor self is theirs too). */
const linkedWorkersOf = (caller: CommandCaller, userId: string): Promise<string[]> => caller.withClient(async (db) => (await db.worker.findMany({ where: { userId }, select: { id: true } })).map((row) => row.id))

export async function listInspections(caller: CommandCaller, query: InspectionQuery) {
  const context = officeOf(caller)
  // B-PR-06: its company and site, and its work order's customer (B-PR-03's workOrderWhere: a work order of no customer, or
  // mixed before the rule, only for who reaches every customer).
  const scope: Prisma.InspectionWhereInput = {
    AND: [scopeWhere(actorOf(context), QUALITY_INSPECTIONS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.InspectionWhereInput, { workOrder: { is: workOrderWhere(actorOf(context), QUALITY_INSPECTIONS_VIEW) } }],
  }
  const filter: Prisma.InspectionWhereInput = {
    ...(query.companyId ? { companyId: query.companyId } : {}),
    ...(query.siteId ? { siteId: query.siteId } : {}),
    ...(query.workOrderId ? { workOrderId: query.workOrderId } : {}),
    ...(query.partyId ? { workOrder: { is: { partyId: query.partyId } } } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.onHold ? { status: { in: ['PASSED', 'FAILED'] } } : {}),
    ...(query.waitingRelease ? { status: 'PASSED' } : {}),
    ...(query.failedUndecided ? { status: 'FAILED' } : {}),
    ...(query.assigned === 'me' ? { OR: [{ assignedInspectorId: context.actorId }, { assignedInspectorWorkerId: { in: await linkedWorkersOf(caller, context.actorId) } }] } : {}),
    ...(query.assigned === 'none' ? { status: 'OPEN', assignedInspectorId: null, assignedInspectorWorkerId: null } : {}),
    ...(query.overdue ? { status: 'OPEN', dueAt: { lt: new Date() } } : {}),
    ...(query.amended ? { amendments: { some: { kind: 'SIGNED' } } } : {}),
  }
  const where: Prisma.InspectionWhereInput = { AND: [scope, filter, finalBar(context, query.f, await caller.withClient((client) => sitesToday(client, serverClock.now())))] }
  // Decided in code, after the read. N33: read 1,000 at a time until the page is full or none is left (it stopped at the newest 1,000
  // before, so an older inspection still waiting for its release was not shown).
  const filtered = Boolean(query.onHold || query.waitingRelease || query.failedUndecided)
  const take = filtered ? 1000 : query.limit
  return caller.withClient(async (db) => {
    const out: Awaited<ReturnType<typeof viewsOf>> = []
    for (let skip = 0; ; skip += take) {
      const rows = await db.inspection.findMany({ where, select: INSPECTION_COLUMNS, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take })
      out.push(...(await viewsOf(db, rows, query, query.limit - out.length)))
      if (!filtered || rows.length < take || out.length >= query.limit) return { inspections: out }
    }
  })
}

/** The inspections as the list says them; the views decided in code (`onHold`, `waitingRelease`, `failedUndecided`) keep theirs. At most `limit`. */
async function viewsOf(db: Reader, rows: readonly InspectionRow[], query: Pick<InspectionQuery, 'onHold' | 'waitingRelease' | 'failedUndecided'>, limit: number) {
  const orderIds = [...new Set(rows.map((row) => row.workOrderId))]
  const numbers = new Map((await db.workOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true } })).map((row) => [row.id, row.number]))
  // Each work order's inspections (their place, and the newest decided one).
  const siblings = new Map<string, Pick<InspectionRow, 'id' | 'status' | 'decidedAt' | 'createdAt' | 'bundleId' | 'lotSize' | 'lotBaskets'>[]>()
  for (const row of await db.inspection.findMany({ where: { workOrderId: { in: orderIds } }, select: { id: true, workOrderId: true, status: true, decidedAt: true, createdAt: true, bundleId: true, lotSize: true, lotBaskets: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })) {
    siblings.set(row.workOrderId, [...(siblings.get(row.workOrderId) ?? []), row])
  }
  const releases = await db.qualityRelease.findMany({ where: { inspectionId: { in: rows.map((row) => row.id) } }, select: { id: true, inspectionId: true, quantity: true } })
  const reversals = releases.length ? await db.qualityReleaseReversal.groupBy({ by: ['releaseId'], where: { releaseId: { in: releases.map((release) => release.id) } }, _sum: { quantity: true }, _max: { reversedAt: true } }) : []
  const reversedOf = new Map(reversals.map((row) => [row.releaseId, row._sum.quantity ?? 0]))
  const reversedAt = new Map(reversals.map((row) => [row.releaseId, row._max.reversedAt]))
  // Only a check of the same garments lifts a hold (quality/release judgedAgain): the decided checks of each work order that has one to judge.
  const checksOf = new Map<string, Awaited<ReturnType<typeof decidedChecksOf>>>()
  for (const workOrderId of new Set(rows.filter((row) => row.status === 'FAILED' || releases.some((release) => release.inspectionId === row.id && (reversedOf.get(release.id) ?? 0) > 0)).map((row) => row.workOrderId))) {
    checksOf.set(workOrderId, await decidedChecksOf(db, siblings.get(workOrderId) ?? []))
  }
  // W2a: the holds placed from each inspection (any state) and the NCRs raised from or linked to it (not cancelled).
  const inspectionIds = rows.map((row) => row.id)
  const holdsOf = new Map<string, number>()
  for (const hold of await db.qualityHold.findMany({ where: { sourceType: 'Inspection', sourceId: { in: inspectionIds } }, select: { sourceId: true } })) {
    if (hold.sourceId) holdsOf.set(hold.sourceId, (holdsOf.get(hold.sourceId) ?? 0) + 1)
  }
  const ncrsOf = new Map<string, Set<string>>()
  const addNcr = (inspectionId: string | null, ncrId: string) => {
    if (!inspectionId) return
    ncrsOf.set(inspectionId, new Set([...(ncrsOf.get(inspectionId) ?? []), ncrId]))
  }
  for (const ncr of await db.nonconformance.findMany({ where: { sourceType: 'Inspection', sourceId: { in: inspectionIds }, stage: { not: 'CANCELLED' } }, select: { id: true, sourceId: true } })) addNcr(ncr.sourceId, ncr.id)
  const links = await db.ncrLink.findMany({ where: { recordType: 'Inspection', recordId: { in: inspectionIds } }, select: { ncrId: true, recordId: true } })
  if (links.length) {
    const live = new Set((await db.nonconformance.findMany({ where: { id: { in: links.map((link) => link.ncrId) }, stage: { not: 'CANCELLED' } }, select: { id: true } })).map((ncr) => ncr.id))
    for (const link of links) if (live.has(link.ncrId)) addNcr(link.recordId, link.ncrId)
  }
  const names = await assigneeNames(db, rows)
  // B-W2b-127: each row's plan version (code and number), and which rows have a countersigned correction.
  const versionIds = [...new Set(rows.map((row) => row.planVersionId).filter((id): id is string => id !== null))]
  const versions = new Map((versionIds.length ? await db.inspectionPlanVersion.findMany({ where: { id: { in: versionIds } }, select: { id: true, number: true, plan: { select: { code: true } } } }) : []).map((row) => [row.id, { code: row.plan.code, number: row.number }]))
  const amendedIds = new Set(inspectionIds.length ? (await db.inspectionAmendment.findMany({ where: { inspectionId: { in: inspectionIds }, kind: 'SIGNED' }, select: { inspectionId: true }, distinct: ['inspectionId'] })).map((row) => row.inspectionId) : [])
  const out = []
  for (const row of rows) {
    const list = siblings.get(row.workOrderId) ?? []
    const own = releases.filter((release) => release.inspectionId === row.id)
    const released = own.reduce((sum, release) => sum + release.quantity, 0)
    const reversed = own.reduce((sum, release) => sum + (reversedOf.get(release.id) ?? 0), 0)
    const since = row.status === 'FAILED' ? row.decidedAt : own.reduce<Date | null>((last, release) => { const at = reversedAt.get(release.id) ?? null; return at && (!last || at > last) ? at : last }, null)
    const hold = inspectionHold({ status: row.status, reversed, judgedAgain: since === null || judgedAgain({ since, bundleId: row.bundleId, baskets: lotBasketsOf(row.lotBaskets).map((basket) => basket.bundleId), garments: row.status === 'FAILED' ? row.lotSize : reversed }, (checksOf.get(row.workOrderId) ?? []).filter((check) => check.id !== row.id), false) })
    const toRelease = row.status === 'PASSED' ? Math.max(0, row.lotSize - released) : 0
    const holds = holdsOf.get(row.id) ?? 0
    const ncrs = ncrsOf.get(row.id)?.size ?? 0
    const undecided = row.status === 'FAILED' && hold.onHold && holds === 0 && ncrs === 0
    if (query.onHold && !hold.onHold) continue
    if (query.waitingRelease && (toRelease === 0 || hold.onHold)) continue
    if (query.failedUndecided && !undecided) continue
    out.push({
      id: row.id,
      inspectionNumber: row.number,
      label: inspectionLabel(numbers.get(row.workOrderId) ?? '', list.findIndex((entry) => entry.id === row.id) + 1, row.number),
      workOrderId: row.workOrderId,
      number: numbers.get(row.workOrderId) ?? '',
      companyId: row.companyId,
      siteId: row.siteId,
      status: row.status,
      lotSize: row.lotSize,
      sampleSize: row.sampleSize,
      computedResult: row.computedResult,
      overridden: row.overrideReason !== null,
      inspector: { kind: row.inspectorWorkerId ? ('FLOOR' as const) : ('OFFICE' as const), workerId: row.inspectorWorkerId, userId: row.inspectorUserId },
      released,
      reversed,
      toRelease,
      onHold: hold.onHold,
      holdWords: hold.words,
      // A worker is never named in a list (Owner answer W1): the inspection's own page names them.
      assigned: assignedView(row, names, false),
      /** B-W2b-17: by when it is due, and whether it is past it. */
      dueAt: row.dueAt ? toUtcIso(row.dueAt) : null,
      overdue: inspectionOverdue(row, new Date()),
      holds,
      ncrs,
      undecided,
      version: row.version,
      decidedAt: row.decidedAt ? toUtcIso(row.decidedAt) : null,
      createdAt: toUtcIso(row.createdAt),
      // B-W2b-127: the plan version, the units counted on a plan (B-W2b-97's counter), a countersigned correction.
      planVersion: row.planVersionId ? (versions.get(row.planVersionId) ?? null) : null,
      inspected: row.planVersionId ? inspectedNow(row) : null,
      amended: amendedIds.has(row.id),
    })
    if (out.length >= limit) break
  }
  return out
}
