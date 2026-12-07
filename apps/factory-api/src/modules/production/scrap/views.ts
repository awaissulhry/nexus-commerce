import type { Prisma } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { businessDate, businessDayStart, toUtcIso } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { ReworkStatus } from '@nexus/factory-domain/production/rework/rules'
import { PRODUCTION_SCRAP_VIEW } from '@nexus/factory-domain/production/scrap/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { readCellLabels, scrapFactsOf, scrapMaterials, type Reader, type ScrapFacts, type ScrapMaterial } from './store'
// B-W2b-53 (MES-128): each scan's scrap approval, the waiting filter and tile.
import { approvalsOf, officeWaiting, type ApprovalView } from './over-limit'
import { workOrderWhere } from '../work-orders/scope' // B-PR-05
import { customerOfRow, workOrderCustomers } from '../work-orders/customers' // F-PR-02

/**
 * Scrap & rework, the office's read (B-W2a-13; MES-129, MES-130, MES-126; design production.scrap "Scrap tiles" and the
 * "Scrap and rework" grid): every scrapped garment with its reason, the operation and bundle, and the leather it held
 * per lot and hide (the area, and its value with the cost grain), and every rework order; each with its replacements.
 * Rows come from the scans' scrap lines (a standing REPORT or CORRECTION: an undone or corrected scan counts no more),
 * the scrap of finished rework, and the rework orders. Per work order, bundle, operation and station: never per person
 * (Statuto dei Lavoratori art. 4).
 */

function officeOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  return context
}

const unique = (values: readonly (string | null | undefined)[]) => [...new Set(values.filter((value): value is string => typeof value === 'string'))]

export interface ScrapQuery {
  readonly siteId?: string | undefined
  readonly workOrderId?: string | undefined
  /** From and to instants (serverTime of the scan, doneAt of the rework). */
  readonly from?: Date | undefined
  readonly to?: Date | undefined
  readonly kind?: 'SCRAP' | 'REWORK' | undefined
  /** B-W2b-53: only the scans whose scrap waits for the team leader's approval. */
  readonly approval?: 'WAITING' | undefined
  /** B-PR-05: one customer's rows (inside the caller's reach). */
  readonly partyId?: string | undefined
  readonly limit: number
}

interface Row {
  readonly id: string
  readonly kind: 'SCRAP' | 'REWORK'
  readonly source: { readonly type: 'SCAN' | 'REWORK'; readonly id: string }
  readonly at: Date
  readonly companyId: string
  readonly siteId: string
  readonly workOrderId: string
  readonly bundleId: string | null
  readonly operationId: string | null
  readonly cellId: string
  readonly pieces: number
  readonly reasonCode: string
  readonly stationId: string | null
  readonly status: ReworkStatus | null
  /** B-W2b-53: a scan's scrap above the site's limit (null: none needed, or a rework's). */
  readonly approval: ApprovalView | null
}

/** GET /production/scrap: the newest rows first (at most `limit`), with the tiles of the same scope. */
/** owr-s5-gh-server-p2 (S5-19): a period's bounds on one instant column. */
const period = (from: Date | undefined | null, to: Date | undefined | null): { gte?: Date; lt?: Date } => ({ ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) })
const within = (at: Date, from: Date | undefined | null, to: Date | undefined | null): boolean => (!from || at >= from) && (!to || at < to)

