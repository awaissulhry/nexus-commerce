export interface SummaryLevel {
  locationType: string
  quantity: number
}

/**
 * Pure: roll StockLevel rows into the FBA / FBM / total split the stock and products grids show.
 * W1-9 (Owner D2, 2026-12-09): FBM = own WAREHOUSE locations only, everywhere (the FBM cell's compare-and-swap base
 * included). Channel mirrors (SHOPIFY_LOCATION, CHANNEL_RESERVED) are the channel's number and are in neither;
 * before, FBM was "every location that isn't AMAZON_FBA". totalStock = FBA + FBM.
 */
export function summarizeProductStock(levels: SummaryLevel[]): {
  fbaStock: number
  fbmStock: number
  totalStock: number
} {
  let fba = 0
  let fbm = 0
  for (const l of levels) {
    if (l.locationType === 'AMAZON_FBA') fba += l.quantity
    else if (l.locationType === 'WAREHOUSE') fbm += l.quantity
  }
  return { fbaStock: fba, fbmStock: fbm, totalStock: fba + fbm }
}

export interface BucketLevel {
  locationType: string
  quantity: number
  reserved: number
  available: number
}

export interface StockBucket {
  onHand: number
  reserved: number
  available: number
}

export interface StockBuckets {
  /** Own WAREHOUSE shelves: the stock page's on hand / reserved / available (plan §2). */
  own: StockBucket
  /** Amazon's number at FBA. Shown apart, read-only, never added to `own`. */
  fba: StockBucket
  /** Channel mirrors (SHOPIFY_LOCATION, CHANNEL_RESERVED): the channel's number. Shown apart, never added. */
  mirror: { onHand: number }
}

/**
 * Pure: the stock numbers contract (docs/fulfillment-redesign/stock/plan.md §2). On hand, reserved and available
 * are own WAREHOUSE locations only — what listings follow (`recomputeProductTotalStock` sums the same rows). FBA and
 * the channel mirrors are separate buckets, never summed into the own numbers. A shared pool is not a StockLevel of
 * this business and is carried beside these by `poolSource`.
 */
export function stockBuckets(levels: ReadonlyArray<BucketLevel>): StockBuckets {
  const own: StockBucket = { onHand: 0, reserved: 0, available: 0 }
  const fba: StockBucket = { onHand: 0, reserved: 0, available: 0 }
  const mirror = { onHand: 0 }
  for (const l of levels) {
    if (l.locationType === 'WAREHOUSE') {
      own.onHand += l.quantity; own.reserved += l.reserved; own.available += l.available
    } else if (l.locationType === 'AMAZON_FBA') {
      fba.onHand += l.quantity; fba.reserved += l.reserved; fba.available += l.available
    } else {
      mirror.onHand += l.quantity
    }
  }
  return { own, fba, mirror }
}
