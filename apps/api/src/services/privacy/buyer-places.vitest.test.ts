/**
 * No table with a person in it is forgotten: every model of the schema with such a column is read for a buyer (PLACES), named as not
 * read (NOT_READ, and the buyer's file says it), or stands here with one word why it holds no buyer. A new table makes this red.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
vi.mock('../../db.js', () => ({ default: {} }))
import { FILE_WORDS } from './buyer-file-words.js'
import { aboutPerson, NOT_READ, PLACES } from './buyer-places.js'

const NO_BUYER: Record<string, string> = {
  // Our team, our suppliers, our mails to ourselves.
  NotificationPreference: 'team', SupplyAlertDelivery: 'team', UserProfile: 'team', LoginEvent: 'team', Invitation: 'team', WorkspaceInvitation: 'team', ScheduledReport: 'team', EmailChangeToken: 'team', Supplier: 'supplier', SupplierContact: 'supplier', PoEventLog: 'supplier',
  // The number of an order, a return or a parcel and nothing about the person.
  StockLog: 'number', StockMovement: 'number', StockReservation: 'number', ShipmentItem: 'number', FBAShipment: 'number', FBAShipmentItem: 'number', FbaProofFile: 'number', FbaInboundClaim: 'number', FinancialTransaction: 'number', RoutingDecision: 'number', OrderTag: 'number', OrderNotTaken: 'number', MessageRuleRun: 'number', ReviewActionItem: 'number',
  // Contents of products, listings, adverts and settings. (`customerId` at Google is the number of our own ads account.)
  ChannelListingSnapshot: 'product', ChannelStockEvent: 'product', APlusModule: 'product', BrandStoryModule: 'product', ChannelImagePublishJob: 'product', ScheduledProductChange: 'product', FulfilmentConversion: 'product', UserSheetLayout: 'settings', AutomationRuleTemplate: 'settings', EbayAdsDigest: 'ads',
}
const PERSON = /^(customerName|customerEmail|customerId|buyerName|buyerKey|recipient|email|emailTried|phone|shippingAddress\w*|authorName|replyTo|orderId|evidenceOrderId|returnId|shipmentId|threadId|channelOrderId|rawPayload|rawBody|payload|requestPayload|rawRequest|rawResponse)$/

describe('what we hold about a buyer', () => {
  it('🔴 every table with a person in it is read, or named as not read, or known to hold no buyer', () => {
    const schema = readFileSync(new URL('../../../../../packages/database/prisma/schema.prisma', import.meta.url), 'utf8')
    const known = new Set([...PLACES.flatMap((place) => place.tables), ...NOT_READ.flatMap((one) => one.tables), ...Object.keys(NO_BUYER)])
    const models = [...schema.matchAll(/^model (\w+) \{([^]*?)^\}/gm)].map(([, name, body]) => ({ name, fields: body.split('\n').map((line) => line.trim()).filter((line) => line && !/^(\/\/|@@)/.test(line)).map((line) => line.split(/\s/)[0]) }))
    expect(models.length).toBeGreaterThan(300)
    expect(models.filter((m) => !m.name.startsWith('GoogleAds') && m.fields.some((field) => PERSON.test(field)) && !known.has(m.name)).map((m) => m.name)).toEqual([])
    // And no name in the lists that the database does not know.
    const names = new Set(models.map((m) => m.name))
    expect([...known].filter((name) => !names.has(name))).toEqual([])
  })
  it('every place and every line has its word in all five languages', () => {
    const source = readFileSync(new URL('./buyer-places.ts', import.meta.url), 'utf8'), keys = [...source.matchAll(/\['(\w+)', (?!'|\[')/g)].map(([, key]) => key)
    expect(keys.length).toBeGreaterThan(60)
    for (const words of Object.values(FILE_WORDS)) {
      for (const { id } of PLACES) expect(words.places[id], id).toBeTruthy()
      for (const key of keys) expect(words.lines[key], key).toBeTruthy()
      for (const { id } of NOT_READ) expect(words.notRead[id as keyof typeof words.notRead], id).toBeTruthy()
    }
  })
  it('🔴 of our history only what is about the person', () => {
    expect(aboutPerson({ city: 'Torino', margin: 12, shippingAddress: { line1: 'Via Inventata 7' }, cost: 3, deep: { phone: '1', cents: 4 } })).toEqual({ city: 'Torino', shippingAddress: { line1: 'Via Inventata 7' }, deep: { phone: '1' } })
    expect([aboutPerson(null), aboutPerson({ margin: 1 }), aboutPerson([1])]).toEqual([null, null, null])
  })
})
