/**
 * eBay Inventory Import Service
 *
 * Pulls live inventory items from the eBay Inventory API and upserts them
 * as Nexus Product records. Use this when eBay is the source of truth for
 * a product — i.e. you have eBay listings but no Nexus product yet.
 *
 * For reconciling EXISTING Nexus products to eBay listings, use
 * listing-reconciliation.service.ts (runEbayReconciliation).
 *
 * API used: GET /sell/inventory/v1/inventory_item (paginated, limit 200)
 * Auth: user-level OAuth via EbayAuthService.getValidToken()
 */

import { ebaySend } from './gateway/ebay.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { ebayAuthService } from './ebay-auth.service.js'
import { tryResolveConnection } from './connection-resolver.service.js'
import { mergeCategoryAttributes } from './pim/category-attributes-write.js'

const EBAY_API_BASE = process.env.EBAY_API_BASE ?? 'https://api.ebay.com'

interface EbayInventoryItem {
  sku: string
  product?: {
    title?: string
    description?: string
    aspects?: Record<string, string[]>
    imageUrls?: string[]
    ean?: string[]
    upc?: string[]
    mpn?: string
  }
  availability?: {
    shipToLocationAvailability?: { quantity?: number }
  }
  condition?: string
  packageWeightAndSize?: {
    weight?: { value?: number; unit?: string }
    dimensions?: { length?: number; width?: number; height?: number; unit?: string }
  }
}

