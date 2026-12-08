/**
 * Bulk Operations API-1 — two small invented families for the studio sheet read on one family or many (`getStudioSheet`,
 * `readStudioFamilies`). Every id, SKU and timestamp is fixed so a read can be captured once and compared byte for byte.
 *
 *   A (`ssr-a`): parent + 2 sizes, OUTERWEAR, listed on Amazon·IT (3 listings, FBA units on one size) and eBay·IT (3 listings
 *     + an alias "Outlet A" with 2), a master formula, a photo, warehouse stock, and a link group on the title (eBay·IT).
 *   B (`ssr-b`): parent + 1 size, the SAME product type and axes (so both families build the same columns), listed on eBay·IT
 *     only (+ an alias "Outlet B"), with its own link group on the description (eBay·IT). Not on Amazon at all.
 *
 * Call inside a workspace scope (`withWorkspace`) on the in-process PostgreSQL of `formula-database.ts`.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const SSR = {
  account: { AMAZON: 'ssr-acc-amazon', EBAY: 'ssr-acc-ebay' },
  a: { root: 'ssr-a', m: 'ssr-a-m', l: 'ssr-a-l', alias: 'ssr-alias-a', link: 'ssr-link-a' },
  b: { root: 'ssr-b', m: 'ssr-b-m', alias: 'ssr-alias-b', link: 'ssr-link-b' },
} as const

const AT = new Date('2026-01-01T00:00:00.000Z')

/** OUTERWEAR with Amazon's own offer and fulfilment roots (the cached IT definition's) and a title — as the stock columns test. */
export function amazonOuterwearDefinition() {
  const fixture = fileURLToPath(new URL('../services/pim/channel-specs/__tests__/fixtures/amazon-it-outerwear.trimmed.json', import.meta.url))
  const cached = JSON.parse(readFileSync(fixture, 'utf8'))
  const text = { type: 'array', minUniqueItems: 1, maxUniqueItems: 1, items: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } }
  return { type: 'object', properties: { item_name: text, purchasable_offer: cached.properties.purchasable_offer, fulfillment_availability: cached.properties.fulfillment_availability } }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function seedStudioFamilies(prisma: any) {
  const market = (channel: string, code: string, marketplaceId?: string) => prisma.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, currency: 'EUR', region: 'EU',
    language: 'it', languages: ['it'], ...(marketplaceId ? { marketplaceId } : {}) } })
  await market('AMAZON', 'IT', 'APJ6JRA9NG5V4'); await market('EBAY', 'IT')
  for (const channel of ['AMAZON', 'EBAY'] as const) {
    await prisma.channelConnection.create({ data: { id: SSR.account[channel], channelType: channel, accountLabel: `ssr-${channel}`, externalAccountId: `ssr-seller-${channel}`,
      isActive: true, isPrimary: true, createdAt: AT } })
  }
  await prisma.categorySchema.create({ data: { channel: 'AMAZON', marketplace: 'IT', productType: 'OUTERWEAR', schemaVersion: 'fixture', schemaDefinition: amazonOuterwearDefinition(),
    fetchedAt: AT, expiresAt: new Date('2099-01-01T00:00:00.000Z') } })
  const warehouse = (await prisma.stockLocation.create({ data: { id: 'ssr-wh', code: 'SSR-WH', name: 'Roots warehouse', type: 'WAREHOUSE' } })).id
  const fba = (await prisma.stockLocation.create({ data: { id: 'ssr-fba', code: 'AMAZON-EU-FBA', name: 'Amazon EU FBA', type: 'AMAZON_FBA' } })).id

  const product = (id: string, sku: string, name: string, parentId: string | null, size: string | null) => prisma.product.create({ data: {
    id, sku, name, basePrice: 40, isParent: parentId === null, parentId, productType: 'OUTERWEAR', variationAxes: ['Size'], brand: 'RootsBrand',
    fulfillmentMethod: 'FBM', ...(size ? { variantAttributes: { Size: size } } : {}), createdAt: AT } })
  await product(SSR.a.root, 'SSR-A', 'Roots jacket A', null, null)
  await product(SSR.a.m, 'SSR-A-M', 'Roots jacket A M', SSR.a.root, 'M')
  await product(SSR.a.l, 'SSR-A-L', 'Roots jacket A L', SSR.a.root, 'L')
  await product(SSR.b.root, 'SSR-B', 'Roots jacket B', null, null)
  await product(SSR.b.m, 'SSR-B-M', 'Roots jacket B M', SSR.b.root, 'M')

  await prisma.productImage.create({ data: { id: 'ssr-img-a', productId: SSR.a.root, url: 'https://example.test/ssr-a.jpg', type: 'MAIN', isPrimary: true, alt: 'Jacket A', createdAt: AT } })
  await prisma.cellFormula.create({ data: { id: 'ssr-fx-a', productId: SSR.a.m, scope: 'master', fieldKey: 'name', expr: '{name}', createdAt: AT } })
  for (const [id, quantity] of [[SSR.a.m, 7], [SSR.a.l, 4], [SSR.b.m, 9]] as const) {
    await prisma.stockLevel.create({ data: { productId: id, locationId: warehouse, quantity, available: quantity, lastUpdatedAt: AT, createdAt: AT } })
  }
  await prisma.stockLevel.create({ data: { productId: SSR.a.m, locationId: fba, quantity: 3, available: 3, lastUpdatedAt: AT, createdAt: AT } })

  await prisma.fieldLinkGroup.create({ data: { id: SSR.a.link, productId: SSR.a.root, fieldKey: 'name', members: [{ channel: 'EBAY', marketplace: 'IT' }], createdAt: AT } })
  await prisma.fieldLinkGroup.create({ data: { id: SSR.b.link, productId: SSR.b.root, fieldKey: 'description', members: [{ channel: 'EBAY', marketplace: 'IT' }], createdAt: AT } })
  for (const [id, root, label] of [[SSR.a.alias, SSR.a.root, 'Outlet A'], [SSR.b.alias, SSR.b.root, 'Outlet B']] as const) {
    await prisma.productListingAlias.create({ data: { id, productId: root, channel: 'EBAY', marketplace: 'IT', channelConnectionId: SSR.account.EBAY, label, position: 1, createdAt: AT } })
  }

  const listing = (productId: string, channel: 'AMAZON' | 'EBAY', aliasId: string | null = null) => prisma.channelListing.create({ data: {
    id: `ssr-l-${channel.toLowerCase()}-${productId}${aliasId ? `-${aliasId}` : ''}`, productId, channel, marketplace: 'IT', channelMarket: `${channel}_IT`, region: 'EU',
    channelConnectionId: SSR.account[channel], aliasId, aliasKey: aliasId ?? '', listingStatus: 'ACTIVE', isPublished: true,
    externalListingId: `${channel === 'AMAZON' ? 'B0' : '11'}${productId.toUpperCase().replace(/-/g, '')}${aliasId ? 'X' : ''}`, price: 49.9, quantity: 5,
    followMasterQuantity: true, stockBuffer: 2, fulfillmentMethod: channel === 'AMAZON' ? 'FBM' : null, createdAt: AT } })
  for (const id of [SSR.a.root, SSR.a.m, SSR.a.l]) { await listing(id, 'AMAZON'); await listing(id, 'EBAY') }
  await listing(SSR.a.root, 'EBAY', SSR.a.alias); await listing(SSR.a.m, 'EBAY', SSR.a.alias)
  for (const id of [SSR.b.root, SSR.b.m]) await listing(id, 'EBAY')
  await listing(SSR.b.root, 'EBAY', SSR.b.alias)
}
