import { describe, expect, it } from 'vitest'
import {
  TRACKING_CARRIERS,
  TRACKING_CHANNELS,
  channelCarrierName,
  resolveTrackingCarrierKey,
  trackingCarrierOptions,
  trackingUrlFor,
} from './tracking-carriers'

describe('tracking-carriers registry (T8)', () => {
  it('every carrier has a non-empty name for every channel, and Amazon never gets "Other" for a listed carrier', () => {
    for (const c of TRACKING_CARRIERS) {
      for (const ch of TRACKING_CHANNELS) {
        const sent = channelCarrierName(ch, c.key)
        expect(sent, `${c.key} on ${ch}`).not.toBeNull()
        expect(sent!.name.trim().length).toBeGreaterThan(0)
        expect(sent!.freeText).toBe(false)
      }
      expect(c.amazon.toLowerCase()).not.toBe('other')
      expect(c.ebay.toUpperCase()).not.toBe('OTHER')
    }
  })

  it('keys are unique and no alias points to two carriers', () => {
    const keys = TRACKING_CARRIERS.map((c) => c.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const c of TRACKING_CARRIERS) for (const a of c.aliases) expect(resolveTrackingCarrierKey(a), a).toBe(c.key)
  })

  it('maps what Sendcloud and Buy Shipping return to a key', () => {
    expect(resolveTrackingCarrierKey('poste_italiane')).toBe('POSTE_ITALIANE')
    expect(resolveTrackingCarrierKey('Poste Italiane')).toBe('POSTE_ITALIANE')
    expect(resolveTrackingCarrierKey('brt')).toBe('BRT')
    expect(resolveTrackingCarrierKey('gls_it')).toBe('GLS')
    expect(resolveTrackingCarrierKey('dhl_express')).toBe('DHL')
    expect(resolveTrackingCarrierKey('hermes_uk')).toBe('EVRI')
    expect(resolveTrackingCarrierKey('BRT 0–2kg Standard')).toBe('BRT')
    expect(resolveTrackingCarrierKey('GLS Business Parcel')).toBe('GLS')
    expect(resolveTrackingCarrierKey('Royal Mail Tracked 48')).toBe('ROYAL_MAIL')
    expect(resolveTrackingCarrierKey('SENDCLOUD')).toBeNull()
    expect(resolveTrackingCarrierKey('MANUAL')).toBeNull()
    expect(resolveTrackingCarrierKey('mock')).toBeNull()
    expect(resolveTrackingCarrierKey('')).toBeNull()
    expect(resolveTrackingCarrierKey(null)).toBeNull()
  })

  it('each channel gets its own name', () => {
    expect(channelCarrierName('AMAZON', 'POSTE_ITALIANE')).toEqual({ name: 'Poste Italiane', key: 'POSTE_ITALIANE', freeText: false })
    expect(channelCarrierName('EBAY', 'POSTE_ITALIANE')?.name).toBe('PosteItaliane')
    expect(channelCarrierName('SHOPIFY', 'POSTE_ITALIANE')?.name).toBe('Poste Italiane')
    expect(channelCarrierName('ETSY', 'POSTE_ITALIANE')?.name).toBe('poste-italiane')
    expect(channelCarrierName('ETSY', 'GLS')?.name).toBe('gls')
  })

  it('free text and OTHER fall back: Amazon <CarrierName>, Etsy "other"; nothing to send → null', () => {
    expect(channelCarrierName('AMAZON', 'Fercam')).toEqual({ name: 'Fercam', key: 'OTHER', freeText: true })
    expect(channelCarrierName('EBAY', 'Fercam')?.name).toBe('Fercam')
    expect(channelCarrierName('SHOPIFY', 'OTHER', 'Fercam')?.name).toBe('Fercam')
    expect(channelCarrierName('ETSY', 'Fercam')?.name).toBe('other')
    expect(channelCarrierName('AMAZON', 'OTHER')).toBeNull()
    expect(channelCarrierName('AMAZON', null)).toBeNull()
    expect(channelCarrierName('AMAZON', '  ')).toBeNull()
  })

  it('options list every carrier plus OTHER for each channel, and builds tracking URLs', () => {
    for (const ch of TRACKING_CHANNELS) {
      const opts = trackingCarrierOptions(ch)
      expect(opts).toHaveLength(TRACKING_CARRIERS.length + 1)
      expect(opts.at(-1)?.key).toBe('OTHER')
    }
    expect(trackingUrlFor('BRT', 'AB 1')).toBe('https://www.brt.it/it/myBRT/Home/SpedizioniInArrivo?numericSearch=AB%201')
    expect(trackingUrlFor('Fercam', 'X')).toBeNull()
  })
})
