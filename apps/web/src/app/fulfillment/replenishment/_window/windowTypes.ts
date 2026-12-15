/**
 * ISR v2 RE-3 — the answers the Replenishment window reads (types only).
 *
 *   GET /fulfillment/replenishment/:productId/forecast-detail        DetailBody
 *   GET /fulfillment/replenishment/products/:id/supplier-comparison  { candidates: SupplierCandidate[] }
 *   GET /fulfillment/replenishment/forecast-accuracy?sku=            AccuracyRead
 *   GET /fulfillment/replenishment/:productId/history?limit=50       { history: HistoryRead[] }
 *   GET /fulfillment/replenishment/fba-restock/by-sku/:sku?marketplaceCode=   RestockRow (null: none)
 */
import type { AccuracyRead, HistoryRead, SeriesPoint, SupplierCandidate, WindowCover, WindowLocation, WindowShipment } from './skuWindowModel'

export interface DetailRecommendation {
  id: string
  urgency: string
  reorderPoint: number
  reorderQuantity: number
  safetyStockUnits: number | null
  eoqUnits: number | null
  constraintsApplied: string[]
  unitCostCents: number | null
  velocity: number | string
  generatedAt: string
  leadTimeStdDevDays?: number | string | null
  unitCostCurrency?: string | null
  fxRateUsed?: number | string | null
  rawVelocity?: number | string | null
  substitutionAdjustedDelta?: number | string | null
  freightCostPerUnitCents?: number | null
  landedCostPerUnitCents?: number | null
  amazonRecommendedQty?: number | null
}

export interface DetailSubstitution {
  id: string
  primaryProductId: string
  substituteProductId: string
  substitutionFraction: number | string
  primary?: { id: string; sku: string; name: string } | null
  substitute?: { id: string; sku: string; name: string } | null
}

export interface DetailBody {
  product: { id: string; sku: string; name: string; currentStock: number }
  atp: {
    leadTimeDays: number
    leadTimeSource: string
    inboundWithinLeadTime: number
    totalOpenInbound: number
    openShipments: WindowShipment[]
    byLocation?: WindowLocation[]
    totalAvailable?: number
  } | null
  channelCover?: WindowCover[]
  recommendation?: DetailRecommendation | null
  model: string | null
  generationTag: string | null
  signals: unknown
  series: SeriesPoint[]
  substitutions?: DetailSubstitution[]
}

export interface ComparisonBody { candidates: SupplierCandidate[] }
export interface HistoryBody { history: HistoryRead[] }
export interface RestockRow { marketplaceCode: string; recommendedReplenishmentQty: number | null; asOf: string | null }
export type { AccuracyRead }
