import { writeVariationValues } from './category-attributes-write.js'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { productReadCacheService } from '../product-read-cache.service.js'
import { attachProduct, ProductRelationshipError, relationshipProduct, relationshipTransaction } from './product-relationship.service.js'

export interface DetectedGroup {
  id: string
  baseName: string
  suggestedMasterSku: string
  confidence: number
  detectionMethod: 'TITLE' | 'SKU_PATTERN' | 'AMAZON_RELATIONSHIP'
  variationAxes: string[]
  members: Array<{
    productId: string
    sku: string
    name: string
    asin: string | null
    detectedAttributes: Record<string, string>
  }>
}

const ATTRIBUTE_DICTIONARY = {
  colors: [
    'black', 'nero', 'bianco', 'white', 'red', 'rosso', 'blue', 'blu',
    'green', 'verde', 'yellow', 'giallo', 'orange', 'arancione',
    'purple', 'viola', 'pink', 'rosa', 'gray', 'grey', 'grigio',
    'brown', 'marrone', 'crema', 'vino', 'beige', 'gold', 'oro',
    'silver', 'argento', 'multicolor', 'multicolore',
  ],
  sizes: ['xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl', '2xl', '3xl', '4xl', '5xl'],
  numericSizes: /^\d+(\.\d+)?$/,
  euSizes: /^(eu)?\s*\d{2,3}$/i,
  bodyTypes: ['uomo', 'donna', 'unisex', 'men', 'women', 'kids', 'bambino', 'bambina', 'adulto'],
  materials: [
    'leather', 'pelle', 'cotton', 'cotone', 'polyester', 'poliestere',
    'mesh', 'rete', 'nylon', 'spandex', 'wool', 'lana', 'silk', 'seta',
  ],
  sports: [
    'motorcycle', 'moto', 'cycling', 'ciclismo', 'running', 'corsa',
    'football', 'calcio', 'basketball', 'tennis',
  ],
  styles: ['sport', 'casual', 'classic', 'modern', 'vintage', 'sportivo'],
}

function classifyAttributeValue(value: string): string {
  const lower = value.toLowerCase().trim()

  if (ATTRIBUTE_DICTIONARY.sizes.includes(lower)) return 'Size'
  if (ATTRIBUTE_DICTIONARY.numericSizes.test(lower)) return 'Size'
  if (ATTRIBUTE_DICTIONARY.euSizes.test(lower)) return 'Size'

  for (const color of ATTRIBUTE_DICTIONARY.colors) {
    if (lower === color || lower.includes(color)) return 'Color'
  }
  if (ATTRIBUTE_DICTIONARY.bodyTypes.includes(lower)) return 'Body Type'
  for (const mat of ATTRIBUTE_DICTIONARY.materials) {
    if (lower.includes(mat)) return 'Material'
  }
  for (const sport of ATTRIBUTE_DICTIONARY.sports) {
    if (lower.includes(sport)) return 'Sport'
  }
  for (const style of ATTRIBUTE_DICTIONARY.styles) {
    if (lower.includes(style)) return 'Style'
  }
  if (/\d/.test(lower)) return 'Size'
  return 'Attribute'
}

function parseTitle(title: string): { baseName: string; attributes: string[] } {
  // Pattern 1: "Name (attr1, attr2, attr3)"
  const parenMatch = title.match(/^(.+?)\s*\(([^)]+)\)\s*$/)
  if (parenMatch) {
    return {
      baseName: parenMatch[1].trim(),
      attributes: parenMatch[2].split(',').map((s) => s.trim()).filter(Boolean),
    }
  }
  // Pattern 2: "Name – attr1, attr2, attr3" (em-dash / en-dash)
  const dashMatch = title.match(/^(.+?)\s*[–—]\s*(.+)$/)
  if (dashMatch) {
    const lastSegment = dashMatch[2].trim()
    if (lastSegment.includes(',')) {
      return {
        baseName: dashMatch[1].trim(),
        attributes: lastSegment.split(',').map((s) => s.trim()).filter(Boolean),
      }
    }
  }
  return { baseName: title, attributes: [] }
}

function generateMasterSku(baseName: string): string {
  return baseName
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join('-')
    .slice(0, 50)
}

