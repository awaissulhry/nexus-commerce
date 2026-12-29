/**
 * A small invented shop for "Copy to other markets" and the listing presets: the two families of `studio-sheet-families.ts` (A listed
 * at Amazon and eBay in Italy, B only at eBay), Germany beside Italy, and the fields of a real category at each place.
 */
import { readFileSync } from 'node:fs'
import { seedStudioFamilies } from './studio-sheet-families.js'

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../services/pim/channel-specs/__tests__/fixtures/${name}`, import.meta.url), 'utf8'))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function seedCopyShop(prisma: any): Promise<void> {
  await seedStudioFamilies(prisma)
  await prisma.marketplace.updateMany({ data: { isParticipating: true } })
  for (const channel of ['AMAZON', 'EBAY']) await prisma.marketplace.create({ data: { currency: 'EUR', channel, code: 'DE', name: `${channel} DE`, region: 'EU', language: 'de', languages: ['de'], isParticipating: true, ...(channel === 'AMAZON' ? { marketplaceId: 'A1PA6795UKMFR9' } : {}) } })
  const amazon = fixture('amazon-it-outerwear.trimmed.json'), ebay = fixture('ebay-it-177104.json'), more = { schemaVersion: 'f', fetchedAt: new Date(), expiresAt: new Date('2099-01-01') }
  // The fixture is cut short: the colour, the size and the kinds of variants of this shop are put back.
  const word = { type: 'array', minUniqueItems: 1, maxUniqueItems: 1, items: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } }
  Object.assign(amazon.properties, { size: word, color: word })
  amazon.properties.variation_theme.items.properties.name = { ...amazon.properties.variation_theme.items.properties.name, enum: ['SIZE', 'COLOR', 'SIZE/COLOR'], enumNames: ['Size', 'Color', 'Size/Color'] }
  await prisma.categorySchema.updateMany({ where: { channel: 'AMAZON' }, data: { schemaDefinition: amazon } })
  await prisma.categorySchema.create({ data: { ...more, channel: 'AMAZON', marketplace: 'DE', productType: 'OUTERWEAR', schemaDefinition: amazon } })
  for (const marketplace of ['IT', 'DE']) await prisma.categorySchema.create({ data: { ...more, channel: 'EBAY', marketplace, productType: '177104', schemaDefinition: ebay.schemaDefinition ?? ebay } })
  await prisma.channelListing.updateMany({ where: { channel: 'EBAY' }, data: { platformAttributes: { categoryId: '177104' } } })
}