async function fetchAllInventoryItems(accessToken: string, connectionId: string): Promise<EbayInventoryItem[]> {
  const all: EbayInventoryItem[] = []
  let offset = 0
  const limit = 200

  while (true) {
    const res = await ebaySend(connectionId,
      `${EBAY_API_BASE}/sell/inventory/v1/inventory_item?limit=${limit}&offset=${offset}`,
      { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' } }
    )
    if (!res.ok) {
      const body = await res.text().catch(() => '(no body)')
      throw new Error(`eBay GET /inventory_item failed: ${res.status} ${body}`)
    }
    const data: any = await res.json()
    const items: EbayInventoryItem[] = data.inventoryItems ?? []
    all.push(...items)
    if (all.length >= (data.total ?? 0) || items.length < limit) break
    offset += limit
  }

  return all
}

function extractAspect(aspects: Record<string, string[]> | undefined, keys: string[]): string | undefined {
  if (!aspects) return undefined
  for (const k of keys) {
    const val = aspects[k]?.[0]
    if (val) return val
  }
  return undefined
}

/** One fact eBay has for a product: the columns (or the attribute) it would fill, and the words a person reads. */
interface EbayFact { key: string; label: string; columns?: Record<string, unknown>; attribute?: { key: string; value: string }; words: string }
type StoredProduct = NonNullable<Awaited<ReturnType<typeof storedProducts>>[number]>

const storedProducts = (skus: string[]) => prisma.product.findMany({
  where: { sku: { in: skus } },
  select: { id: true, sku: true, deletedAt: true, name: true, brand: true, manufacturer: true, ean: true, upc: true, categoryAttributes: true,
    weightValue: true, weightUnit: true, dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true },
})

const text = (value: unknown): string => (value === null || value === undefined ? '' : String(value)).trim()
/** Number plus unit as one fact: "2 kg". A unit without its number is no fact. */
const measure = (values: unknown[], unit: unknown): string => (values.every((v) => text(v) === '') ? '' : `${values.map((v) => text(v) === '' ? '?' : String(Number(v))).join(' × ')} ${text(unit)}`.trim())

/** What eBay says about one item. Only facts eBay really gave: an item without a title never turns the SKU into a name. */
function factsOf(item: EbayInventoryItem): EbayFact[] {
  const aspects = item.product?.aspects ?? {}
  const facts: EbayFact[] = []
  const column = (key: string, label: string, value: string | undefined) => { if (text(value)) facts.push({ key, label, columns: { [key]: value }, words: text(value) }) }
  column('name', 'Name', item.product?.title)
  column('brand', 'Brand', extractAspect(aspects, ['Brand', 'Marke', 'Marca']))
  column('manufacturer', 'Manufacturer', extractAspect(aspects, ['Manufacturer', 'Hersteller', 'Produttore']))
  column('ean', 'EAN', item.product?.ean?.[0])
  column('upc', 'UPC', item.product?.upc?.[0])
  const weight = item.packageWeightAndSize?.weight
  if (weight?.value) facts.push({ key: 'weight', label: 'Weight', columns: { weightValue: weight.value, weightUnit: weight.unit }, words: measure([weight.value], weight.unit) })
  const dims = item.packageWeightAndSize?.dimensions
  if (dims && (dims.length || dims.width || dims.height)) facts.push({ key: 'box', label: 'Size of the box',
    columns: { dimLength: dims.length, dimWidth: dims.width, dimHeight: dims.height, dimUnit: dims.unit }, words: measure([dims.length, dims.width, dims.height], dims.unit) })
  const attribute = (key: string, label: string, names: string[]) => { const value = extractAspect(aspects, names); if (text(value)) facts.push({ key, label, attribute: { key, value: value! }, words: text(value) }) }
  attribute('material', 'Material', ['Material', 'Materiale', 'Werkstoff'])
  attribute('color', 'Colour', ['Color', 'Colour', 'Colore', 'Farbe'])
  attribute('apparel_size', 'Size', ['Size', 'Größe', 'Taglia'])
  return facts
}

/** What Nexus holds for the same fact, in the same words; '' = empty. */
function storedWords(product: StoredProduct, fact: EbayFact): string {
  if (fact.key === 'weight') return measure([product.weightValue], product.weightUnit)
  if (fact.key === 'box') return measure([product.dimLength, product.dimWidth, product.dimHeight], product.dimUnit)
  if (fact.attribute) {
    const value = (product.categoryAttributes as Record<string, unknown> | null)?.[fact.attribute.key]
    return value !== null && typeof value === 'object' ? JSON.stringify(value) : text(value)
  }
  return text(product[fact.key as 'name'])
}

/** One fact of a product that eBay's import would write OVER. `from` and `to` are what the person reads and says yes to. */
export interface EbayOverwrite { sku: string; field: string; label: string; from: string; to: string }
export interface EbayImportPreview {
  /** Items eBay answered. */
  total: number
  /** Not in Nexus yet: the import makes them, without a price. */
  newProducts: string[]
  /** Facts that are empty in Nexus and that eBay can fill, and on how many products. */
  fills: { facts: number; products: number }
  /** Facts both sides have, and they differ. Nothing of this is written without a yes. */
  overwrites: EbayOverwrite[]
  /** In the bin in Nexus: the import leaves them alone. */
  inBin: string[]
}
const overwriteKey = (o: Pick<EbayOverwrite, 'sku' | 'field' | 'from' | 'to'>) => JSON.stringify([o.sku, o.field, o.from, o.to])

async function readEbayItems(): Promise<EbayInventoryItem[]> {
  // Get the active eBay connection
  // MAP.3 — DECLARED. An import pulls the account's whole catalogue, so the
  // account is the input, not something derivable from a row we do not have yet.
  // 🔴 MAP.4 should let the operator pick which account to import from.
  const connection = await tryResolveConnection({ channel: 'EBAY', primary: true })
  if (!connection) {
    throw new Error('No active eBay ChannelConnection found. Complete eBay OAuth first.')
  }
  const accessToken = await ebayAuthService.getValidToken(connection.id)
  logger.info('[ebay-import] Fetching inventory items', { connection: connection.displayName })
  const items = await fetchAllInventoryItems(accessToken, connection.id)
  logger.info('[ebay-import] Items fetched', { count: items.length })
  return items
}

/** What each item would do to Nexus. Reads only. */
async function planEbayImport(items: EbayInventoryItem[]) {
  const stored = new Map((await storedProducts([...new Set(items.map((i) => i.sku))])).map((p) => [p.sku, p]))
  return items.map((item) => {
    const product = stored.get(item.sku) ?? null
    const facts = factsOf(item)
    if (!product || product.deletedAt) return { item, product, facts, fills: [] as EbayFact[], overwrites: [] as Array<EbayOverwrite & { fact: EbayFact }> }
    const held = facts.map((fact) => ({ fact, from: storedWords(product, fact) }))
    return {
      item, product, facts,
      fills: held.filter((h) => h.from === '').map((h) => h.fact),
      overwrites: held.filter((h) => h.from !== '' && h.from !== h.fact.words).map((h) => ({ sku: item.sku, field: h.fact.key, label: h.fact.label, from: h.from, to: h.fact.words, fact: h.fact })),
    }
  })
}

/** The look before the import: what is new, what gets filled, and every fact it would write over. Changes nothing. */
export async function previewEbayImport(): Promise<EbayImportPreview> {
  const plan = await planEbayImport(await readEbayItems())
  const filled = plan.filter((p) => p.fills.length > 0)
  return {
    total: plan.length,
    newProducts: plan.filter((p) => !p.product).map((p) => p.item.sku),
    fills: { facts: filled.reduce((n, p) => n + p.fills.length, 0), products: filled.length },
    overwrites: plan.flatMap((p) => p.overwrites.map(({ fact: _fact, ...shown }) => shown)),
    inBin: plan.filter((p) => p.product?.deletedAt).map((p) => p.item.sku),
  }
}

/**
 * The import: it makes the products Nexus does not have and fills facts that are empty. A fact that Nexus HAS is shared by
 * every channel, so eBay's value goes over it only when `overwrite` names it with exactly the two values the person saw
 * (`previewEbayImport`); when either side changed since, it stays and is counted in `leftAlone`.
 */
export async function importEbayCatalog(options: { overwrite?: ReadonlyArray<Pick<EbayOverwrite, 'sku' | 'field' | 'from' | 'to'>> } = {}): Promise<{
  created: number
  updated: number
  /** Facts that eBay has differently and that were not written over. */
  leftAlone: number
  total: number
  products: any[]
}> {
  const items = await readEbayItems()
  const agreed = new Set((options.overwrite ?? []).map(overwriteKey))
  const results: any[] = []
  let created = 0
  let updated = 0
  let leftAlone = 0

  for (const { item, product, facts, fills, overwrites } of await planEbayImport(items)) {
    try {
      if (product?.deletedAt) {
        results.push({ sku: item.sku, action: 'in-bin', id: product.id })
        continue
      }
      const yes = overwrites.filter((o) => agreed.has(overwriteKey(o)))
      const write = product ? [...fills, ...yes.map((o) => o.fact)] : facts
      const columns = Object.assign({}, ...write.map((f) => f.columns ?? {})) as Record<string, any>
      const attributes = Object.fromEntries(write.flatMap((f) => (f.attribute ? [[f.attribute.key, f.attribute.value]] : [])))
      const hasAttributes = Object.keys(attributes).length > 0

      if (product) {
        leftAlone += overwrites.length - yes.length
        if (write.length === 0) {
          results.push({ sku: item.sku, action: 'unchanged', id: product.id })
          continue
        }
        // Step 2.6b (R-23) — eBay's aspects are MERGED into the stored bag. Replacing it deleted
        // `variations`, the one store for a variant's size and colour, and every other attribute.
        // R-25 (A-28 #2) — the update never touches the product's own type and bullets: those two are create-time defaults.
        await prisma.$transaction(async (tx) => {
          await tx.product.update({ where: { id: product.id }, data: { ...columns, version: { increment: 1 } } })
          if (hasAttributes) await mergeCategoryAttributes(tx, product.id, attributes)
        })
        updated++
        results.push({ sku: item.sku, action: 'updated', id: product.id })
      } else {
        const made = await prisma.product.create({
          data: { sku: item.sku, basePrice: 0, productType: 'APPAREL', bulletPoints: [], ...columns, name: columns.name ?? item.sku, ...(hasAttributes ? { categoryAttributes: attributes } : {}) },
        })
        created++
        results.push({ sku: item.sku, action: 'created', id: made.id })
      }
    } catch (err: any) {
      logger.error('[ebay-import] Failed to upsert product', { sku: item.sku, error: err.message })
      results.push({ sku: item.sku, action: 'error', error: err.message })
    }
  }

  logger.info('[ebay-import] Done', { created, updated, leftAlone, total: items.length })
  return { created, updated, leftAlone, total: items.length, products: results }
}

export async function getEbayImportStats(): Promise<{
  totalProducts: number
  ebayProducts: number
}> {
  const [totalProducts, ebayProducts] = await Promise.all([
    prisma.product.count(),
    prisma.channelListing.count({ where: { channel: 'EBAY' } }),
  ])
  return { totalProducts, ebayProducts }
}
