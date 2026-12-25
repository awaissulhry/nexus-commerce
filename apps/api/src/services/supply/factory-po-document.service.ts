/**
 * The purchase order as the factory gets it: one PDF, from the order's rows. Used by `GET /fulfillment/purchase-orders/
 * :id/factory.pdf` and by the supplier's e-mail (`po-supplier-email.service.ts`), so both carry the same document.
 *
 *   buildFactoryPoPdf(id, { locale })   → { buffer, filename }, or null when the order does not exist. The language is the
 *                                         given one, else Italian for an Italian supplier, else English.
 *                                         `withMoney: false`: for people who may not see what we pay: no total, no terms.
 *
 * Under the sizes stands what belongs to one line: their own number, our note, "Free of charge". No price per piece (as ever).
 *
 * It reads the rows (and makes the empty brand row when there is none); `renderFactoryPoPdf` (factory-po-pdf.service.ts) draws. Moved from routes/fulfillment.routes.ts.
 */
import { variationBag } from '../pim/shared-variation-values.js'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { placeOf, taxOf } from '../buying/order-place.js'
import { shownTotal } from '../buying/line-price.js'
import { languageOf, noteForSupplier, pdfLanguage } from '../buying/order-words.js'
import {
  renderFactoryPoPdf,
  type FactoryPoInput,
  type FactoryPoProductGroup,
  type FactoryPoVariantLine,
} from '../factory-po-pdf.service.js'

/** Size and colour as the PDF asks for them, whatever case they are stored in. Null: none is stored. */
function axesOf(stored: unknown): Record<string, string> | null {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null
  const axes = Object.entries(stored).filter(([, v]) => (typeof v === 'string' && v.trim()) || typeof v === 'number').map(([k, v]) => [/^colou?r$/i.test(k) ? 'Color' : /^size$/i.test(k) ? 'Size' : k, String(v)])
  return axes.length ? Object.fromEntries(axes) : null
}

export interface FactoryPoDocument { buffer: Buffer; filename: string }