export async function scrapList(caller: CommandCaller, query: ScrapQuery) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const withCost = heldGrains(actor).has('cost')
  // B-PR-05 (the brand wall): every row through its work order (company, site and customer), of one customer when asked.
  const scope: Prisma.WorkOrderWhereInput = { AND: [workOrderWhere(actor, PRODUCTION_SCRAP_VIEW), query.partyId ? { partyId: query.partyId } : {}] }
  const filters = [query.siteId ? { siteId: query.siteId } : {}, query.workOrderId ? { workOrderId: query.workOrderId } : {}]
  return caller.withClient(async (db) => {
    const rows: Row[] = []
    // B-W2b-53: the waiting filter narrows the scans to those whose scrap waits (no rework row waits for an approval).
    const waitingIds = query.approval === 'WAITING' ? (await officeWaiting(db, scope, filters)).map((entry) => entry.scan.id) : null
    if (query.kind !== 'REWORK') {
      // The scans that scrapped, standing (no later row voids them), with their scrap lines.
      const scans = await db.operationScan.findMany({
        where: {
          AND: [
            // A scan has no company column: its work order's scope.
            { workOrder: { is: scope } },
            ...filters,
            { kind: { in: ['REPORT', 'CORRECTION'] }, scrapQuantity: { gt: 0 } },
            query.from ? { serverTime: { gte: query.from } } : {},
            query.to ? { serverTime: { lt: query.to } } : {},
            waitingIds ? { id: { in: waitingIds } } : {},
          ],
        },
        select: { id: true, siteId: true, workOrderId: true, bundleId: true, workOrderOperationId: true, stationId: true, serverTime: true, kind: true, scrapQuantity: true, deviceId: true, subcontractReceiptLineId: true },
        orderBy: [{ serverTime: 'desc' }, { id: 'desc' }],
        take: query.limit,
      })
      const voided = new Set((await db.operationScan.findMany({ where: { correctsId: { in: scans.map((scan) => scan.id) } }, select: { correctsId: true } })).map((row) => row.correctsId!))
      const standing = scans.filter((scan) => !voided.has(scan.id))
      const lines = await db.operationScanDefect.findMany({ where: { scanId: { in: standing.map((scan) => scan.id) }, kind: 'SCRAP' }, select: { scanId: true, reasonCode: true, quantity: true } })
      const companies = new Map((await db.workOrder.findMany({ where: { id: { in: unique(standing.map((scan) => scan.workOrderId)) } }, select: { id: true, companyId: true } })).map((row) => [row.id, row.companyId]))
      const cells = new Map((await db.bundle.findMany({ where: { id: { in: unique(standing.map((scan) => scan.bundleId)) } }, select: { id: true, workOrderSizeId: true } })).map((row) => [row.id, row.workOrderSizeId]))
      const approvals = await approvalsOf(db, standing)
      for (const scan of standing) {
        for (const line of lines.filter((row) => row.scanId === scan.id)) {
          rows.push({ id: `scan:${scan.id}:${line.reasonCode}`, kind: 'SCRAP', source: { type: 'SCAN', id: scan.id }, at: scan.serverTime, companyId: companies.get(scan.workOrderId) ?? '', siteId: scan.siteId, workOrderId: scan.workOrderId, bundleId: scan.bundleId, operationId: scan.workOrderOperationId, cellId: cells.get(scan.bundleId) ?? '', pieces: line.quantity, reasonCode: line.reasonCode, stationId: scan.stationId, status: null, approval: approvals.get(scan.id) ?? null })
        }
      }
    }
    // Rework orders (kind REWORK), and the scrap of finished ones (kind SCRAP); none waits for an approval (B-W2b-53).
    const reworks = waitingIds ? [] : await db.reworkOrder.findMany({
      // owr-s5-gh-server-p2 (glitch hunt S5-19): a REWORK row is in the period by its creation, its scrap by doneAt (as the query field
      // and the "Scrap today" tile say): either one brings the rework in, each row is kept by its own instant below.
      where: { AND: [{ workOrder: { is: scope } }, ...filters, query.from || query.to ? { OR: [{ createdAt: period(query.from, query.to) }, { doneAt: period(query.from, query.to) }] } : {}] },
      select: { id: true, companyId: true, siteId: true, workOrderId: true, workOrderSizeId: true, bundleId: true, foundAtOperationId: true, reworkAtOperationId: true, quantity: true, scrapQuantity: true, reasonCode: true, status: true, doneAt: true, createdAt: true },
      orderBy: { id: 'desc' },
      take: query.limit,
    })
    for (const rework of reworks) {
      const base = { companyId: rework.companyId, siteId: rework.siteId, workOrderId: rework.workOrderId, bundleId: rework.bundleId, cellId: rework.workOrderSizeId, reasonCode: rework.reasonCode, stationId: null, approval: null }
      if (query.kind !== 'SCRAP' && within(rework.createdAt, query.from, query.to)) rows.push({ ...base, id: `rework:${rework.id}`, kind: 'REWORK', source: { type: 'REWORK', id: rework.id }, at: rework.createdAt, operationId: rework.foundAtOperationId ?? rework.reworkAtOperationId, pieces: rework.quantity, status: rework.status })
      if (query.kind !== 'REWORK' && rework.status === 'DONE' && rework.scrapQuantity > 0 && within(rework.doneAt!, query.from, query.to)) {
        rows.push({ ...base, id: `rework-scrap:${rework.id}`, kind: 'SCRAP', source: { type: 'REWORK', id: rework.id }, at: rework.doneAt!, operationId: rework.reworkAtOperationId, pieces: rework.scrapQuantity, status: rework.status })
      }
    }
    rows.sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1))
    const page = rows.slice(0, query.limit)
    return { rows: await rowViews(db, page, withCost), tiles: await tilesOf(db, scope, filters) }
  })
}

