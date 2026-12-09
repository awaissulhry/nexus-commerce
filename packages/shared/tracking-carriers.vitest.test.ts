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
    expect(channelCarrierName('AMAZON', 'POSTE_ITALIANE')).toEqual({ name: 'Poste Italiane', key: 'POSTE_ITALIANE', freeText: false, carrierName: 'Poste Italiane' })
    expect(channelCarrierName('EBAY', 'POSTE_ITALIANE')?.name).toBe('PosteItaliane')
    expect(channelCarrierName('SHOPIFY', 'POSTE_ITALIANE')?.name).toBe('Poste Italiane')
    expect(channelCarrierName('ETSY', 'POSTE_ITALIANE')?.name).toBe('poste-italiane')
    expect(channelCarrierName('ETSY', 'GLS')?.name).toBe('gls')
  })

  it('free text and OTHER fall back: Amazon Other + the name, eBay Other, Etsy "other", Shopify the name; nothing to send → null', () => {
    expect(channelCarrierName('AMAZON', 'Fercam')).toEqual({ name: 'Other', key: 'OTHER', freeText: true, carrierName: 'Fercam' })
    expect(channelCarrierName('EBAY', 'Fercam')?.name).toBe('Other')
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

  // Every value checked against the channel's own published list, 2026-12-09:
  // docs/fulfillment-redesign/outbound/notes/T8-carrier-codes-check.md (a verdict with its URL per row).
  const CHECKED: Record<string, [amazon: string, ebay: string, shopify: string, etsy: string]> = {
    POSTE_ITALIANE: ['Poste Italiane', 'PosteItaliane', 'Poste Italiane', 'poste-italiane'],
    BRT: ['BRT', 'Bartolini', 'BRT', 'other'],
    GLS: ['GLS', 'GLS', 'GLS', 'gls'],
    SDA: ['SDA', 'SDA', 'SDA', 'italy-sda'],
    TNT: ['TNT', 'Other', 'TNT', 'tnt'],
    DHL: ['DHL', 'DHL', 'DHL Express', 'dhl'],
    UPS: ['UPS', 'UPS', 'UPS', 'ups'],
    FEDEX: ['FedEx', 'FedEx', 'FedEx', 'fedex'],
    DPD: ['DPD', 'DPD', 'DPD', 'dpd'],
    HERMES: ['Hermes', 'Hermes', 'Hermes', 'hermes-de'],
    EVRI: ['Evri', 'Other', 'Evri', 'other'],
    ROYAL_MAIL: ['Royal Mail', 'RoyalMail', 'Royal Mail', 'royal-mail'],
    CORREOS: ['Correos', 'Correos', 'Correos', 'spain-correos-es'],
    COLISSIMO: ['Colissimo', 'Colissimo', 'Colissimo', 'colissimo'],
    CHRONOPOST: ['Chronopost', 'Chronopost', 'Chronopost', 'chronopost-france'],
    POSTNL: ['PostNL', 'PostNL', 'PostNL', 'postnl'],
    INPOST: ['InPost', 'Other', 'Inpost', 'other'],
    SEUR: ['Seur', 'Other', 'SEUR', 'spanish-seur'],
    MONDIAL_RELAY: ['Mondial Relay', 'MondialRelay', 'Mondial Relay', 'mondialrelay'],
  }

  it('the registry holds exactly the 19 checked carriers', () => {
    expect(TRACKING_CARRIERS.map((c) => c.key).sort()).toEqual(Object.keys(CHECKED).sort())
  })

  for (const [key, values] of Object.entries(CHECKED)) {
    TRACKING_CHANNELS.forEach((channel, i) => {
      it(`${key} on ${channel} is sent as "${values[i]}"`, () => {
        expect(channelCarrierName(channel, key)?.name).toBe(values[i])
      })
    })
  }
})