export async function detectVariationGroups() {
  // Only loose products can go under a new parent: a size has a family, a parent IS one (it never goes under another
  // parent), and a product in the bin is not there.
  const products = await prisma.product.findMany({
    where: { parentId: null, isParent: false, children: { none: {} }, deletedAt: null },
  })

  const baseNameGroups = new Map<string, any[]>()
  const noVariationProducts: any[] = []

  for (const product of products) {
    const parsed = parseTitle(product.name)
    if (parsed.attributes.length === 0) {
      noVariationProducts.push(product)
      continue
    }
    const key = parsed.baseName.toLowerCase()
    if (!baseNameGroups.has(key)) baseNameGroups.set(key, [])
    baseNameGroups.get(key)!.push({ ...product, _parsedAttributes: parsed.attributes, _baseName: parsed.baseName })
  }

  const detectedGroups: DetectedGroup[] = []
  const trulyStandalone: any[] = [...noVariationProducts]

  for (const [, members] of baseNameGroups.entries()) {
    if (members.length < 2) {
      trulyStandalone.push(members[0])
      continue
    }

    const maxAttributeCount = Math.max(...members.map((m: any) => m._parsedAttributes.length))
    const axes: string[] = []

    for (let i = 0; i < maxAttributeCount; i++) {
      const valuesAtPosition = new Set<string>()
      members.forEach((m: any) => {
        const val = m._parsedAttributes[i]
        if (val) valuesAtPosition.add(val)
      })
      const classifications: Record<string, number> = {}
      for (const val of valuesAtPosition) {
        const type = classifyAttributeValue(val)
        classifications[type] = (classifications[type] || 0) + 1
      }
      const topType =
        Object.entries(classifications).sort((a, b) => b[1] - a[1])[0]?.[0] ?? `Attribute ${i + 1}`
      axes.push(topType)
    }

    const groupMembers = members.map((m: any) => {
      const attrs: Record<string, string> = {}
      m._parsedAttributes.forEach((value: string, i: number) => {
        attrs[axes[i]] = value
      })
      return {
        productId: m.id,
        sku: m.sku,
        name: m.name,
        asin: m.amazonAsin,
        detectedAttributes: attrs,
      }
    })

    const consistencyScore = members.every(
      (m: any) => m._parsedAttributes.length === maxAttributeCount
    )
      ? 1
      : 0.7
    const wellClassifiedScore =
      axes.filter((a) => !a.startsWith('Attribute')).length / Math.max(axes.length, 1)
    const sizeScore = Math.min(members.length / 5, 1)
    const confidence = Math.round(
      consistencyScore * 40 + wellClassifiedScore * 40 + sizeScore * 20
    )

    detectedGroups.push({
      id: `group_${detectedGroups.length}`,
      baseName: members[0]._baseName,
      suggestedMasterSku: generateMasterSku(members[0]._baseName),
      confidence,
      detectionMethod: 'TITLE',
      variationAxes: axes,
      members: groupMembers,
    })
  }

  detectedGroups.sort((a, b) => b.confidence - a.confidence)

  return {
    groups: detectedGroups,
    standalone: trulyStandalone,
    stats: {
      totalProducts: products.length,
      productsInGroups: detectedGroups.reduce((sum, g) => sum + g.members.length, 0),
      productsStandalone: trulyStandalone.length,
      groupCount: detectedGroups.length,
    },
  }
}

export interface ApprovedGroup {
  masterSku: string
  masterName: string
  variationAxes: string[]
  children: Array<{ productId: string; attributes: Record<string, string> }>
}

/**
 * Applies approved groups, one group at a time, all of it or nothing: under the family rules and the snapshot the studio uses
 * (`product-relationship.service.ts`). One child that may not move (a parent, a second listing, a size of another family)
 * refuses its group by name. A SKU that exists is used as the parent only when it is a loose product, or a family with the
 * same variation axes: another family is never rewritten.
 */
export async function applyGroupings(approvedGroups: ApprovedGroup[]) {
  const errors: string[] = []
  let mastersCreated = 0
  let childrenLinked = 0

  for (const group of approvedGroups) {
    try {
      const theme = group.variationAxes.join(' / ')
      const created = await relationshipTransaction(async (tx) => {
        const firstChild = await tx.product.findUnique({ where: { id: group.children[0]?.productId ?? '' } })
        if (!firstChild) throw new ProductRelationshipError('the first product was not found')

        const existing = await tx.product.findUnique({ where: { workspace_sku: workspaceKey({ sku: group.masterSku }) }, select: { id: true, variationAxes: true } })
        let masterId = existing?.id
        if (!existing) {
          masterId = (await tx.product.create({
            data: {
              sku: group.masterSku,
              name: group.masterName,
              masterSku: group.masterSku,
              isParent: true,
              isMaster: true,
              variationAxes: group.variationAxes,
              variationTheme: theme,
              basePrice: firstChild.basePrice,
              totalStock: 0,
              status: 'ACTIVE',
              syncChannels: [],
              importSource: 'MANUAL',
              reviewStatus: 'APPROVED',
              brand: firstChild.brand,
              manufacturer: firstChild.manufacturer,
              minMargin: 0,
            },
          })).id
        } else {
          const master = await relationshipProduct(tx, existing.id)
          if (master.parentId) throw new ProductRelationshipError(`${master.sku} is a size of another product, not a parent.`)
          const axes = existing.variationAxes ?? []
          if (axes.length > 0 && axes.join(' / ') !== theme) throw new ProductRelationshipError(`${master.sku} is a family with other variations (${axes.join(' / ')}). Choose another SKU for the new parent.`)
          await tx.product.update({
            where: { id: existing.id },
            data: { isParent: true, isMaster: true, variationAxes: group.variationAxes, variationTheme: theme, reviewStatus: 'APPROVED', version: { increment: 1 } },
          })
        }

        for (const child of group.children) {
          const before = await tx.product.findUnique({ where: { id: child.productId }, select: { variantAttributes: true } })
          // Suggested groups are made of loose products: a size that joined another family meanwhile is refused, not taken.
          await attachProduct(tx, masterId!, child.productId, {})
          await tx.product.update({ where: { id: child.productId }, data: { variationTheme: theme, isMaster: false } })
          // R-23 (Step 2.6c-2) — the child's axis map replaces the store's; the legacy bag is emptied, never written.
          await writeVariationValues(tx, child.productId, { set: child.attributes, unset: [],
            legacyDrop: Object.keys((before?.variantAttributes ?? {}) as Record<string, unknown>) }, { replaceStore: true })
        }

        const totalStock = await tx.product.aggregate({ where: { parentId: masterId! }, _sum: { totalStock: true } })
        await tx.product.update({ where: { id: masterId! }, data: { totalStock: totalStock._sum.totalStock ?? 0 } })
        await productReadCacheService.refreshInTransaction(tx, [masterId!, ...group.children.map((c) => c.productId)])
        return !existing
      })
      if (created) mastersCreated++
      childrenLinked += group.children.length
    } catch (error: any) {
      errors.push(`${group.masterSku}: ${error?.message ?? String(error)}`)
    }
  }

  return { mastersCreated, childrenLinked, errors }
}
