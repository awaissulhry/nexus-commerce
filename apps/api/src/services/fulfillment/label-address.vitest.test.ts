/**
 * Label address fixes (docs/fulfillment-redesign/outbound/label-address/plan.md, items 3–5) — pure checks, fake data:
 *   · the last shipping readers take the ship-to from shipToOf (the override, else any channel's spelling);
 *   · an eBay or Etsy stale read never walks a (part-)shipped order back to "not shipped";
 *   · a part parcel whose item has no channel line id says so in the Owner's words.
 * The label check per carrier is in label-purchase.vitest.test.ts; the name chain in orders/ship-to.vitest.test.ts;
 * the MCF destination in listings/reported-sku.fba-shipping.vitest.test.ts.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkLabelAddress, preflightAddressIssues, AMAZON_NO_STREET_FOR_SENDCLOUD } from '../address-validation/index.js'
import { shipToOf } from '../orders/ship-to.js'
import { shouldPreserveShippedStatus } from '../order-status-guards.js'
import { mergeStatus } from '../etsy/receipt-normalizer.js'
import { noChannelLineIdSentence } from './parcel-lines.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const source = (file: string) => readFileSync(join(SRC, file), 'utf8')

describe('checkLabelAddress — per carrier', () => {
  const amazonNoPii = { channel: 'AMAZON', customerName: 'Amazon customer', shippingAddress: { City: 'Testville', PostalCode: '00100', CountryCode: 'IT' } }

  it('Amazon Buy Shipping and MANUAL skip the street / name check; Sendcloud (and the default carrier) is refused in plain words', () => {
    expect(checkLabelAddress(amazonNoPii, 'AMAZON_BUY_SHIPPING')).toMatchObject({ ok: true })
    expect(checkLabelAddress({ ...amazonNoPii, customerName: null }, 'MANUAL')).toMatchObject({ ok: true })
    expect(checkLabelAddress(amazonNoPii, 'SENDCLOUD')).toMatchObject({ ok: false, body: { code: 'AMAZON_NO_STREET', error: AMAZON_NO_STREET_FOR_SENDCLOUD } })
    expect(AMAZON_NO_STREET_FOR_SENDCLOUD).toBe('This Amazon order has no street in Nexus yet. Use Amazon Buy Shipping, or wait until Amazon approves the address access.')
  })

  it('city, postcode and country still count for Amazon Buy Shipping', () => {
    const answer = checkLabelAddress({ channel: 'AMAZON', customerName: 'Amazon customer', shippingAddress: { City: 'Testville' } }, 'AMAZON_BUY_SHIPPING')
    expect(answer).toMatchObject({ ok: false, body: { code: 'ADDRESS_INVALID' } })
    const fields = !('body' in answer) ? [] : answer.body.issues.filter((i) => i.severity === 'error').map((i) => i.field)
    expect(fields.sort()).toEqual(['country', 'postalCode'])
  })

  it('another channel keeps the full check on every carrier', () => {
    const ebayNoStreet = { channel: 'EBAY', customerName: 'test_user_1', shippingAddress: { fullName: 'Test Person', city: 'Testville', postalCode: '00100', countryCode: 'IT' } }
    for (const carrier of ['SENDCLOUD', 'MANUAL', 'AMAZON_BUY_SHIPPING']) {
      expect(checkLabelAddress(ebayNoStreet, carrier)).toMatchObject({ ok: false, body: { code: 'ADDRESS_INVALID' } })
    }
    expect(checkLabelAddress({ ...ebayNoStreet, shippingAddress: { ...ebayNoStreet.shippingAddress, addressLine1: 'Via Test 1' } }, 'SENDCLOUD')).toMatchObject({ ok: true })
  })
})

describe('bulk-create preflight — an Amazon order without a street is not an error', () => {
  const issues = (channel: string, shippingAddress: Record<string, unknown>) => preflightAddressIssues({ channel, shipTo: shipToOf({ shippingAddress }) })

  it('Amazon, no street: only the info note; the order stays ready', () => {
    const found = issues('AMAZON', { City: 'Testville', PostalCode: '00100', CountryCode: 'IT' })
    expect(found).toEqual([{ severity: 'info', code: 'AMAZON_LABEL_ROUTE', message: 'Amazon orders: Buy Shipping or a manual label' }])
    expect(found.every((i) => i.severity !== 'error')).toBe(true)
  })

  it('Amazon still needs the postcode and the country', () => {
    expect(issues('AMAZON', { City: 'Testville', CountryCode: 'IT' })).toContainEqual({ severity: 'error', code: 'MISSING_ADDRESS' })
    expect(issues('AMAZON', { City: 'Testville', PostalCode: '00100' })).toContainEqual({ severity: 'error', code: 'MISSING_ADDRESS' })
  })

  it('other channels: no street is still MISSING_ADDRESS; a full address has no issue', () => {
    expect(issues('EBAY', { city: 'Testville', postalCode: '00100', countryCode: 'IT' })).toEqual([{ severity: 'error', code: 'MISSING_ADDRESS' }])
    expect(issues('EBAY', { addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00100', countryCode: 'IT' })).toEqual([])
  })

  it('the preflight route uses it and selects the channel', () => {
    const text = source('routes/fulfillment.routes.ts')
    expect(text).toMatch(/preflightAddressIssues\(\{ channel: o\.channel, shipTo \}\)/)
  })
})

describe('the last shipping readers read the ship-to through shipToOf', () => {
  it.each([
    ['return label', 'services/returns/return-label.service.ts', /shipToOf\(order\)/],
    ['Amazon MCF destination', 'services/amazon-mcf.service.ts', /shipToOf\(order\)/],
    ['shipped / delivered e-mail city', 'routes/sendcloud-webhooks.routes.ts', /shipToOf\(fullOrder\)\.city/],
    ['order detail page', 'services/orders/order-read.service.ts', /shipTo: shipToOf\(order\)/],
    ['Ship queue country', 'services/fulfillment/shipment-read.service.ts', /shipToCountry: shipToCountryOf\(/],
  ])('%s (%s)', (_what, file, call) => {
    const text = source(file)
    expect(text).toMatch(call)
    // No own key chain left for the street or the country.
    expect(text).not.toMatch(/ship\?\.AddressLine1|addr\.addressLine1 \?\?|addr\.countryCode \?\? addr\.country/)
  })

  it('the shipped e-mail and Ship what we have select the override, so an edited address counts', () => {
    expect(source('routes/sendcloud-webhooks.routes.ts')).toMatch(/shippingAddress: true,\s*shippingAddressOverride: true/)
    expect(source('services/fulfillment/part-shipment.service.ts')).toMatch(/shippingAddress: true, shippingAddressOverride: true/)
    // The rates read, and both Ship queue reads.
    expect(source('services/fulfillment/shipment-read.service.ts').match(/shippingAddressOverride: true/g)).toHaveLength(3)
  })
})

describe('stale-read guard — a (part-)shipped order never goes back to "not shipped"', () => {
  it.each([
    ['PARTIALLY_SHIPPED', 'PENDING', true],
    ['PARTIALLY_SHIPPED', 'PROCESSING', true],
    ['SHIPPED', 'PENDING', true],
    ['SHIPPED', 'PROCESSING', true],
    ['SHIPPED', 'PARTIALLY_SHIPPED', true],
    ['PARTIALLY_SHIPPED', 'SHIPPED', false],
    ['PARTIALLY_SHIPPED', 'CANCELLED', false],
    ['SHIPPED', 'DELIVERED', false],
    ['PROCESSING', 'PENDING', false],
    [null, 'PENDING', false],
  ] as const)('stored %s, eBay reads %s → keep stored: %s', (stored, read, keep) => {
    expect(shouldPreserveShippedStatus(stored, read)).toBe(keep)
  })

  it('the eBay writer stores the kept status (the stock decisions still follow what eBay read)', () => {
    const text = source('services/ebay-order-writer.ts')
    expect(text).toMatch(/const keepShipped = shouldPreserveShippedStatus\(existing\?\.status, status\)/)
    // The kept status, also when eBay said a word that Nexus does not know.
    expect(text).toMatch(/status: \(existing && \(keepShipped \|\| order\.unknownWord\) \? existing\.status : status\) as Order\['status'\]/)
  })

  it('Etsy: the status only moves forward (mergeStatus), so PARTIALLY_SHIPPED stays on an older "paid" read', () => {
    expect(mergeStatus('PARTIALLY_SHIPPED', 'PROCESSING')).toBe('PARTIALLY_SHIPPED')
    expect(mergeStatus('PARTIALLY_SHIPPED', 'PENDING')).toBe('PARTIALLY_SHIPPED')
    expect(mergeStatus('SHIPPED', 'PARTIALLY_SHIPPED')).toBe('SHIPPED')
    expect(mergeStatus('PARTIALLY_SHIPPED', 'SHIPPED')).toBe('SHIPPED')
  })
})

describe('a part parcel whose item has no channel line id', () => {
  it('says what is wrong and what to do, per channel', () => {
    expect(noChannelLineIdSentence('eBay')).toBe(
      "This parcel's item has no eBay line id, so eBay cannot be told which item shipped. Ship the rest, or mark it sent on eBay by hand.")
    expect(noChannelLineIdSentence('Amazon')).toBe(
      "This parcel's item has no Amazon line id, so Amazon cannot be told which item shipped. Ship the rest, or mark it sent on Amazon by hand.")
  })

  it.each([
    ['Amazon', 'services/amazon-pushback/index.ts'],
    ['eBay', 'services/ebay-pushback/index.ts'],
    ['Shopify', 'jobs/tracking-pushback.job.ts'],
  ])('%s pushback uses it (%s)', (channel, file) => {
    expect(source(file)).toContain(`new ParcelLinesError(noChannelLineIdSentence('${channel}'))`)
  })
})
