/**
 * Easy Send slice 8 — one unit's weight and size, with where they come from (`FbaUnitFacts`, @nexus/shared/fba-send).
 *
 *   1. the product (`Product.weightValue`, `dim*`): the only one the boxes are counted with;
 *   2. what Nexus stored from Amazon earlier (`Product.categoryAttributes`, Amazon's own attribute shapes);
 *   3. the listing itself (`getListingsItem`, through the channel gateway), only when the window asks for it.
 *
 * 2 and 3 are suggestions for a field that is empty: nothing here writes, and a stored value is never replaced. The person
 * saves the value on the product (`PATCH /api/products/bulk`, `unitFactChanges`). A number whose unit is missing or
 * unknown, and entries that disagree, are "not known": a wrong unit makes wrong boxes and a wrong Amazon price.
 */
import {
  FBA_SEND_COPY, lengthCm, storedCm, storedKg, unitWeightKg,
  type FbaUnitFacts, type FbaUnitFactSource, type FbaUnitSizeFact, type FbaUnitWeightFact,
} from '@nexus/shared/fba-send'
import { AMAZON_EU_BOX } from '@nexus/shared/stock-cases'
import { logger } from '../../utils/logger.js'

const COPY = FBA_SEND_COPY.unitFacts
type AmazonSource = Exclude<FbaUnitFactSource, 'PRODUCT'>
export interface AmazonUnitFacts {
  weight: FbaUnitWeightFact | null
  size: FbaUnitSizeFact | null
}

/* ── the product ──────────────────────────────────────────────────────────────────────────────── */

type Num = { toString(): string } | null
export interface ProductUnitRow {
  weightValue: Num
  weightUnit: string | null
  dimLength: Num
  dimWidth: Num
  dimHeight: Num
  dimUnit: string | null
}

/** What the product holds. A stored number Nexus cannot read (no unit, an unknown one, a side missing) is given as stored. */
export function productUnitFacts(product: ProductUnitRow): FbaUnitFacts {
  const text = (value: Num) => (value !== null && Number(value.toString()) > 0 ? value.toString() : null)
  const unitOf = (unit: string | null) => unit?.trim() || `(${COPY.noUnit})`
  const weight = text(product.weightValue)
  const kg = unitWeightKg(weight, product.weightUnit)
  const sides = [product.dimLength, product.dimWidth, product.dimHeight].map(text)
  const [length, width, height] = sides.map((side) => lengthCm(side, product.dimUnit))
  const size = length !== null && width !== null && height !== null ? { lengthCm: length, widthCm: width, heightCm: height } : null
  return {
    weight: kg !== null ? { kg, source: 'PRODUCT', words: COPY.product } : null,
    weightUnclear: kg === null && weight !== null ? `${weight} ${unitOf(product.weightUnit)}` : null,
    size: size && { ...size, source: 'PRODUCT', words: COPY.product },
    sizeUnclear: size === null && sides.some((side) => side !== null) ? `${sides.map((side) => side ?? '–').join(' × ')} ${unitOf(product.dimUnit)}` : null,
  }
}

/* ── Amazon's attributes ──────────────────────────────────────────────────────────────────────── */

const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
/** An attribute's entries: Amazon sends a list, a value saved in Nexus may be one object. */
const entriesOf = (attributes: Record<string, unknown>, key: string): unknown[] => {
  const raw = attributes[key]
  return Array.isArray(raw) ? raw : record(raw) ? [raw] : []
}
/** The one thing all entries say; null when one cannot be read or two disagree. */
function agreed<T>(values: Array<T | null>): T | null {
  const [first] = values
  return first !== undefined && first !== null && values.every((value) => JSON.stringify(value) === JSON.stringify(first)) ? first : null
}
/** `{ value, unit }` in kg. More than a box to Amazon may weigh is a wrong unit (600 "kilograms"), not a weight. */
function kgOf(entry: unknown): number | null {
  const kg = storedKg(unitWeightKg(record(entry)?.value, record(entry)?.unit))
  return kg !== null && kg <= AMAZON_EU_BOX.maxKg ? kg : null
}
function sizeOf(entry: unknown): { lengthCm: number; widthCm: number; heightCm: number } | null {
  const [length, width, height] = ['length', 'width', 'height'].map((side) => {
    const measure = record(record(entry)?.[side])
    return storedCm(lengthCm(measure?.value, measure?.unit))
  })
  return length !== null && width !== null && height !== null ? { lengthCm: length, widthCm: width, heightCm: height } : null
}

