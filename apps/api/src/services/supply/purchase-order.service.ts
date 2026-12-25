/**
 * MCP full control 08 S4 — the purchase order reads, out of the routes, so the purchasing pages and Claude's supply tools read the same
 * thing. Each function is the body of its route, moved as it was (supply-read.vitest.test.ts holds the routes'
 * answers): the route keeps its status codes and error handling, and returns what the function returns.
 *
 *   listPurchaseOrders      GET /api/fulfillment/purchase-orders           live (or deleted) POs, filtered, newest 200
 *   readPurchaseOrder       GET /api/fulfillment/purchase-orders/:id       one PO with fiscal preview (null: not found)
 *   readPurchaseOrderMatch  GET /api/fulfillment/purchase-orders/:id/match  ordered vs received vs landed (null: not found)
 *   createPurchaseOrder     POST /api/fulfillment/purchase-orders          a DRAFT PO with its lines (08 S9)
 */
import prisma from '../../db.js'
import { storedFxRate } from '../fx-rate.service.js'
import { makeOrder, type OrderSource } from '../buying/make-order.js'
import { taxOf } from '../buying/order-place.js'
import { PO_SECRET_OMIT } from './po-secrets.js'

/** Query of GET /api/fulfillment/purchase-orders: deleted, status, supplierIds / supplierId, warehouseId, currencyCode, min/maxValueCents, expectedFrom/To, lateOnly. */
export async function listPurchaseOrders(q: Record<string, any>) {
  const where: any = {}
  // RB.1 — recycle-bin scope. Default = live-only.
  const showDeleted = q.deleted === 'true'
  where.deletedAt = showDeleted ? { not: null } : null
  // H.4: status accepts comma-separated multi-select. Used by the
  // create-inbound modal to limit the PO picker to in-flight POs
  // (SUBMITTED, CONFIRMED, PARTIAL).
  if (q.status && q.status !== 'ALL') {
    const statuses = String(q.status).split(',').map((s) => s.trim()).filter(Boolean)
    if (statuses.length === 1) where.status = statuses[0]
    else if (statuses.length > 1) where.status = { in: statuses }
  }
  // PO.14 — supplier filter accepts comma-separated multi-select.
  // Legacy `supplierId` (single) still honored for backward-compat
  // with /products?supplierId= deep-links.
  if (q.supplierIds) {
    const ids = String(q.supplierIds).split(',').map((s) => s.trim()).filter(Boolean)
    if (ids.length === 1) where.supplierId = ids[0]
    else if (ids.length > 1) where.supplierId = { in: ids }
  } else if (q.supplierId) {
    where.supplierId = q.supplierId
  }
  // PO.14 — warehouse filter (single).
  if (q.warehouseId) where.warehouseId = q.warehouseId
  // PO.14 — currency filter (single 3-char code, uppercased).
  if (q.currencyCode) {
    where.currencyCode = String(q.currencyCode).trim().toUpperCase()
  }
  // PO.14 — value range. Cents are integers so no FX conversion
  // here; mixed-ccy bands are operator's responsibility.
  const minValue = q.minValueCents != null ? Number(q.minValueCents) : null
  const maxValue = q.maxValueCents != null ? Number(q.maxValueCents) : null
  if (Number.isFinite(minValue) || Number.isFinite(maxValue)) {
    where.totalCents = {}
    if (Number.isFinite(minValue) && minValue! >= 0) {
      where.totalCents.gte = Math.floor(minValue!)
    }
    if (Number.isFinite(maxValue) && maxValue! >= 0) {
      where.totalCents.lte = Math.floor(maxValue!)
    }
  }
  // PO.14 — expectedDeliveryDate range.
  const fromDate = q.expectedFrom ? new Date(String(q.expectedFrom)) : null
  const toDate = q.expectedTo ? new Date(String(q.expectedTo)) : null
  if (fromDate || toDate) {
    where.expectedDeliveryDate = {}
    if (fromDate && !isNaN(fromDate.getTime())) {
      where.expectedDeliveryDate.gte = fromDate
    }
    if (toDate && !isNaN(toDate.getTime())) {
      // Make `to` inclusive of the whole day.
      const inclusive = new Date(toDate.getTime())
      inclusive.setHours(23, 59, 59, 999)
      where.expectedDeliveryDate.lte = inclusive
    }
  }
  // PO.14 — lateOnly preset. Past expectedDeliveryDate AND status
  // not yet fully received/cancelled. Combines with any explicit
  // status filter via AND.
  if (q.lateOnly === 'true') {
    where.expectedDeliveryDate = {
      ...(where.expectedDeliveryDate ?? {}),
      lt: new Date(),
    }
    const lateStatuses = ['DRAFT', 'REVIEW', 'APPROVED', 'SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED', 'PARTIAL']
    if (!where.status) {
      where.status = { in: lateStatuses }
    }
  }

  const items = await prisma.purchaseOrder.findMany({
    where,
    omit: PO_SECRET_OMIT,
    include: {
      supplier: { select: { id: true, name: true } },
      warehouse: { select: { code: true } },
      items: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })
  return { items, total: items.length }
}

export async function readPurchaseOrder(id: string) {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id },
    omit: PO_SECRET_OMIT,
    include: {
      supplier: true,
      warehouse: true,
      // PO.1 — line ordering is now durable; sort by lineOrder ASC
      // with id tiebreak so the detail page matches the edit grid.
      items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] },
      inboundShipments: { orderBy: { createdAt: 'desc' } },
      // PO.1 — surface attachments, revisions, comments. Empty
      // collections until PO.5+ populate them, but already wired so
      // the detail page (PO.2) can render skeleton sections without
      // a second backend trip.
      attachments: { orderBy: { uploadedAt: 'desc' } },
      revisions: { orderBy: { version: 'asc' } },
      comments: { orderBy: { createdAt: 'asc' } },
    },
  })
  if (!po) return null

  // PO.12 — fiscal preview attached to the detail response. Only
  // populated when BrandSettings.piva is set; non-IT operators see
  // null and the detail UI skips the strip. Reverse-charge is
  // auto-detected from supplier.country against the EU-non-IT set.
  const brand = await prisma.brandSettings.findFirst({
    select: { piva: true, vatScheme: true, codiceFiscale: true },
  })
  // `rule` says why: VAT (Italy), reverse charge (EU), import (outside the EU: 0 %).
  const fiscal = brand?.piva ? { piva: brand.piva, vatScheme: brand.vatScheme, ...taxOf(po.totalCents, po.supplier?.country) } : null

  return { ...po, fiscal }
}