async function rowViews(db: Reader, rows: readonly Row[], withCost: boolean) {
  const orders = new Map((await db.workOrder.findMany({ where: { id: { in: unique(rows.map((row) => row.workOrderId)) } }, select: { id: true, number: true, status: true, styleId: true } })).map((row) => [row.id, row]))
  // B-W2a-60 (the page's "By reason, operation or style"): each row's style.
  const styles = new Map((await db.style.findMany({ where: { id: { in: unique([...orders.values()].map((order) => order.styleId)) } }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
  const bundles = await db.bundle.findMany({ where: { id: { in: unique(rows.map((row) => row.bundleId)) } }, select: { id: true, code: true, workOrderId: true, workOrderSizeId: true, part: true, cutLogIds: true } })
  const bundleOf = new Map(bundles.map((row) => [row.id, row]))
  const operations = new Map((await db.workOrderOperation.findMany({ where: { id: { in: unique(rows.map((row) => row.operationId)) } }, select: { id: true, seq: true, code: true, name: true } })).map((row) => [row.id, row]))
  const cells = await readCellLabels(db, unique(rows.map((row) => row.cellId)))
  const reasons = new Map((await db.scrapReason.findMany({ where: { code: { in: unique(rows.map((row) => row.reasonCode)) } }, select: { kind: true, code: true, labelIt: true, labelEn: true } })).map((row) => [`${row.kind}|${row.code}`, row]))
  const stations = new Map((await db.station.findMany({ where: { id: { in: unique(rows.map((row) => row.stationId)) } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  const replacements = await db.replacementRequest.findMany({
    where: { OR: [{ sourceScanId: { in: unique(rows.filter((row) => row.source.type === 'SCAN').map((row) => row.source.id)) } }, { reworkOrderId: { in: unique(rows.filter((row) => row.source.type === 'REWORK').map((row) => row.source.id)) } }] },
    // owr-s5-ns-recut-link (no-stops S1, look finding 1): a recut request's live ticket (not VOID), so the row names it.
    select: { id: true, kind: true, status: true, quantity: true, sourceScanId: true, reworkOrderId: true, recutTicket: { select: { id: true, number: true, status: true } } },
  })
  const customers = await workOrderCustomers(db, rows.map((row) => row.workOrderId)) // F-PR-02: the Customer column
  // The leather each scrapped row held: the facts once per work order.
  const facts = new Map<string, ScrapFacts>()
  for (const workOrderId of unique(rows.filter((row) => row.kind === 'SCRAP' && row.bundleId).map((row) => row.workOrderId))) {
    facts.set(workOrderId, await scrapFactsOf(db, workOrderId, bundles.filter((bundle) => bundle.workOrderId === workOrderId)))
  }
  return rows.map((row) => {
    const bundle = row.bundleId ? bundleOf.get(row.bundleId) : undefined
    const operation = row.operationId ? operations.get(row.operationId) : undefined
    const cell = cells.get(row.cellId)
    const reason = reasons.get(`${row.kind === 'REWORK' ? 'REWORK' : row.source.type === 'REWORK' ? 'REWORK' : 'SCRAP'}|${row.reasonCode}`)
    const materials: ScrapMaterial[] = row.kind === 'SCRAP' && bundle && facts.has(row.workOrderId) ? scrapMaterials(facts.get(row.workOrderId)!, bundle, row.pieces) : []
    const value = materials.every((material) => material.value !== null) && materials.length > 0 ? materials.reduce((sum, material) => sum + material.value!, 0) : null
    return {
      id: row.id,
      kind: row.kind,
      source: row.source,
      at: toUtcIso(row.at),
      workOrder: { id: row.workOrderId, number: orders.get(row.workOrderId)?.number ?? '', status: orders.get(row.workOrderId)?.status ?? 'RELEASED', style: styles.get(orders.get(row.workOrderId)?.styleId ?? '') ?? null },
      bundle: bundle ? { id: bundle.id, code: bundle.code } : null,
      operation: operation ? { id: operation.id, seq: operation.seq, code: operation.code, name: operation.name } : null,
      cell: { id: row.cellId, colourwayCode: cell?.colourwayCode ?? '', size: cell?.size ?? '' },
      part: bundle?.part ?? null,
      pieces: row.pieces,
      reasonCode: row.reasonCode,
      reasonLabel: reason ? { it: reason.labelIt, en: reason.labelEn } : null,
      status: row.status,
      station: row.stationId ? { id: row.stationId, code: stations.get(row.stationId) ?? '' } : null,
      materials: materials.map((material) => ({ lotId: material.lotId, lotCode: material.lotCode, hideId: material.hideId, hideCode: material.hideCode, itemId: material.itemId, uom: material.uom, area: material.area, ...(withCost ? { value: asMoney('cost', material.value) } : {}) })),
      replacements: replacements
        .filter((request) => (row.source.type === 'SCAN' ? request.sourceScanId === row.source.id : request.reworkOrderId === row.source.id))
        .map((request) => ({ id: request.id, kind: request.kind, status: request.status, quantity: request.quantity, ticket: request.recutTicket && request.recutTicket.status !== 'VOID' ? { id: request.recutTicket.id, number: request.recutTicket.number } : null })),
      ...(withCost ? { value: asMoney('cost', value), currency: asMoney('cost', materials.find((material) => material.currency)?.currency ?? null) } : {}),
      approval: row.approval,
      ...customerOfRow(customers, row.workOrderId), // F-PR-02
    }
  })
}

/**
 * The tiles: scrap today (pieces, Europe/Rome day), rework open, recuts to cut, reductions to approve. B-PR-05 (the brand wall):
 * `scope` = the work orders reached; every count goes through its row's work order (no total that mixes customers).
 */
async function tilesOf(db: Reader, scope: Prisma.WorkOrderWhereInput, filters: readonly object[]) {
  const since = businessDayStart(businessDate(serverClock.now()))
  const ofWorkOrder = { workOrder: { is: scope } }
  const scans = await db.operationScan.findMany({ where: { AND: [ofWorkOrder, ...filters, { kind: { in: ['REPORT', 'CORRECTION'] }, scrapQuantity: { gt: 0 }, serverTime: { gte: since } }] }, select: { id: true, scrapQuantity: true } })
  const voided = new Set((await db.operationScan.findMany({ where: { correctsId: { in: scans.map((scan) => scan.id) } }, select: { correctsId: true } })).map((row) => row.correctsId!))
  const reworkScrap = await db.reworkOrder.aggregate({ where: { AND: [ofWorkOrder, ...filters, { status: 'DONE', doneAt: { gte: since } }] }, _sum: { scrapQuantity: true } })
  return {
    scrapToday: scans.filter((scan) => !voided.has(scan.id)).reduce((sum, scan) => sum + scan.scrapQuantity, 0) + (reworkScrap._sum.scrapQuantity ?? 0),
    reworkOpen: await db.reworkOrder.count({ where: { AND: [ofWorkOrder, ...filters, { status: { in: ['OPEN', 'IN_PROGRESS'] } }] } }),
    recutsToCut: await db.replacementRequest.count({ where: { AND: [ofWorkOrder, ...filters, { kind: 'RECUT', status: 'OPEN' }] } }),
    reductionsToApprove: await db.replacementRequest.count({ where: { AND: [ofWorkOrder, ...filters, { kind: 'REDUCE', status: 'OPEN' }] } }),
    // B-W2b-53 (MES-128): the scans whose scrap waits for the team leader's approval.
    waitingApproval: (await officeWaiting(db, scope, filters as Prisma.OperationScanWhereInput[])).length,
  }
}
