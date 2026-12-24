/** Suppliers — what the server answers for one supplier (`/products-and-costs`, `/window`). `undefined` amounts are hidden. */
import type { Cents, Language } from '../_buying/types'

export interface SupplierSize {
  productId: string; sku: string; label: string; supplierSku: string | null; factoryName: string | null; factorySize: string | null; costCents?: Cents; moq: number; casePack: number | null
  leadTimeDaysOverride: number | null; productionTimeDaysOverride: number | null; productionUnitsPerDayOverride: number | null; shippingTimeDaysOverride: number | null; isPrimary: boolean
}
export interface SupplierProductRow {
  key: string; name: string; colour: string | null; sku: string; photoUrl: string | null; productIds: string[]; sizes: { first: string; last: string; count: number } | null
  theirNumber: string | null; costCents?: Cents; costPerSize: boolean; costIn: string | null; costSince: string | null; lastOrders?: Array<{ at: string; costCents?: Cents }>; realCostCents?: Cents; onTopCents?: Cents
  sale: { priceCents: number | null; beforeCostCents?: Cents; profitCents?: Cents } | null; each: SupplierSize[]; minimum: number | null; casePack: number | null; days: number; main: boolean
}
export interface PriceListNote { name: string; bytes: number; at: string; found: number; lines: number; different: number }
export interface SupplierProducts {
  supplier: { id: string; name: string; currency: string; language: Language; minOrderCents?: Cents; days: number; daysOnTheWay: number | null; paymentTerms?: string | null; priceList: { file?: PriceListNote; askFirst?: boolean } | null }
  perEuro: number | null; rows: SupplierProductRow[]
}
export interface SupplierContact { id: string; name: string; role: string | null; email: string | null; phone: string | null; whatsapp: string | null; wechat: string | null; notes: string | null; isPrimary: boolean }
export interface SupplierWindowRead {
  supplier: {
    id: string; name: string; contactName: string | null; email: string | null; phone: string | null; addressLine1: string | null; city: string | null; postalCode: string | null; countryCode: string | null; country: string | null; taxId: string | null
    currency: string; language: Language; ownLanguage: Language | null; isActive: boolean; notes: string | null; since: string; paymentTerms?: string | null; minOrderCents?: Cents
    leadTimeDays: number; productionTimeDays: number | null; productionUnitsPerDay: number | null; shippingTimeDays: number | null; leadStats: { samples: number; spreadDays: number | null; at: string | null }
  }
  shipping: { mode: string; costPerCbmCents?: Cents; costPerKgCents?: Cents; fixedCostCents?: Cents; currencyCode: string; containerCapacityCbm: number | null; containerMaxWeightKg: number | null; notes: string | null } | null
  contacts: SupplierContact[]
  messages: Array<{ id: string; from: 'us' | 'supplier'; channel: string; kind: string | null; subject: string | null; body: string; to: string | null; at: string; by: string | null; state: string | null; reason: string | null; order: { id: string; number: string } | null }>
  followUps: Array<{ id: string; words: string; next: string | null; dueDate: string; status: 'OPEN' | 'DONE'; completedAt: string | null; by: string | null }>
  orderCount: number; answerDays: number | null
}