/**
 * The weight and size in a set of Amazon attributes. The package is what is sent, so it comes first; the bare item's weight
 * only when Amazon has no package weight (its words say so), the bare item's size never (a jacket laid flat is not its pack).
 */
export function amazonUnitFacts(attributes: unknown, source: AmazonSource): AmazonUnitFacts {
  const bag = record(attributes)
  if (!bag) return { weight: null, size: null }
  const packaged = entriesOf(bag, 'item_package_weight')
  const kg = agreed((packaged.length > 0 ? packaged : entriesOf(bag, 'item_weight')).map(kgOf))
  const size = agreed(entriesOf(bag, 'item_package_dimensions').map(sizeOf))
  return {
    weight: kg !== null ? { kg, source, words: (packaged.length > 0 ? COPY.packageOf : COPY.itemOf)[source] } : null,
    size: size && { ...size, source, words: COPY.packageOf[source] },
  }
}

/** The empty ones filled with a suggestion; what the product holds, readable or not, stays as it is. */
export function withSuggestion(facts: FbaUnitFacts, amazon: AmazonUnitFacts): FbaUnitFacts {
  return {
    ...facts,
    weight: facts.weight ?? (facts.weightUnclear === null ? amazon.weight : null),
    size: facts.size ?? (facts.sizeUnclear === null ? amazon.size : null),
  }
}

/* ── the listing ──────────────────────────────────────────────────────────────────────────────── */

/** One window asks Amazon for at most this many listings, and waits at most this long: a person can always type the weight. */
export const LISTING_READS_MAX = 10
export const LISTING_WAIT_MS = 8_000

/**
 * The weight and size on the Amazon listings of these SKUs, by productId. A read through the channel gateway; best effort:
 * a listing Amazon does not answer for (refused, held, slow) is simply missing.
 */
export async function listingUnitFacts(
  skus: ReadonlyArray<{ productId: string; msku: string }>,
  market: { accountId: string; marketplaceId: string },
  waitMs: number = LISTING_WAIT_MS,
): Promise<Map<string, AmazonUnitFacts>> {
  const out = new Map<string, AmazonUnitFacts>()
  if (skus.length === 0) return out
  const { inboundFakeActive } = await import('../../clients/amazon-fba-inbound-v2.client.js')
  if (await inboundFakeActive()) return out // the fake Amazon has no listings: never ask the real one beside it
  const { amazonSpApiClient } = await import('../../clients/amazon-sp-api.client.js')
  const { getAmazonSellerId } = await import('../../lib/amazon-sp-client.js')
  const read = async (sku: { productId: string; msku: string }, sellerId: string) => {
    try {
      // `accountId` picks the account in the client's proxy (profiles on); its options type does not list it.
      const request = { accountId: market.accountId, sellerId, sku: sku.msku, marketplaceId: market.marketplaceId, includedData: ['attributes'] as Array<'attributes'> }
      const answer = await amazonSpApiClient.getListingsItem(request)
      if (!answer.success) throw new Error(answer.error ?? 'no detail')
      out.set(sku.productId, amazonUnitFacts((answer.rawResponse as { attributes?: unknown } | undefined)?.attributes, 'AMAZON_LISTING'))
    } catch (error) {
      logger.warn('[fba-send] the listing gave no weight', { productId: sku.productId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const all = getAmazonSellerId(market.accountId)
    .then((sellerId) => Promise.all(skus.slice(0, LISTING_READS_MAX).map((sku) => read(sku, sellerId))))
    .catch((error) => logger.warn('[fba-send] no Amazon account to read listings with', { error: error instanceof Error ? error.message : String(error) }))
  let timer: NodeJS.Timeout | undefined
  await Promise.race([all, new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs) })])
  clearTimeout(timer)
  return new Map(out) // an answer that comes later changes nothing the window was told
}
