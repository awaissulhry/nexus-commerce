/** Settings › Company › "See a test order": the purchase order as a supplier gets it, with invented goods. Nothing is saved and nothing is sent. */
import { renderFactoryPoPdf } from '../factory-po-pdf.service.js'
import { readPrimaryMarketplace, readBrandSettings } from './brand-settings.service.js'

/** A made-up order: its money is always euro, whatever the market. */
const MONEY = 'EUR'
const SIZES = [['S', 4], ['M', 8], ['L', 8], ['XL', 4]] as const
export async function testOrderPdf(): Promise<Buffer> {
  const [brand, market] = await Promise.all([readBrandSettings(), readPrimaryMarketplace()])
  const locale = market === 'IT' || market === null ? 'it' : 'en'
  const units = SIZES.reduce((n, [, q]) => n + q, 0), net = units * 4_000
  return renderFactoryPoPdf({
    poNumber: 'TEST', status: 'DRAFT', expectedDeliveryDate: new Date(Date.now() + 30 * 86_400_000), notes: brand?.defaultPoNotes ?? null, createdAt: new Date(),
    brand: {
      companyName: brand?.companyName ?? null, addressLines: brand?.addressLines ?? [], taxId: brand?.taxId ?? null, contactEmail: brand?.contactEmail ?? null, contactPhone: brand?.contactPhone ?? null, websiteUrl: brand?.websiteUrl ?? null,
      logoUrl: brand?.logoUrl ?? null, signatureBlockText: brand?.signatureBlockText ?? null, defaultPoNotes: null, piva: brand?.piva ?? null, codiceFiscale: brand?.codiceFiscale ?? null, sdiCode: brand?.sdiCode ?? null, vatScheme: brand?.vatScheme ?? null,
    },
    supplier: { id: 'test', name: 'Test supplier', contactName: null, email: null, phone: null, addressLines: [] },
    groups: [{ productId: 'test', productName: 'Test jacket', lines: SIZES.map(([size, quantity]) => ({ sku: `TEST-${size}`, quantity, variationAttributes: { Size: size, Color: 'Black' } })) }],
    totalUnits: units, locale, supplierCountry: 'IT',
    totalNetCents: net, currencyCode: MONEY,
  })
}
