import sharp from 'sharp'

/** A made-up family for the Images server tests: two colours, two sizes each, on Amazon IT + DE, eBay IT (and an alias), Shopify. */
export interface MediaFamilyIds { root: string; bm: string; bl: string; ym: string; amazon: string; ebay: string; shopify: string; alias: string; etsy: string }

export async function makeMediaFamily(prisma: any, sku = 'TEST-STORM'): Promise<{ ids: MediaFamilyIds; photo(name: string, data?: Record<string, unknown>): Promise<string> }> {
  const ids = {} as MediaFamilyIds
  for (const [channel, code, language] of [['EBAY', 'IT', 'it'], ['AMAZON', 'IT', 'it'], ['AMAZON', 'DE', 'de'], ['SHOPIFY', 'GLOBAL', 'it'], ['ETSY', 'GLOBAL', 'it']])
    if (!(await prisma.marketplace.findFirst({ where: { channel, code } }))) await prisma.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language, languages: [language], marketplaceId: channel === 'AMAZON' ? `MP-${code}` : null } })
  if (!(await prisma.customAttribute.findFirst({ where: { code: 'color' } }))) {
    const group = await prisma.attributeGroup.create({ data: { code: 'variation', label: 'Variation' } })
    const colour = await prisma.customAttribute.create({ data: { code: 'color', label: 'Colore', groupId: group.id, type: 'select', semanticKey: 'color' } })
    await prisma.attributeOption.create({ data: { attributeId: colour.id, code: 'black', label: 'Nero', synonyms: ['Black'], sortOrder: 1 } })
    await prisma.attributeOption.create({ data: { attributeId: colour.id, code: 'yellow', label: 'Giallo', sortOrder: 2 } })
  }
  const root = await prisma.product.create({ data: { sku, name: 'Storm jacket', basePrice: 10, isParent: true, variationAxes: ['Colore'], variationAxisCodes: ['color'] } })
  ids.root = root.id
  for (const [key, tail, value] of [['bm', 'BK-M', 'Nero'], ['bl', 'BK-L', 'Nero'], ['ym', 'YL-M', 'Giallo']] as const)
    ids[key] = (await prisma.product.create({ data: { sku: `${sku}-${tail}`, name: `${sku}-${tail}`, basePrice: 10, parentId: root.id, categoryAttributes: { variations: { Colore: value } } } })).id
  const account = async (channelType: string, extra = {}) => (await prisma.channelConnection.create({ data: { channelType, accountLabel: `Test ${channelType}`, isActive: true, externalAccountId: `${channelType}-1`, managedBy: 'oauth', region: 'EU', ...extra } })).id
  ids.amazon = await account('AMAZON'); ids.ebay = await account('EBAY'); ids.shopify = await account('SHOPIFY', { region: 'test-shop' }); ids.etsy = await account('ETSY')
  ids.alias = (await prisma.productListingAlias.create({ data: { productId: root.id, channel: 'EBAY', marketplace: 'IT', channelConnectionId: ids.ebay, label: 'Outlet', position: 1 } })).id
  const listing = (productId: string, channel: string, marketplace: string, accountId: string, data: Record<string, unknown> = {}) => prisma.channelListing.create({ data: {
    productId, channel, marketplace, channelMarket: `${channel}_${marketplace}`, region: marketplace, channelConnectionId: accountId, listingStatus: 'ACTIVE', isPublished: true, ...data } })
  let n = 0
  for (const id of [ids.root, ids.bm, ids.bl, ids.ym]) {
    n++
    for (const market of ['IT', 'DE']) await listing(id, 'AMAZON', market, ids.amazon, { externalListingId: `B0FXTEST0${n}` })
    await listing(id, 'EBAY', 'IT', ids.ebay, { externalListingId: '110000000001' })
    await listing(id, 'EBAY', 'IT', ids.ebay, { externalListingId: '110000000002', aliasId: ids.alias, aliasKey: ids.alias })
    await listing(id, 'SHOPIFY', 'GLOBAL', ids.shopify, { externalListingId: '9001', platformAttributes: id === ids.root ? {} : { variantId: String(9100 + n) } })
  }
  let order = 0
  return { ids, photo: async (name, data = {}) => (await prisma.productImage.create({ data: { productId: root.id, url: `https://cdn.example/${name}.jpg`, alt: name, type: 'ALT', width: 1600, height: 1600, mimeType: 'image/jpeg', fileSize: 300_000, sortOrder: order++, ...data } })).id }
}

/** A real picture: noise of one seed, so two seeds never look alike. */
export async function testJpeg(seed: number, width = 1200, height = 1200, options: { quality?: number; format?: 'jpeg' | 'png' } = {}): Promise<Buffer> {
  const cells = 24, small = Buffer.alloc(cells * cells * 3)
  let x = (seed * 2654435761 + 1) >>> 0
  for (let i = 0; i < small.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; small[i] = x >>> 24 }
  const image = sharp(small, { raw: { width: cells, height: cells, channels: 3 } }).resize(width, height, { kernel: 'nearest', fit: 'fill' })
  return options.format === 'png' ? image.png().toBuffer() : image.jpeg({ quality: options.quality ?? 85 }).toBuffer()
}
