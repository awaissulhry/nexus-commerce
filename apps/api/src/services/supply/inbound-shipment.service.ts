/**
 * MCP full control 08 S4 — the inbound shipment reads, out of the routes, so the purchasing pages and Claude's supply tools read the same
 * thing. Each function is the body of its route, moved as it was (supply-read.vitest.test.ts holds the routes'
 * answers): the route keeps its status codes and error handling, and returns what the function returns.
 *
 *   listInboundShipments  GET /api/fulfillment/inbound      shipments with items, filtered and paged
 *   readInboundShipment   GET /api/fulfillment/inbound/:id  one shipment with its landed cost (null: not found)
 *
 * 08 S10 — and the writes Claude's update-inbound-shipment and receive-stock share with the pages (setInboundCosts),
 * moved as they were (supply-receive.vitest.test.ts holds the routes' answers).
 *
 * Inbound A3 — a sent PO's expected shipment: ensureExpectedShipment (send, revision, restore, "Receive"),
 * retireExpectedShipments (supplier decline, bin) and receiveLineFor (where a PO line is received).
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishInboundEvent } from '../inbound-events.service.js'
import { settleQuietly } from './goods-cost.js'
import { PO_SECRET_OMIT } from './po-secrets.js'
import { readQcDecisions, readStatusHistory, recordStatusChanges } from './inbound-status-history.js'
import { lineProducts, productOf } from './inbound-line-product.js'
import { claimedOf, lyingOf, readStandings } from './inbound-claims.js'
import { CLAIM_LINE, claimLine } from './inbound-problems.js'
import { readProblemSteps } from './inbound-problem-history.js'
import { SUPPLIER_NAME, deliverySupplier, fromSuppliers } from './inbound-supplier.js'
import { userNames } from './inbound-user-names.js'
import { caseSizes } from './inbound-scan-facts.js'
import { arrivalsRowFlags, dayStart } from './inbound-arrivals-tiles.js'
import { InboundEditError } from './inbound-edit.js'
import { readUrgentLevels, urgentOf, urgentPageIds, urgentProductIds } from './inbound-urgent.js'

/** A query number: the fallback when absent or not a number (as the fulfillment routes read them). */
function safeNum(v: unknown, fallback?: number): number | undefined {
  if (v == null) return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** A comma list from the query: trimmed, no empties. */
const listOf = (v: unknown) => (v == null ? [] : String(v).split(',').map((x) => x.trim()).filter(Boolean))

/**
 * IB-3 (N11) — the ETA parts of the Arriving bar, as list filters. Days are Rome days (dayStart):
 *   late  = ETA before today and not received yet (any stage before Received)
 *   today = ETA today · week = the next 6 days after today · later = after that · none = no ETA.
 */
export const ETA_BUCKETS = ['late', 'today', 'week', 'later', 'none'] as const
export type EtaBucket = (typeof ETA_BUCKETS)[number]
/** A shipment that ended (board I04 Done): received, reconciled, closed or cancelled. */
export const DONE_STATUSES = ['RECEIVED', 'RECONCILED', 'CLOSED', 'CANCELLED'] as const
export const NOT_RECEIVED_STATUSES = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'] as const

export function etaBucketWhere(bucket: EtaBucket, now = new Date()): Prisma.InboundShipmentWhereInput {
  const today = dayStart(now)
  const tomorrow = dayStart(new Date(today.getTime() + 36 * 3_600_000))
  const weekEnd = dayStart(new Date(today.getTime() + 7 * 86_400_000 + 12 * 3_600_000))
  switch (bucket) {
    case 'late': return { expectedAt: { lt: today }, status: { in: [...NOT_RECEIVED_STATUSES] } }
    case 'today': return { expectedAt: { gte: today, lt: tomorrow } }
    case 'week': return { expectedAt: { gte: tomorrow, lt: weekEnd } }
    case 'later': return { expectedAt: { gte: weekEnd } }
    case 'none': return { expectedAt: null }
  }
}

/**
 * Query of GET /api/fulfillment/inbound: deleted, type, status, search, delayed, page, pageSize, sortBy, sortDir.
 * IB-3 (N11), each a comma list, all optional: warehouseId · supplierId (`own` = own manufacturing) · eta (ETA_BUCKETS).
 * IN-1b: doneDays (whole days) keeps ended shipments only when they ended in that window.
 * FB-3c (X07): urgent=1 (shipments with an Out / Critical line SKU) · sortBy=urgent (or sort=urgent); each row has
 * urgentSkus { out, critical, skus } (null when the supply status is off or failed: see `urgentRead`).
 */
export async function listInboundShipments(q: Record<string, any>) {
  const where: any = {}
  // RB.1 — recycle-bin scope. Default = live-only.
  const showDeleted = q.deleted === 'true'
  where.deletedAt = showDeleted ? { not: null } : null
  if (q.type && q.type !== 'ALL') where.type = q.type
  // H.3: status accepts comma-separated multi-select.
  if (q.status && q.status !== 'ALL') {
    const statuses = String(q.status).split(',').map((s) => s.trim()).filter(Boolean)
    if (statuses.length === 1) where.status = statuses[0]
    else if (statuses.length > 1) where.status = { in: statuses }
  }
  // H.3: search across reference / trackingNumber / carrierCode +
  // any item.sku containing the term.
  if (q.search?.trim()) {
    const s = q.search.trim()
    where.OR = [
      { reference: { contains: s, mode: 'insensitive' } },
      { trackingNumber: { contains: s, mode: 'insensitive' } },
      { carrierCode: { contains: s, mode: 'insensitive' } },
      { fbaShipmentId: { contains: s, mode: 'insensitive' } },
      { asnNumber: { contains: s, mode: 'insensitive' } },
      { purchaseOrder: { poNumber: { contains: s, mode: 'insensitive' } } },
      { items: { some: { sku: { contains: s, mode: 'insensitive' } } } },
    ]
  }

  // H.5: delayed filter — shipments past expectedAt in non-terminal
  // status. Compounds with type/status/search filters.
  if (q.delayed === 'true') {
    where.expectedAt = { lt: new Date() }
    const nonTerminal = ['DRAFT', 'SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED']
    if (where.status) {
      // Caller already filtered by status — intersect rather than overwrite.
      // (Most common case: q.delayed=true alone, no status filter.)
    } else {
      where.status = { in: nonTerminal as any }
    }
  }

  // IB-3 (N11) — warehouse, supplier and ETA filters. Each is its own AND part, so it never overwrites the ones above.
  const and: Prisma.InboundShipmentWhereInput[] = []
  const warehouses = listOf(q.warehouseId)
  if (warehouses.length) and.push({ warehouseId: { in: warehouses } })
  const suppliers = listOf(q.supplierId)
  if (suppliers.length) {
    const ids = suppliers.filter((x) => x !== 'own')
    and.push({ OR: [
      ...(ids.length ? [fromSuppliers(ids)] : []),
      ...(suppliers.includes('own') ? [{ type: 'MANUFACTURING' as const }] : []),
    ] })
  }
  const etas = listOf(q.eta).filter((x): x is EtaBucket => (ETA_BUCKETS as readonly string[]).includes(x))
  if (etas.length) {
    const now = new Date()
    and.push({ OR: etas.map((b) => etaBucketWhere(b, now)) })
  }
  // IN-1b (board I04) — doneDays=N: shipments that ended (Received, Reconciled, Closed, Cancelled) only when they ended in
  // the last N days (closedAt, else updatedAt); shipments still open are not touched by it.
  const doneDays = Math.floor(safeNum(q.doneDays, 0) ?? 0)
  if (doneDays > 0) {
    const since = new Date(Date.now() - doneDays * 86_400_000)
    and.push({ OR: [
      { status: { notIn: [...DONE_STATUSES] } },
      { closedAt: { gte: since } },
      { closedAt: null, updatedAt: { gte: since } },
    ] })
  }
  // FB-3c (X07) — urgent SKUs: read only when the list shows them (always) — one supply read per list read. ?urgent=1
  // keeps shipments with an Out / Critical line SKU (every page). Supply off or failed: no filter, urgentSkus null.
  const urgentRead = await readUrgentLevels()
  if (q.urgent === '1' || q.urgent === 'true') {
    if (!urgentRead.note) and.push({ items: { some: { productId: { in: urgentProductIds(urgentRead.levels) } } } })
  }
  if (and.length) where.AND = and

  // H.3: pagination + sort.
  const page = Math.max(1, Math.floor(safeNum(q.page, 1) ?? 1))
  const pageSize = Math.min(200, Math.max(1, Math.floor(safeNum(q.pageSize, 50) ?? 50)))
  const skip = (page - 1) * pageSize
  const sortBy = (q.sortBy ?? 'createdAt') as string
  const sortDir = (q.sortDir === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc'
  const orderBy =
    sortBy === 'expectedAt' ? { expectedAt: sortDir } :
    sortBy === 'status'     ? { status: sortDir } :
    sortBy === 'type'       ? { type: sortDir } :
    sortBy === 'updatedAt'  ? { updatedAt: sortDir } :
    { createdAt: sortDir }

  const include = {
    items: true,
    warehouse: { select: { code: true, name: true } },
    purchaseOrder: { select: { poNumber: true, supplierId: true, supplier: { select: { id: true, name: true } } } },
    supplier: SUPPLIER_NAME,
    workOrder: { select: { id: true, productId: true, quantity: true } },
    _count: { select: { attachments: true, discrepancies: true } },
  } satisfies Prisma.InboundShipmentInclude
  // FB-3c (X07) — sortBy=urgent (also sort=urgent): Out, then Critical, then ETA, over every matching shipment.
  const urgentSort = (sortBy === 'urgent' || q.sort === 'urgent') && !urgentRead.note
    ? await urgentPageIds(where, urgentRead.levels, page, pageSize)
    : null
  const [total, items] = urgentSort
    ? [urgentSort.total, await prisma.inboundShipment.findMany({ where: { id: { in: urgentSort.ids } }, include })
        .then((rows) => urgentSort.ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is (typeof rows)[number] => r != null))]
    : await Promise.all([
        prisma.inboundShipment.count({ where }),
        prisma.inboundShipment.findMany({ where, include, orderBy, skip, take: pageSize }),
      ])
  // Every line carries its product's title, variant and photo; the supplier comes with the PO.
  // Row flags (N12): open problems only (not _count's all-time total) and held + failed units.
  const [products, flags] = await Promise.all([
    lineProducts(items.flatMap((s) => s.items.map((i) => i.productId))),
    arrivalsRowFlags(items.map((s) => s.id)),
  ])
  return {
    items: items.map((s) => ({
      ...s,
      supplier: deliverySupplier(s),
      flags: flags.get(s.id) ?? { openProblems: 0, qcUnits: 0 },
      urgentSkus: urgentRead.note ? null : urgentOf(s.items, urgentRead.levels),
      items: s.items.map((i) => ({ ...i, product: productOf(products, i.productId) })),
    })),
    /** FB-3c — why urgentSkus is null (supply status off or failed); null when it was read. */
    urgentRead: urgentRead.note,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  }
}

/**
 * One inbound shipment with items, receipts, discrepancies and its landed cost, or null.
 * IB-6 (additive): each line carries `poLine` ({ id, quantityOrdered, unitCostCents }) when it is on a PO line, else
 * null; receipts carry `receivedByName`, attachments `uploadedByName`, problems `reportedByName` (the person's name when
 * the stored value is a user id; else null).
 */
export async function readInboundShipment(id: string) {
  const shipment = await prisma.inboundShipment.findUnique({
    where: { id },
    include: {
      items: {
        include: {
          discrepancies: true, receipts: { orderBy: { receivedAt: 'desc' } },
          purchaseOrderItem: { select: { id: true, quantityOrdered: true, unitCostCents: true } },
        },
      },
      warehouse: true,
      // IB-7 — the PO's supplier (id, name): the shipment window and the supplier report name it without a second read.
      purchaseOrder: { omit: PO_SECRET_OMIT, include: { supplier: { select: { id: true, name: true } } } },
      supplier: SUPPLIER_NAME,
      workOrder: true,
      // H.1 additions — full bundle for the detail surface.
      attachments: { orderBy: { uploadedAt: 'desc' } },
      discrepancies: { where: { inboundShipmentItemId: null }, orderBy: { reportedAt: 'desc' }, include: { claimLines: CLAIM_LINE } },
    },
  })
  if (!shipment) return null

  // H.11 — landed cost summary. Goods = sum of (unitCostCents *
  // quantityExpected) — using expected, not received, so the
  // landed cost is the planned figure regardless of receive
  // progress. Operators with cost variance use the discrepancy
  // surface to track actuals.
  const goodsCents = shipment.items.reduce((sum, it) => {
    return sum + (it.unitCostCents ?? 0) * it.quantityExpected
  }, 0)
  const shippingCents = shipment.shippingCostCents ?? 0
  const customsCents = shipment.customsCostCents ?? 0
  const dutiesCents = shipment.dutiesCostCents ?? 0
  const insuranceCents = shipment.insuranceCostCents ?? 0
  const totalCents = goodsCents + shippingCents + customsCents + dutiesCents + insuranceCents

  const decisions = await readQcDecisions(shipment.id)
  const problemIds = [...shipment.discrepancies, ...shipment.items.flatMap((i) => i.discrepancies)].map((d) => d.id)
  const [steps, claims] = await Promise.all([
    readProblemSteps(problemIds),
    readStandings(prisma, shipment.items.map((i) => ({ id: i.id, lying: lyingOf(i) }))),
  ])
  const people = [
    ...shipment.items.flatMap((i) => [...i.receipts.map((r) => r.receivedBy), ...i.discrepancies.map((d) => d.reportedBy)]),
    ...shipment.attachments.map((a) => a.uploadedBy), ...shipment.discrepancies.map((d) => d.reportedBy), ...decisions.map((d) => d.actor),
  ]
  const [products, history, nameOf, perCase] = await Promise.all([
    lineProducts(shipment.items.map((i) => i.productId)), readStatusHistory(shipment.id), userNames(people),
    caseSizes(shipment.items.map((i) => i.productId)),
  ])
  const named = (id: string | null) => (id ? nameOf.get(id) ?? null : null)
  return {
    ...shipment,
    // IB-7 — the supplier's name: the PO's, or the one a shipment without a PO names itself; null without either.
    supplier: deliverySupplier(shipment),
    supplierName: deliverySupplier(shipment)?.name ?? null,
    history,
    // What Quality check decided after the goods came in: passed into stock or scrapped, by whom and why.
    qcDecisions: decisions.map((d) => ({
      id: d.id, sku: d.inboundShipmentItem.sku, action: d.action === 'RELEASE' ? 'passed' : 'scrapped', from: d.fromBucket, quantity: d.quantity,
      reason: d.reason, at: d.createdAt, by: d.actor, byName: named(d.actor),
    })),
    attachments: shipment.attachments.map((a) => ({ ...a, uploadedByName: named(a.uploadedBy) })),
    // A claim about several lines names them; `steps` = what happened to a problem, each note of it, the newest first.
    discrepancies: shipment.discrepancies.map(({ claimLines, ...d }) => ({ ...d, reportedByName: named(d.reportedBy), lines: claimLines.map(claimLine), steps: steps.get(d.id) ?? [] })),
    items: shipment.items.map(({ purchaseOrderItem, ...i }) => ({
      ...i,
      product: productOf(products, i.productId),
      // IB-8 — units per case of the line's product (carton mode "+1 case", I45); null when none is saved.
      unitsPerCase: (i.productId && perCase.get(i.productId)) || null,
      poLine: purchaseOrderItem ? { id: purchaseOrderItem.id, quantityOrdered: purchaseOrderItem.quantityOrdered, unitCostCents: purchaseOrderItem.unitCostCents } : null,
      receipts: i.receipts.map((r) => ({ ...r, receivedByName: named(r.receivedBy) })),
      discrepancies: i.discrepancies.map((d) => ({ ...d, reportedByName: named(d.reportedBy), steps: steps.get(d.id) ?? [] })),
      // How many of its pieces stand in a claim to the supplier, by where they lie.
      claimed: claimedOf(claims.get(i.id) ?? []),
    })),
    landedCost: {
      currencyCode: shipment.currencyCode,
      exchangeRate: shipment.exchangeRate,
      goodsCents,
      shippingCents,
      customsCents,
      dutiesCents,
      insuranceCents,
      totalCents,
    },
  }
}

// ── 08 S10 — the writes, moved out of routes/fulfillment.routes.ts as they were ─────────────────────────────

/** The body of PATCH /api/fulfillment/inbound/:id/costs (and Claude's update-inbound-shipment costs). */
export interface InboundCostsInput {
  currencyCode?: string
  exchangeRate?: number | null
  shippingCostCents?: number | null
  customsCostCents?: number | null
  dutiesCostCents?: number | null
  insuranceCostCents?: number | null
  items?: Array<{ id: string; unitCostCents: number | null }>
}

/** Who writes and which version they saw. expectedVersion absent = the old pages (no check, as before). */
export interface InboundWriteOpts {
  expectedVersion?: number
  actor?: string | null
  source?: 'page' | 'claude'
  /** The rate in this body is a stored one: its day. Left out: a person typed the rate. */
  rateOf?: Date | null
}

const COST_FIELDS = ['currencyCode', 'exchangeRate', 'shippingCostCents', 'customsCostCents', 'dutiesCostCents', 'insuranceCostCents'] as const

/** IB-1b — the shipment, locked, at the version the screen saw. Throws NOT_FOUND / VERSION_MOVED. */
async function claimShipment(tx: Tx, id: string, expectedVersion: number | undefined) {
  const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "InboundShipment" WHERE id = ${id} FOR UPDATE`
  if (!row) throw new InboundEditError('NOT_FOUND', 'Inbound shipment not found')
  const ship = await tx.inboundShipment.findUniqueOrThrow({ where: { id } })
  if (expectedVersion !== undefined && ship.version !== expectedVersion) {
    throw new InboundEditError('VERSION_MOVED', 'This shipment changed since you opened it. Reload it and try again.', { version: ship.version, expectedVersion })
  }
  return ship
}

/** IB-1b — the lines asked for, each on this shipment (a line of another shipment: NOT_FOUND, nothing written). */
async function linesOnShipment(tx: Tx, shipmentId: string, ids: string[]) {
  const lines = await tx.inboundShipmentItem.findMany({ where: { id: { in: ids }, inboundShipmentId: shipmentId } })
  const missing = ids.find((x) => !lines.some((l) => l.id === x))
  if (missing) throw new InboundEditError('NOT_FOUND', `Line ${missing} is not on this shipment`, { itemId: missing })
  return new Map(lines.map((l) => [l.id, l]))
}

/**
 * Set a shipment's header costs and line unit costs (PATCH …/costs, Claude's update-inbound-shipment). IB-1b: every
 * line must be on this shipment; expectedVersion (when sent) must match; the version moves on; one history row
 * (action 'costs', before / after of what changed). Publishes inbound.updated. Throws InboundEditError.
 */
export async function setInboundCosts(id: string, body: InboundCostsInput, opts: InboundWriteOpts = {}): Promise<{ version: number }> {
  const items = body.items ?? []
  const done = await prisma.$transaction(async (tx) => {
    const ship = await claimShipment(tx, id, opts.expectedVersion)
    const lines = await linesOnShipment(tx, id, items.map((i) => i.id))
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    const data: Record<string, unknown> = {}
    for (const f of COST_FIELDS) {
      if (body[f] === undefined) continue
      const raw = ship[f] as unknown
      const was = raw == null ? null : f === 'currencyCode' ? raw : Number(raw)
      if (was !== body[f]) { before[f] = was; after[f] = body[f]; data[f] = body[f] }
    }
    const lineChanges = items
      .map((it) => ({ it, line: lines.get(it.id)! }))
      .filter(({ it, line }) => line.unitCostCents !== it.unitCostCents)
    await tx.inboundShipment.update({ where: { id }, data: { ...data, ...(data.exchangeRate !== undefined ? { exchangeRateOf: opts.rateOf ?? null } : {}), version: { increment: 1 } } })
    for (const { it } of lineChanges) {
      await tx.inboundShipmentItem.update({ where: { id: it.id }, data: { unitCostCents: it.unitCostCents } })
    }
    if (lineChanges.length > 0) {
      before.lines = lineChanges.map(({ line }) => ({ itemId: line.id, sku: line.sku, unitCostCents: line.unitCostCents }))
      after.lines = lineChanges.map(({ it, line }) => ({ itemId: line.id, sku: line.sku, unitCostCents: it.unitCostCents }))
    }
    if (Object.keys(after).length > 0) {
      await tx.auditLog.create({
        data: {
          userId: opts.actor ?? null, entityType: 'InboundShipment', entityId: id, action: 'costs',
          before: before as Prisma.InputJsonValue, after: after as Prisma.InputJsonValue, metadata: { source: opts.source ?? 'page' },
        },
      })
    }
    return { version: ship.version + 1 }
  })
  // Goods that came in while the rate or the price was not known get their right cost now.
  await settleQuietly({ shipmentIds: [id] }, { actor: opts.actor, source: 'costs-typed' })
  publishInboundEvent({ type: 'inbound.updated', shipmentId: id, reason: 'costs', ts: Date.now() })
  return done
}

/** The body of PATCH /api/fulfillment/inbound/:id/compliance: lot and expiry per line (null or '' clears). */
export interface InboundComplianceInput {
  items?: Array<{ id: string; lotNumber?: string | null; expiryDate?: string | null }>
}

/**
 * IB-1b — set lot / expiry on a shipment's lines. Same checks as setInboundCosts: lines on this shipment, version
 * when sent, version moves on, one history row (action 'compliance'). Publishes inbound.updated.
 */
export async function setInboundCompliance(id: string, body: InboundComplianceInput, opts: InboundWriteOpts = {}): Promise<{ version: number }> {
  const items = Array.isArray(body.items) ? body.items : []
  const next = items.map((it) => {
    const data: { lotNumber?: string | null; expiryDate?: Date | null } = {}
    if (it.lotNumber !== undefined) {
      if (it.lotNumber !== null && typeof it.lotNumber !== 'string') throw new InboundEditError('BAD_INPUT', 'lotNumber must be text')
      const lot = it.lotNumber?.trim() || null
      if (lot && lot.length > 120) throw new InboundEditError('BAD_INPUT', 'lotNumber: at most 120 characters')
      data.lotNumber = lot
    }
    if (it.expiryDate !== undefined) {
      const at = it.expiryDate ? new Date(it.expiryDate) : null
      if (at && Number.isNaN(at.getTime())) throw new InboundEditError('BAD_INPUT', 'expiryDate must be a date')
      data.expiryDate = at
    }
    return { id: it.id, data }
  })
  const done = await prisma.$transaction(async (tx) => {
    const ship = await claimShipment(tx, id, opts.expectedVersion)
    const lines = await linesOnShipment(tx, id, next.map((n) => n.id))
    const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
    const changes = next
      .map((n) => ({ n, line: lines.get(n.id)! }))
      .filter(({ n, line }) =>
        (n.data.lotNumber !== undefined && n.data.lotNumber !== line.lotNumber) ||
        (n.data.expiryDate !== undefined && iso(n.data.expiryDate) !== iso(line.expiryDate)))
    await tx.inboundShipment.update({ where: { id }, data: { version: { increment: 1 } } })
    for (const { n } of changes) await tx.inboundShipmentItem.update({ where: { id: n.id }, data: n.data })
    if (changes.length > 0) {
      await tx.auditLog.create({
        data: {
          userId: opts.actor ?? null, entityType: 'InboundShipment', entityId: id, action: 'compliance',
          before: { lines: changes.map(({ line }) => ({ itemId: line.id, sku: line.sku, lotNumber: line.lotNumber, expiryDate: iso(line.expiryDate) })) },
          after: { lines: changes.map(({ n, line }) => ({
            itemId: line.id, sku: line.sku,
            lotNumber: n.data.lotNumber !== undefined ? n.data.lotNumber : line.lotNumber,
            expiryDate: n.data.expiryDate !== undefined ? iso(n.data.expiryDate) : iso(line.expiryDate),
          })) },
          metadata: { source: opts.source ?? 'page' },
        },
      })
    }
    return { version: ship.version + 1 }
  })
  publishInboundEvent({ type: 'inbound.updated', shipmentId: id, reason: 'compliance', ts: Date.now() })
  return done
}

/** A PO with its lines, as the receive routes read it. */
type Tx = Prisma.TransactionClient

/** PO statuses after the send and before the end: the units still owed are expected on Inbound. */
/** A line on a shipment in one of these is done: it covers what it received, nothing more (close short). */
const CLOSED_LINE_STATUSES = ['CLOSED', 'RECONCILED'] as const
export const SENT_PO_STATUSES = ['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL'] as const
/** The PO's open expected shipment: not yet on its way, so a revision may still change its lines. */
const OPEN_EXPECTED_STATUSES = ['DRAFT', 'SUBMITTED'] as const

export interface EnsuredExpected {
  /** The PO's open expected shipment after the call, or null (PO not sent, or every unit already on its way). */
  shipmentId: string | null
  /** A new shipment was made: announce it with inbound.created after the commit. */
  created: boolean
  /** Lines were added or lowered. */
  changed: boolean
}

/**
 * Inbound A3 — a sent purchase order is Expected on Inbound at once. One place keeps this rule, inside the caller's
 * transaction: every unit of a sent, live PO line still owed sits on exactly one live inbound line (not cancelled, not
 * in the bin), so stock-to-come is counted once, from inbound lines only.
 *
 * Locks the PO (FOR UPDATE), then per PO line: owed = ordered − closed short (quantityCancelled); covered = Σ
 * quantityExpected of its live inbound lines, where a closed line (CLOSED / RECONCILED) covers only what it received
 * (its missing units were closed short, or never owed). Units not covered
 * are added to the PO's open expected shipment (type SUPPLIER, status SUBMITTED; made when there is none). A line
 * ordered lower than covered (a revision) lowers its lines with units still to come, never below what they received. A PO that is
 * not sent (or is deleted) is left alone. Idempotent: a second call finds everything covered and writes nothing.
 */
export async function ensureExpectedShipment(tx: Tx, poId: string): Promise<EnsuredExpected> {
  const none: EnsuredExpected = { shipmentId: null, created: false, changed: false }
  const [locked] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "PurchaseOrder" WHERE id = ${poId} FOR UPDATE`
  if (!locked) return none
  const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] } } })
  if (!(SENT_PO_STATUSES as readonly string[]).includes(po.status) || po.deletedAt) return none

  const lines = await tx.inboundShipmentItem.findMany({
    where: { purchaseOrderItemId: { in: po.items.map((i) => i.id) }, inboundShipment: { status: { not: 'CANCELLED' }, deletedAt: null } },
    select: { id: true, purchaseOrderItemId: true, quantityExpected: true, quantityReceived: true, inboundShipmentId: true, inboundShipment: { select: { status: true } } },
  })
  const closed = (l: (typeof lines)[number]) => (CLOSED_LINE_STATUSES as readonly string[]).includes(l.inboundShipment.status)
  let open = await tx.inboundShipment.findFirst({
    where: { purchaseOrderId: po.id, type: 'SUPPLIER', status: { in: [...OPEN_EXPECTED_STATUSES] }, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
  let created = false
  let changed = false
  for (const item of po.items) {
    const mine = lines.filter((l) => l.purchaseOrderItemId === item.id)
    const covered = mine.reduce((n, l) => n + (closed(l) ? l.quantityReceived : l.quantityExpected), 0)
    const uncovered = item.quantityOrdered - (item.quantityCancelled ?? 0) - covered
    if (uncovered === 0) continue
    const onOpen = open ? mine.find((l) => l.inboundShipmentId === open!.id) : undefined
    if (uncovered > 0) {
      if (!open) {
        open = await tx.inboundShipment.create({
          data: {
            type: 'SUPPLIER', status: 'SUBMITTED', workspaceId: po.workspaceId, warehouseId: po.warehouseId, purchaseOrderId: po.id,
            reference: `Expected from ${po.poNumber}`, currencyCode: po.currencyCode ?? 'EUR',
            expectedAt: po.supplierConfirmedDeliveryDate ?? po.expectedDeliveryDate ?? null,
          } as never,
          select: { id: true },
        })
        created = true
      }
      if (onOpen) {
        await tx.inboundShipmentItem.update({ where: { id: onOpen.id }, data: { quantityExpected: { increment: uncovered } } })
      } else {
        await tx.inboundShipmentItem.create({
          data: {
            workspaceId: po.workspaceId, inboundShipmentId: open!.id, productId: item.productId, sku: item.sku,
            quantityExpected: uncovered, purchaseOrderItemId: item.id, unitCostCents: item.unitCostCents ?? null,
          } as never,
        })
      }
      changed = true
    } else {
      // Ordered less than is expected: lower the lines with units still to come, the open shipment's first, then the
      // newest; never below what a line received (those units are here).
      let cut = -uncovered
      const order = [...mine].sort((a, b) => Number(b.inboundShipmentId === open?.id) - Number(a.inboundShipmentId === open?.id) || b.id.localeCompare(a.id))
      for (const l of order) {
        if (closed(l)) continue
        const take = Math.min(cut, l.quantityExpected - l.quantityReceived)
        if (take <= 0) continue
        await tx.inboundShipmentItem.update({ where: { id: l.id }, data: { quantityExpected: l.quantityExpected - take } })
        changed = true
        cut -= take
        if (cut === 0) break
      }
    }
  }
  return { shipmentId: open?.id ?? null, created, changed }
}

/**
 * Inbound A3 — a PO that will deliver nothing more (cancelled, or moved to the bin) takes its expected shipments off
 * Inbound: those not on their way yet (DRAFT / SUBMITTED) with nothing received are cancelled (`bin: false`) or put in
 * the bin (`bin: true`). A shipment that received units stays: it is history. Returns the shipments it changed.
 */
export async function retireExpectedShipments(tx: Tx, poId: string, opts: { bin: boolean }): Promise<string[]> {
  const idle = await tx.inboundShipment.findMany({
    where: {
      purchaseOrderId: poId, status: { in: [...OPEN_EXPECTED_STATUSES] }, deletedAt: null,
      items: { none: { quantityReceived: { not: 0 } } },
    },
    select: { id: true, status: true },
  })
  const ids = idle.map((s) => s.id)
  if (ids.length) {
    await tx.inboundShipment.updateMany({
      where: { id: { in: ids } },
      data: opts.bin ? { deletedAt: new Date(), version: { increment: 1 } } : { status: 'CANCELLED', version: { increment: 1 } },
    })
    // Inbound A4 — history: a cancel is a status row; a move to the bin is a 'soft-delete' row, as the bin routes write.
    if (opts.bin) {
      await tx.auditLog.createMany({
        data: idle.map((s) => ({
          entityType: 'InboundShipment', entityId: s.id, action: 'soft-delete',
          before: { deletedAt: null }, after: { deletedAt: new Date().toISOString() },
          metadata: { status: s.status, source: 'po-retired', reason: 'PO moved to the bin' },
        })),
      })
    } else {
      await recordStatusChanges(tx, idle.map((s) => ({ shipmentId: s.id, from: s.status, to: 'CANCELLED' })), { source: 'po-retired', reason: 'PO cancelled' })
    }
  }
  return ids
}

/**
 * Where a PO's line is received: a live line on a supplier shipment of the PO that is still receiving, the one with
 * units still to come first, then the oldest. Null when the PO line has none.
 */
export async function receiveLineFor(tx: Tx | typeof prisma, poItemId: string) {
  const lines = await tx.inboundShipmentItem.findMany({
    where: {
      purchaseOrderItemId: poItemId,
      inboundShipment: { deletedAt: null, status: { notIn: ['CANCELLED', 'CLOSED', 'RECONCILED'] }, type: 'SUPPLIER' },
    },
    select: { id: true, inboundShipmentId: true, quantityExpected: true, quantityReceived: true, inboundShipment: { select: { status: true, createdAt: true } } },
  })
  const open = (l: (typeof lines)[number]) => (l.quantityExpected > l.quantityReceived ? 1 : 0)
  lines.sort((a, b) => open(b) - open(a) || a.inboundShipment.createdAt.getTime() - b.inboundShipment.createdAt.getTime())
  return lines[0] ?? null
}