/** How many euro one unit of the delivery's currency is: its own rate, else the stored one; null when neither is known. */
export async function rateToEuro(ship: { currencyCode: string | null; exchangeRate: unknown }): Promise<number | null> {
  const code = (ship.currencyCode ?? 'EUR').toUpperCase()
  if (code === 'EUR') return 1
  const own = ship.exchangeRate == null ? null : Number(ship.exchangeRate)
  if (own != null && Number.isFinite(own) && own > 0) return own
  const stored = await storedFxRate(prisma as never, 'EUR', code)
  return stored && stored > 0 ? 1 / stored : null
}

/** The three-way match of a PO (ordered, received, landed cost), or null when there is no such PO. */
export async function readPurchaseOrderMatch(id: string) {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: {
      items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] },
      // PO.11 — fetch the full cost detail for each linked shipment
      // so the landed-cost roll-up can prorate shipping / customs /
      // duties / insurance across the receive batches.
      inboundShipments: {
        select: {
          id: true,
          status: true,
          arrivedAt: true,
          currencyCode: true,
          exchangeRate: true,
          shippingCostCents: true,
          customsCostCents: true,
          dutiesCostCents: true,
          insuranceCostCents: true,
          items: {
            select: {
              purchaseOrderItemId: true,
              quantityReceived: true,
              unitCostCents: true,
            },
          },
        },
      },
    },
  })
  if (!po) return null

  const poiIds = po.items.map((it) => it.id)
  // PO.10 still wants the flat list of shipment items; flatten from
  // the nested include rather than running a second query.
  const shipmentItems = po.inboundShipments.flatMap((s) =>
    s.items
      .filter((it) => it.purchaseOrderItemId && poiIds.includes(it.purchaseOrderItemId))
      .map((it) => ({
        purchaseOrderItemId: it.purchaseOrderItemId,
        quantityReceived: it.quantityReceived,
        unitCostCents: it.unitCostCents,
      })),
  )

  // Roll up per-line actuals from the receive side.
  const byPoi = new Map<string, { qty: number; weightedCostNum: number; sampleCount: number }>()
  for (const si of shipmentItems) {
    if (!si.purchaseOrderItemId) continue
    const prev = byPoi.get(si.purchaseOrderItemId) ?? { qty: 0, weightedCostNum: 0, sampleCount: 0 }
    prev.qty += si.quantityReceived ?? 0
    if (si.unitCostCents != null && si.quantityReceived > 0) {
      prev.weightedCostNum += si.unitCostCents * si.quantityReceived
      prev.sampleCount += si.quantityReceived
    }
    byPoi.set(si.purchaseOrderItemId, prev)
  }

  // ── PO.11 — landed-cost rollup ─────────────────────────────
  //
  // For each linked InboundShipment:
  //   1. overhead = shipping + customs + duties + insurance,
  //      in the shipment's currency
  //   2. receivedUnits = sum(quantityReceived across items)
  //   3. per-unit overhead = overhead / receivedUnits
  //   4. for each item: landed_unit_cost (shipment-ccy) =
  //                       unitCostCents + per_unit_overhead
  //   5. EUR conversion via shipment.exchangeRate (Decimal → number)
  //
  // Aggregate per POI:
  //   - sum landed cost in shipment ccy AND in EUR
  //   - units count
  //
  // Totals block reports overhead breakdown in EUR (the canonical
  // base) so the UI doesn't have to mix currencies.
  const landedByPoi = new Map<
    string,
    { units: number; landedCentsPoCcy: number; landedCentsEur: number }
  >()
  let overheadShippingEurCents = 0
  let overheadCustomsEurCents = 0
  let overheadDutiesEurCents = 0
  let overheadInsuranceEurCents = 0
  let goodsEurCents = 0
  const rateMissing = new Set<string>()

  // PO currency may differ from each shipment's. We report landed
  // unit cost in the PO currency when the shipment matches, and
  // fall back to EUR-converted figures otherwise. The UI surfaces
  // EUR-converted totals to keep the page readable when mixed.
  for (const ship of po.inboundShipments) {
    const overheadShipCents =
      (ship.shippingCostCents ?? 0) +
      (ship.customsCostCents ?? 0) +
      (ship.dutiesCostCents ?? 0) +
      (ship.insuranceCostCents ?? 0)
    const receivedUnits = ship.items.reduce(
      (s, it) => s + (it.quantityReceived ?? 0),
      0,
    )
    const perUnitOverhead =
      receivedUnits > 0 ? overheadShipCents / receivedUnits : 0

    // Into euro with the rate of this delivery, else with the stored rate. Neither: the real cost is not known, and
    // says so. (Until 2026-12-24 a missing rate counted as 1:1.)
    const fxToEur = await rateToEuro(ship)
    if (fxToEur == null) {
      rateMissing.add((ship.currencyCode ?? 'EUR').toUpperCase())
      continue
    }

    overheadShippingEurCents += Math.round((ship.shippingCostCents ?? 0) * fxToEur)
    overheadCustomsEurCents += Math.round((ship.customsCostCents ?? 0) * fxToEur)
    overheadDutiesEurCents += Math.round((ship.dutiesCostCents ?? 0) * fxToEur)
    overheadInsuranceEurCents += Math.round((ship.insuranceCostCents ?? 0) * fxToEur)

    for (const item of ship.items) {
      if (!item.purchaseOrderItemId) continue
      const q = item.quantityReceived ?? 0
      if (q <= 0) continue
      const unitCost = item.unitCostCents ?? 0
      const landedShipUnitCents = unitCost + perUnitOverhead
      const landedShipTotalCents = landedShipUnitCents * q
      const landedEurTotalCents = Math.round(landedShipTotalCents * fxToEur)
      goodsEurCents += Math.round(unitCost * q * fxToEur)

      const prev = landedByPoi.get(item.purchaseOrderItemId) ?? {
        units: 0,
        landedCentsPoCcy: 0,
        landedCentsEur: 0,
      }
      prev.units += q
      prev.landedCentsPoCcy += landedShipTotalCents
      prev.landedCentsEur += landedEurTotalCents
      landedByPoi.set(item.purchaseOrderItemId, prev)
    }
  }

  const ppvWarningBp = Math.max(0, Number(process.env.NEXUS_PO_PPV_WARNING_BP) || 200)
  const tolerance = Math.max(0, Number(process.env.NEXUS_PO_AUTO_CLOSE_TOLERANCE_UNITS) || 0)

  let totalOrdered = 0
  let totalReceived = 0
  let totalOrderedCents = 0
  let totalReceivedCents = 0
  let ppvFlags = 0
  let overReceipts = 0
  // Each line by itself: ten too many of one size do not fill the gap of another. Units closed short will not come.
  let shortfallUnits = 0
  let underReceipts = 0

  const lines = po.items.map((it) => {
    const actuals = byPoi.get(it.id)
    const receivedQty = actuals?.qty ?? 0
    const receivedAvgUnitCostCents =
      actuals && actuals.sampleCount > 0
        ? Math.round(actuals.weightedCostNum / actuals.sampleCount)
        : null

    const orderedSubtotal = it.unitCostCents * it.quantityOrdered
    const receivedSubtotal =
      receivedAvgUnitCostCents != null
        ? receivedAvgUnitCostCents * receivedQty
        : it.unitCostCents * receivedQty // fall back to ordered cost when actuals unknown

    const qtyDelta = receivedQty - it.quantityOrdered // negative = under, positive = over
    const ppvBp =
      receivedAvgUnitCostCents != null && it.unitCostCents > 0
        ? Math.round(((receivedAvgUnitCostCents - it.unitCostCents) / it.unitCostCents) * 10000)
        : 0

    let lineStatus: 'matched' | 'partial' | 'over' | 'price-variance' | 'pending'
    if (receivedQty === 0) lineStatus = 'pending'
    else if (qtyDelta > 0) lineStatus = 'over'
    else if (qtyDelta < -tolerance) lineStatus = 'partial'
    else if (Math.abs(ppvBp) > ppvWarningBp) lineStatus = 'price-variance'
    else lineStatus = 'matched'

    if (qtyDelta > 0) overReceipts++
    if (lineStatus === 'partial') underReceipts++
    if (Math.abs(ppvBp) > ppvWarningBp) ppvFlags++

    totalOrdered += it.quantityOrdered
    totalReceived += receivedQty
    shortfallUnits += Math.max(0, it.quantityOrdered - receivedQty - (it.quantityCancelled ?? 0))
    totalOrderedCents += orderedSubtotal
    totalReceivedCents += receivedSubtotal

    // PO.11 — landed cost lookup for this PO line.
    const landed = landedByPoi.get(it.id)
    const landedUnitCentsPoCcy =
      landed && landed.units > 0
        ? Math.round(landed.landedCentsPoCcy / landed.units)
        : null
    const landedUnitCentsEur =
      landed && landed.units > 0
        ? Math.round(landed.landedCentsEur / landed.units)
        : null

    return {
      purchaseOrderItemId: it.id,
      productId: it.productId,
      sku: it.sku,
      supplierSku: it.supplierSku,
      note: it.note,
      orderedQty: it.quantityOrdered,
      receivedQty,
      // Inbound close short: units closed short will not come.
      cancelledQty: it.quantityCancelled ?? 0,
      openQty: Math.max(0, it.quantityOrdered - receivedQty - (it.quantityCancelled ?? 0)),
      orderedUnitCostCents: it.unitCostCents,
      receivedAvgUnitCostCents,
      orderedSubtotalCents: orderedSubtotal,
      receivedSubtotalCents: receivedSubtotal,
      qtyDelta,
      ppvBp,
      ppvCents:
        receivedAvgUnitCostCents != null && receivedQty > 0
          ? (receivedAvgUnitCostCents - it.unitCostCents) * receivedQty
          : 0,
      status: lineStatus,
      // PO.11 — per-line landed cost. PoCcy = PO currency, Eur =
      // canonical base. UI surfaces Eur when shipments mix
      // currencies; PoCcy when they match.
      landedUnitCentsPoCcy,
      landedUnitCentsEur,
      landedSubtotalCentsEur: landed?.landedCentsEur ?? 0,
    }
  })

  const totalCostVarianceCents = totalReceivedCents - totalOrderedCents
  const withinTolerance = overReceipts === 0 && shortfallUnits <= tolerance
  const linkedShipmentCount = po.inboundShipments.length

  // PO.11 — total landed cost in EUR = goods + overhead.
  const overheadTotalEurCents =
    overheadShippingEurCents +
    overheadCustomsEurCents +
    overheadDutiesEurCents +
    overheadInsuranceEurCents
  const landedTotalEurCents = goodsEurCents + overheadTotalEurCents

  return {
    poNumber: po.poNumber,
    status: po.status,
    currencyCode: po.currencyCode,
    toleranceUnits: tolerance,
    ppvWarningBp,
    totals: {
      orderedQty: totalOrdered,
      receivedQty: totalReceived,
      shortfallUnits,
      orderedCents: totalOrderedCents,
      receivedCents: totalReceivedCents,
      varianceCents: totalCostVarianceCents,
      withinTolerance,
    },
    // PO.11 — Landed cost roll-up. All amounts in EUR cents so the
    // UI doesn't have to mix currencies; line-level landedUnitCents
    // also exposes the PO-currency figure for unmixed cases.
    landed: {
      goodsEurCents: rateMissing.size ? null : goodsEurCents,
      overheadShippingEurCents: rateMissing.size ? null : overheadShippingEurCents,
      overheadCustomsEurCents: rateMissing.size ? null : overheadCustomsEurCents,
      overheadDutiesEurCents: rateMissing.size ? null : overheadDutiesEurCents,
      overheadInsuranceEurCents: rateMissing.size ? null : overheadInsuranceEurCents,
      overheadTotalEurCents: rateMissing.size ? null : overheadTotalEurCents,
      totalEurCents: rateMissing.size ? null : landedTotalEurCents,
      /** Currencies of deliveries that no rate turns into euro: the sums are not known then. */
      rateMissing: [...rateMissing],
      overheadShareBp:
        landedTotalEurCents > 0
          ? Math.round((overheadTotalEurCents / landedTotalEurCents) * 10000)
          : 0,
    },
    flags: {
      ppvLines: ppvFlags,
      overReceiptLines: overReceipts,
      underReceiptLines: underReceipts,
    },
    invoice: {
      // No invoice ingestion yet; placeholder so the UI can keep
      // the third column reserved.
      status: 'not-tracked' as const,
    },
    linkedShipmentCount,
    lines,
  }
}

