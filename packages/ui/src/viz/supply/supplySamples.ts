/**
 * Sample supply statuses for the catalog page and the tests — the SKUs of board X01 (GALE jacket black M and friends).
 * The level, the where and the next step come from the shared rules (`combineLanes`, `supplyNext`), as the server
 * builds them, so a sample can never show a status the server could not send.
 */
import {
  combineLanes,
  supplyNext,
  type SupplyLaneStatus,
  type SupplyLevel,
  type SupplyPipeline,
  type SupplyStatus,
} from '@nexus/shared/supply-status'

type LaneIn = Pick<SupplyLaneStatus, 'level' | 'units' | 'coverDays'> & Partial<SupplyLaneStatus>

const lane = (which: 'OWN' | 'FBA', l: LaneIn): SupplyLaneStatus => ({
  lane: which, rule: l.rule ?? '', basis: l.coverDays === null ? 'UNITS' : 'COVER', leadTimeDays: which === 'OWN' ? 14 : 9, speed: 1, ...l,
})

const EMPTY_PIPE: SupplyPipeline = {
  po: { onOrderUnits: 0, draftUnits: 0, first: null },
  inbound: { units: 0, first: null },
  fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null },
}

export interface SupplySampleInput {
  sku: string
  name?: string
  own: LaneIn
  fba?: LaneIn | null
  pipeline?: {
    po?: Partial<SupplyPipeline['po']>
    inbound?: Partial<SupplyPipeline['inbound']>
    fba?: Partial<SupplyPipeline['fba']>
  }
  reorderQuantity?: number
  ads?: SupplyStatus['ads']
}

/** One status from its lanes and pipeline, through the shared rules. */
export function supplySample(i: SupplySampleInput): SupplyStatus {
  const own = lane('OWN', i.own)
  const fba = i.fba ? lane('FBA', i.fba) : null
  const pipeline: SupplyPipeline = {
    po: { ...EMPTY_PIPE.po, ...i.pipeline?.po },
    inbound: { ...EMPTY_PIPE.inbound, ...i.pipeline?.inbound },
    fba: { ...EMPTY_PIPE.fba, ...i.pipeline?.fba },
  }
  const { level, which, rule } = combineLanes(own, fba)
  const productId = `prod-${i.sku}`
  const where = { which, own, fba }
  return {
    productId, sku: i.sku, name: i.name ?? null, level, rule, where,
    coverDays: { own: own.coverDays, fba: fba?.coverDays ?? null },
    next: supplyNext({ productId, sku: i.sku, level, where, pipeline, reorderQuantity: i.reorderQuantity ?? 0 }),
    pipeline, ads: i.ads ?? null,
  }
}

const PO_2662 = { poId: 'po-2662', poNumber: 'PO-2662', status: 'SENT', eta: '2026-12-18T00:00:00Z', etaSource: 'SUPPLIER_CONFIRMED' as const, draft: false }

/** The board's cards and cells, keyed by what they show. */
export const SUPPLY_SAMPLES = {
  /** X01 §5 card 1 / X13: own 0, Amazon critical, PO-2662 lands 18 Dec, the send capped by own stock. */
  outBoth: supplySample({
    sku: 'GALE-JKT-BLK-M', name: 'GALE jacket black M',
    own: { level: 'OUT', units: 0, coverDays: 0, speed: 1.2, rule: '0 sellable' },
    fba: { level: 'CRITICAL', units: 11, coverDays: 4, speed: 2.6, rule: 'cover 4 d ≤ ½ lead time 9 d' },
    pipeline: {
      po: { onOrderUnits: 0, first: PO_2662 },
      inbound: { units: 168, first: { shipmentId: 'ib-2662a', reference: 'PO-2662', eta: '2026-12-18T00:00:00Z', late: false, lateDays: 0 } },
      fba: { sendQty: 0, capReason: 'OWN_STOCK' },
    },
    ads: { loweredForStock: true, since: '2026-12-12T09:00:00Z' },
  }),
  /** X01 §2 Out · Own: the inbound is 5 days late (amber link). */
  outOwnLate: supplySample({
    sku: 'MOSS-GLV-S', own: { level: 'OUT', units: 0, coverDays: 0, rule: '0 sellable' },
    pipeline: { inbound: { units: 24, first: { shipmentId: 'ib-2655', reference: 'PO-2655', eta: '2026-12-09T00:00:00Z', late: true, lateDays: 5 } } },
  }),
  /** X01 §2 Out · FBA: Amazon 0, own fine (20 d), a plan under way. */
  outFba: supplySample({
    sku: 'AIRMESH-JKT-L', own: { level: 'OK', units: 30, coverDays: 20, rule: 'cover 20 d > lead time 14 d' },
    fba: { level: 'OUT', units: 0, coverDays: 0, rule: '0 sellable' },
    pipeline: { fba: { inPlans: 24 } },
  }),
  /** X01 §2 Critical · Own: draft a PO of 48. */
  criticalOwn: supplySample({
    sku: 'GALE-JKT-BLK-S', own: { level: 'CRITICAL', units: 5, coverDays: 4, rule: 'cover 4 d ≤ ½ lead time 14 d' }, reorderQuantity: 48,
  }),
  /** X01 §5 card 2: Amazon low, own fine, a send of 40 proposed. */
  lowFba: supplySample({
    sku: 'GALE-JKT-RED-M', own: { level: 'OK', units: 36, coverDays: 30, rule: 'cover 30 d > lead time 14 d' },
    fba: { level: 'LOW', units: 18, coverDays: 7, speed: 2.6, rule: 'cover 7 d ≤ lead time 9 d' },
    pipeline: { fba: { sendQty: 40 } },
    ads: { loweredForStock: false, since: null },
  }),
  /** X01 §3: no sales, the unit fallback (3 u ≤ low line 5 u). */
  lowNoSales: supplySample({
    sku: 'XAV-CAP-BLK', own: { level: 'LOW', units: 3, coverDays: null, speed: 0, rule: 'no sales · 3 u ≤ low line 5 u' }, reorderQuantity: 12,
  }),
  /** X01 §5 card 3: OK, not sold on FBA, nothing to do. */
  okOwn: supplySample({
    sku: 'GALE-PNT-BLK-M', own: { level: 'OK', units: 49, coverDays: 41, rule: 'cover 41 d > lead time 14 d' },
  }),
  /** X01 §2 OK · Both. */
  okBoth: supplySample({
    sku: 'GALE-JKT-BLK-XL', own: { level: 'OK', units: 40, coverDays: 38, rule: 'cover 38 d > lead time 14 d' },
    fba: { level: 'OK', units: 60, coverDays: 44, rule: 'cover 44 d > lead time 9 d' },
  }),
  /** X01 §5 card 4: a slow mover — stop buying, review in Stock. */
  overOwn: supplySample({
    sku: 'MOSS-JKT-GRN-XXL', own: { level: 'OVER', units: 57, coverDays: 190, speed: 0.3, rule: 'cover 190 d > 120 d' },
  }),
} satisfies Record<string, SupplyStatus>

/** One sample per level (the catalog's ladder row). */
export const SUPPLY_SAMPLE_BY_LEVEL: Record<SupplyLevel, SupplyStatus> = {
  OUT: SUPPLY_SAMPLES.outBoth, CRITICAL: SUPPLY_SAMPLES.criticalOwn, LOW: SUPPLY_SAMPLES.lowFba, OK: SUPPLY_SAMPLES.okOwn, OVER: SUPPLY_SAMPLES.overOwn,
}
