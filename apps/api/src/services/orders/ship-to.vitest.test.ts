/**
 * Edit ship-to address (PR B) — shipToOf reads every channel's key spelling, the override wins, and no channel sync
 * writes the override (so a re-sync keeps it). Fake data only.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { shipToCountryOf, shipToOf } from './ship-to.js'
import { extractAddressFromOrder, validateAddress } from '../address-validation/index.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

describe('shipToOf — every channel spelling', () => {
  it.each([
    ['Amazon', { AddressLine1: 'Via Test 1', AddressLine2: 'Int 2', City: 'Testville', PostalCode: '00100', StateOrRegion: 'RM', CountryCode: 'it', Phone: '+39 000 0000' }],
    ['eBay', { fullName: 'Test Person', addressLine1: 'Via Test 1', addressLine2: 'Int 2', city: 'Testville', postalCode: '00100', stateOrProvince: 'RM', countryCode: 'IT', phone: '+39 000 0000' }],
    ['Etsy', { name: 'Test Person', street: 'Via Test 1', street2: 'Int 2', city: 'Testville', postalCode: '00100', state: 'RM', country: 'IT', formatted: 'x' }],
    ['Shopify', { name: 'Test Person', address1: 'Via Test 1', address2: 'Int 2', city: 'Testville', zip: '00100', province: 'Roma', province_code: 'RM', country: 'Italy', country_code: 'IT', phone: '+39 000 0000' }],
  ])('%s', (_channel, shippingAddress) => {
    const shipTo = shipToOf({ customerName: 'Test Buyer', shippingAddress })
    expect(shipTo).toMatchObject({ name: 'Test Buyer', line1: 'Via Test 1', line2: 'Int 2', city: 'Testville', postalCode: '00100', state: 'RM', countryCode: 'IT', edited: false })
    // The label's address check passes on every channel's spelling (Shopify used to fail: address1 / zip / country name).
    expect(validateAddress(extractAddressFromOrder({ customerName: 'Test Buyer', customerEmail: null, shippingAddress })).valid).toBe(true)
  })

  it('a full country name is not taken as a code; a missing address reads as empty', () => {
    expect(shipToCountryOf({ shippingAddress: { country: 'Italy' } })).toBeNull()
    expect(shipToOf({ shippingAddress: null })).toMatchObject({ line1: null, countryCode: null, edited: false })
  })

  it('the override wins, with its own recipient name; an empty override is no override', () => {
    const order = {
      customerName: 'Test Buyer',
      shippingAddress: { AddressLine1: 'Via Vecchia 1', City: 'Oldtown', PostalCode: '00100', CountryCode: 'IT' },
      shippingAddressOverride: { name: 'Test Receiver', addressLine1: 'Rue Test 9', city: 'Testcity', postalCode: '75001', countryCode: 'FR' },
    }
    expect(shipToOf(order)).toMatchObject({ name: 'Test Receiver', line1: 'Rue Test 9', city: 'Testcity', countryCode: 'FR', edited: true })
    expect(shipToOf({ ...order, shippingAddressOverride: {} })).toMatchObject({ name: 'Test Buyer', city: 'Oldtown', edited: false })
  })
})

describe('no channel sync writes the override (a re-sync keeps it)', () => {
  // Every writer of Order.shippingAddress from a channel. None may name the override column, so its upserts and
  // updates can never overwrite it.
  it.each([
    ['Amazon', 'services/amazon-orders.service.ts'],
    ['eBay', 'services/ebay-order-writer.ts'],
    ['Etsy', 'services/etsy/order-writer.ts'],
    ['Etsy (legacy sync)', 'services/sync/etsy-sync.service.ts'],
    ['Shopify (own shop)', 'routes/shopify-webhooks.ts'],
    ['mock ingestion', 'services/order-ingestion.service.ts'],
  ])('%s writer (%s) writes shippingAddress and never the override', (_channel, file) => {
    const source = readFileSync(join(SRC, file), 'utf8')
    expect(source).toMatch(/shippingAddress/)
    expect(source).not.toMatch(/shippingAddressOverride/)
  })

  it('only the ship-to edit service writes the override', () => {
    const hits = execFileSync('git', ['grep', '-l', 'shippingAddressOverride:', '--', '*.ts'], { cwd: SRC, encoding: 'utf8' })
      .split('\n').filter(Boolean)
      .map((f) => relative(SRC, join(SRC, f)))
      .filter((f) => !/\.test\.ts$/.test(f))
    // Reads select it (`shippingAddressOverride: true`); the one write is in ship-to-edit.service.ts.
    for (const file of hits) {
      const source = readFileSync(join(SRC, file), 'utf8')
      const writes = source.match(/shippingAddressOverride:\s*(?!\s|true\b)[^,}\n]+/g) ?? []
      if (file !== 'services/orders/ship-to-edit.service.ts') expect({ file, writes }).toEqual({ file, writes: [] })
    }
  })
})