export async function buildFactoryPoPdf(
  poId: string,
  options: { locale?: 'en' | 'it' | 'zh' | null; withMoney?: boolean } = {},
): Promise<FactoryPoDocument | null> {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: poId },
    include: {
      supplier: true,
      warehouse: true,
      items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] },
    },
  })
  if (!po) return null

  // Constraint #3 — Robust dual-architecture resolution. The codebase
  // carries two parent/child shapes:
  //   * ProductVariation: master Product → many ProductVariation rows
  //     (typical Amazon parent ASIN with size/color variants)
  //   * Hub-and-spoke (Phase 31): master Product → child Product rows
  //     via parentId (legacy pattern still in use for some catalogs)
  // SKUs may exist in either space; in pathological cases, the same
  // SKU could exist in BOTH (data drift). We resolve in this order:
  //   1. ProductVariation (canonical for new data)
  //   2. Child Product → parent Product (hub-and-spoke fallback)
  //   3. Standalone Product (no parent)
  //   4. Orphan (productId null or both lookups miss)
  // When step 1 + step 2/3 both match, we log a warning so data drift
  // is observable rather than silent.
  //
  // Two batched queries up front: variants by SKU (step 1) and products
  // by id+parentId chain (steps 2-3). Parents that aren't directly on
  // po.items get pulled in a second query.
  const itemProductIds = po.items
    .map((it) => it.productId)
    .filter((id): id is string => !!id)
  const itemSkus = po.items.map((it) => it.sku)

  const productSelect = {
    id: true,
    sku: true,
    name: true,
    productType: true,
    brand: true,
    parentId: true,
    isParent: true,
    variantAttributes: true,
    categoryAttributes: true,
    images: {
      where: { type: 'MAIN' as const },
      select: { url: true },
      take: 1,
    },
  } as const

  const [variants, directProducts] = await Promise.all([
    prisma.productVariation.findMany({
      where: { sku: { in: itemSkus } },
      select: {
        sku: true,
        productId: true,
        variationAttributes: true,
        product: { select: productSelect },
      },
    }),
    prisma.product.findMany({
      where: { id: { in: itemProductIds } },
      select: productSelect,
    }),
  ])

  const variantBySku = new Map(variants.map((v) => [v.sku, v]))
  const productById = new Map(directProducts.map((p) => [p.id, p]))

  // Pull parent products for any hub-and-spoke children whose parents
  // aren't already loaded. Without this, a SKU's parent would fall
  // through to the child as the group identity (image / name / brand
  // come from the child instead of the parent product family).
  const missingParentIds = directProducts
    .map((p) => p.parentId)
    .filter(
      (pid): pid is string => !!pid && !productById.has(pid),
    )
  if (missingParentIds.length > 0) {
    const parents = await prisma.product.findMany({
      where: { id: { in: [...new Set(missingParentIds)] } },
      select: productSelect,
    })
    for (const p of parents) productById.set(p.id, p)
  }

  // Detect SKUs that exist in BOTH spaces — data drift. Log + flag
  // for observability without blocking the render.
  const dualSpaceSkus: string[] = []
  for (const item of po.items) {
    if (variantBySku.has(item.sku) && productById.has(item.productId ?? '')) {
      dualSpaceSkus.push(item.sku)
    }
  }
  if (dualSpaceSkus.length > 0) {
    logger.warn('factory-pdf: SKUs found in both ProductVariation and Product spaces; preferring variant lookup', {
      skus: dualSpaceSkus, poId, poNumber: po.poNumber,
    })
  }

  // Centralized resolver — always returns a group identity. This is
  // the single source of truth for "which group does this PO line
  // belong to"; the upsertGroup loop just picks up whatever this
  // returns.
  type ResolvedGroupIdentity = {
    groupKey: string
    productId: string
    productName: string
    productType: string | null
    brand: string | null
    imageUrl: string | null
  }
  const resolveGroupIdentity = (
    item: (typeof po.items)[number],
  ): ResolvedGroupIdentity => {
    // 1. ProductVariation (canonical)
    const variant = variantBySku.get(item.sku)
    if (variant) {
      const parent = variant.product
      return {
        groupKey: parent.id,
        productId: parent.id,
        productName: parent.name,
        productType: parent.productType ?? null,
        brand: parent.brand ?? null,
        imageUrl: parent.images[0]?.url ?? null,
      }
    }
    // 2 + 3. Direct product lookup (hub-and-spoke + standalone)
    const product = item.productId ? productById.get(item.productId) : null
    if (product) {
      const parent = product.parentId
        ? productById.get(product.parentId) ?? product
        : product
      return {
        groupKey: parent.id,
        productId: parent.id,
        productName: parent.name,
        productType: parent.productType ?? null,
        brand: parent.brand ?? null,
        imageUrl: parent.images[0]?.url ?? null,
      }
    }
    // 4. Orphan
    return {
      groupKey: `__orphan_${item.sku}`,
      productId: `__orphan_${item.sku}`,
      productName: `Unknown product (SKU: ${item.sku})`,
      productType: null,
      brand: null,
      imageUrl: null,
    }
  }

  const groupMap = new Map<string, FactoryPoProductGroup>()
  for (const item of po.items) {
    const identity = resolveGroupIdentity(item)
    const variant = variantBySku.get(item.sku)
    const line: FactoryPoVariantLine = {
      sku: item.sku,
      quantity: item.quantityOrdered,
      // The size and the colour stand on the variation (old) or on the product itself (new): until 2026-12-25 only the old
      // place was read, and a factory got "Qty 5" without a size.
      variationAttributes: axesOf(variant?.variationAttributes) ?? axesOf(variationBag(productById.get(item.productId ?? '') ?? { categoryAttributes: null, variantAttributes: null })),
      theirNumber: item.supplierSku,
      notes: item.note,
      freeOfCharge: item.freeOfCharge,
      // PD.1 — per-line factory size override.
      factorySize: (item as any).factorySize ?? null,
    }
    const existing = groupMap.get(identity.groupKey)
    if (existing) {
      existing.lines.push(line)
      // PD.1 — first non-null factory name in the group wins the heading.
      if (!existing.factoryName && (item as any).factoryName) {
        existing.factoryName = (item as any).factoryName
      }
    } else {
      groupMap.set(identity.groupKey, {
        productId: identity.productId,
        productName: identity.productName,
        productType: identity.productType,
        brand: identity.brand,
        imageUrl: identity.imageUrl,
        // PD.1 — factory-facing name (per-line override stored on the PO).
        factoryName: (item as any).factoryName ?? null,
        lines: [line],
      })
    }
  }

  const groups = Array.from(groupMap.values())
  const totalUnits = po.items.reduce(
    (acc, it) => acc + it.quantityOrdered,
    0,
  )

  // BrandSettings — single-row pattern; create empty default if none.
  let brand = await prisma.brandSettings.findFirst()
  if (!brand) brand = await prisma.brandSettings.create({ data: {} })

  // PO.12 — the supplier's country decides the tax on the order (buying/order-place.ts).
  const supplierCountry = po.supplier?.country?.trim().toUpperCase() || null
  const resolvedLocale: 'en' | 'it' | 'zh' =
    options.locale ??
    // Never 'zh' by itself: the PDF's font has no Chinese, so its labels came out unreadable (`?locale=zh` still gives it).
    pdfLanguage(languageOf(po, po.supplier))

  // Shown only when brand.piva is set; the PDF service leaves the block out otherwise.
  const total = options.withMoney === false ? null : shownTotal(po.totalCents, po.items)
  const tax = total == null ? null : taxOf(total, supplierCountry)

  const input: FactoryPoInput = {
    poNumber: po.poNumber,
    status: po.status,
    expectedDeliveryDate: po.expectedDeliveryDate,
    notes: noteForSupplier(po.notes),
    createdAt: po.createdAt,
    locale: resolvedLocale,
    brand: {
      companyName: brand.companyName,
      addressLines: brand.addressLines,
      taxId: brand.taxId,
      contactEmail: brand.contactEmail,
      contactPhone: brand.contactPhone,
      websiteUrl: brand.websiteUrl,
      logoUrl: brand.logoUrl,
      signatureBlockText: brand.signatureBlockText,
      defaultPoNotes: brand.defaultPoNotes,
      // PO.12 — thread Italian fiscal fields onto the brand block.
      piva: brand.piva,
      codiceFiscale: brand.codiceFiscale,
      sdiCode: brand.sdiCode,
      vatScheme: brand.vatScheme,
    },
    supplier: po.supplier
      ? {
          id: po.supplier.id,
          name: po.supplier.name,
          contactName: po.supplier.contactName,
          email: po.supplier.email,
          phone: po.supplier.phone,
        }
      : null,
    groups,
    totalUnits,
    // PO.12 — fiscal computation passed pre-resolved so the PDF
    // service stays pure.
    currencyCode: po.currencyCode,
    ...(tax ? { totalNetCents: tax.totalNetCents, ivaRateBp: tax.ivaRateBp, ivaCents: tax.ivaCents, totalGrossCents: tax.totalGrossCents, reverseCharge: !!brand.piva && tax.reverseCharge, importOrder: tax.rule === 'IMPORT' } : {}),
    deliverTo: placeOf(po.shipToAddress, po.warehouse)?.lines ?? [],
    paymentTerms: options.withMoney === false ? null : po.paymentTerms ?? po.supplier?.paymentTerms ?? null,
    supplierCountry,
  }

  return { buffer: await renderFactoryPoPdf(input), filename: `factory-po-${po.poNumber}.pdf` }
}