// ── 08 S9 — the writes ─────────────────────────────────────────────────────────────────────────────────

/** The input of POST /api/fulfillment/purchase-orders (and Claude's draft-purchase-order). */
export type CreatePurchaseOrderInput = {
    supplierId?: string
    warehouseId?: string
    expectedDeliveryDate?: string
    notes?: string
    // PO.5 — currency lives on the PO header so line-item cents
    // are unambiguous. Default EUR matches the Supplier model's
    // defaultCurrency default.
    currencyCode?: string
    // PO-Plus.8 — optional drop-ship address. JSON blob passed
    // through verbatim; the factory PDF renders it as the
    // "Ship to" block when present (instead of the warehouse).
    shipToAddress?: Record<string, unknown> | null
    items?: Array<{
      productId?: string
      sku: string
      supplierSku?: string
      quantityOrdered: number
      unitCostCents?: number
      // PO.5 — per-line note, persisted via the PO.1 column added
      // to PurchaseOrderItem. Surfaces in the factory PDF in PO.12.
      note?: string
      // PD.1 — factory-facing naming (per-line override).
      factoryName?: string
      factorySize?: string
      factorySpec?: string
    }>
}

/**
 * A DRAFT order with its lines (null: no lines). Made by buying/make-order.ts, as every order is: what the body leaves out
 * (warehouse, date, price, factory names) is filled in there, and the same `createKey` never makes a second order.
 */
export async function createPurchaseOrder(body: CreatePurchaseOrderInput, by: { source?: OrderSource; createdBy?: string | null; createKey?: string | null } = {}) {
  const items = Array.isArray(body.items) ? body.items : []
  if (items.length === 0) return null
  const { order } = await makeOrder({
    source: by.source ?? 'HAND', createdBy: by.createdBy, createKey: by.createKey,
    supplierId: body.supplierId || null, warehouseId: body.warehouseId || undefined, currencyCode: body.currencyCode || undefined,
    expectedDeliveryDate: body.expectedDeliveryDate ? new Date(body.expectedDeliveryDate) : undefined,
    notes: body.notes, shipToAddress: body.shipToAddress,
    lines: items.map((it) => ({ ...it, quantity: it.quantityOrdered })),
  })
  return order
}
