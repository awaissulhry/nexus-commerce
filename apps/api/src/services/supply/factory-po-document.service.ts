/**
 * The purchase order as the factory gets it: one PDF, from the order's rows. Used by `GET /fulfillment/purchase-orders/
 * :id/factory.pdf` and by the supplier's e-mail (`po-supplier-email.service.ts`), so both carry the same document.
 *
 *   buildFactoryPoPdf(id, { locale })   → { buffer, filename }, or null when the order does not exist. The language is the
 *                                         given one, else Italian for an Italian supplier, else English.
 *
 * It reads the rows (and makes the empty brand row when there is none); `renderFactoryPoPdf` (factory-po-pdf.service.ts) draws. Moved from routes/fulfillment.routes.ts.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import {
  renderFactoryPoPdf,
  type FactoryPoInput,
  type FactoryPoProductGroup,
  type FactoryPoVariantLine,
} from '../factory-po-pdf.service.js'

export interface FactoryPoDocument { buffer: Buffer; filename: string }

export async function buildFactoryPoPdf(
  poId: string,
  options: { locale?: 'en' | 'it' | 'zh' | null } = {},
): Promise<FactoryPoDocument | null> {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: poId },
    include: {
      supplier: true,
      items: true,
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
      variationAttributes: variant
        ? (variant.variationAttributes as Record<string, string> | null)
        : null,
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

  // PO.12 — supplier country drives both locale auto-pick + the
  // reverse-charge marker on the fiscal block. EU member states get
  // reverse-charge under DPR 633/72 Art. 17(6); extra-EU suppliers
  // (typical CN factory case) bypass IVA at the customs layer.
  const supplierCountry = (po.supplier?.country ?? null)?.toUpperCase() ?? null
  const EU_NON_IT = new Set([
    'AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE',
    'LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE',
  ])

  const resolvedLocale: 'en' | 'it' | 'zh' =
    options.locale ??
    // Never 'zh' by itself: the PDF's font has no Chinese, so its labels came out unreadable (`?locale=zh` still gives it).
    (supplierCountry === 'IT' ? 'it' : 'en')

  // PO.12 — fiscal-block inputs. Only meaningful when brand.piva is
  // populated; the PDF service silently no-ops the block otherwise.
  // Default IVA rate comes from NEXUS_DEFAULT_IVA_RATE_BP (2200 =
  // 22%, Italy's standard rate for motorcycle gear).
  const ivaRateBp = Math.max(
    0,
    Number(process.env.NEXUS_DEFAULT_IVA_RATE_BP) || 2200,
  )
  const reverseCharge =
    !!brand.piva && supplierCountry !== null && EU_NON_IT.has(supplierCountry)
  const totalNetCents = po.totalCents
  const ivaCents = reverseCharge
    ? 0
    : Math.round((totalNetCents * ivaRateBp) / 10000)
  const totalGrossCents = totalNetCents + ivaCents

  const input: FactoryPoInput = {
    poNumber: po.poNumber,
    status: po.status,
    expectedDeliveryDate: po.expectedDeliveryDate,
    notes: po.notes,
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
    totalNetCents,
    ivaRateBp,
    ivaCents,
    totalGrossCents,
    reverseCharge,
    supplierCountry,
  }

  return { buffer: await renderFactoryPoPdf(input), filename: `factory-po-${po.poNumber}.pdf` }
}
