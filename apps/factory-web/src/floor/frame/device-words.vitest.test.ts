import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { wordsForDevice } from './device-words'

/** The device in the hand has its own name in every text of the floor, by one rule. */
const LANGUAGES = ['en', 'it', 'ur'] as const
const say = (text: string, locale: (typeof LANGUAGES)[number], device: 'phone' | 'tablet' | 'device' = 'phone') => wordsForDevice({ floor: { text } }, locale, device)['floor']!['text']!

describe('"this tablet" on a phone', () => {
  it('no text of the floor calls a phone "this tablet", in three languages', () => {
    for (const locale of LANGUAGES) {
      const words = wordsForDevice(messagesFor(locale, FLOOR_NAMESPACES), locale, 'phone')
      const wrong = Object.entries(words).flatMap(([namespace, keys]) => Object.entries(keys).filter(([, text]) => /\bthis tablet\b|\bquesto tablet\b|(?:اس|یہ) ٹیبلٹ/i.test(text)).map(([key]) => `${namespace}.${key}`))
      expect(wrong, locale).toEqual([])
    }
  })

  it('one name for the device in the hand: no text calls it "this device" on a phone or a tablet', () => {
    for (const device of ['phone', 'tablet'] as const) {
      for (const locale of LANGUAGES) {
        const words = wordsForDevice(messagesFor(locale, FLOOR_NAMESPACES), locale, device)
        const wrong = Object.entries(words).flatMap(([namespace, keys]) => Object.entries(keys).filter(([, text]) => /\bthis device\b|\bquesto dispositivo\b|اس ڈیوائس (?:میں|پر|سے|کو)/i.test(text)).map(([key]) => `${namespace}.${key}`))
        expect(wrong, `${device} ${locale}`).toEqual([])
      }
    }
    expect(['phone', 'tablet'].map((device) => say('No network: saved on this device.', 'en', device as 'phone'))).toEqual(['No network: saved on this phone.', 'No network: saved on this tablet.'])
    expect(say('Salvato su questo dispositivo.', 'it', 'tablet')).toBe('Salvato su questo tablet.')
    expect(say('اس ڈیوائس میں محفوظ ہے۔', 'ur', 'tablet')).toBe('اس ٹیبلٹ میں محفوظ ہے۔')
    expect(say('Another device; a device.', 'en')).toBe('Another device; a device.')
  })

  it('a computer keeps the words as written', () => {
    const words = messagesFor('en', FLOOR_NAMESPACES)
    expect(wordsForDevice(words, 'en', 'device')).toBe(words)
    expect(say('Saved on this tablet.', 'en', 'tablet')).toBe('Saved on this tablet.')
    expect(say('Saved on this tablet.', 'en', 'device')).toBe('Saved on this tablet.')
  })

  it('only the device in the hand: another one keeps its word', () => {
    expect(say('Saved on this tablet. It goes when the tablet is online.', 'en')).toBe('Saved on this phone. It goes when the phone is online.')
    expect(say('It may be on another tablet. Three people on one tablet.', 'en')).toBe('It may be on another tablet. Three people on one tablet.')
    expect(say('Salvato su questo tablet, l\'ora del tablet; un altro tablet; sul tablet della linea; sul tablet sbagliato', 'it')).toBe('Salvato su questo telefono, l\'ora del telefono; un altro tablet; sul tablet della linea; sul tablet sbagliato')
    expect(say('اس ٹیبلٹ میں محفوظ ہے۔', 'ur')).toBe('اس فون میں محفوظ ہے۔')
    expect(say('کسی اور ٹیبلٹ پر؛ مشترکہ ٹیبلٹ میں؛ غلط ٹیبلٹ پر', 'ur')).toBe('کسی اور ٹیبلٹ پر؛ مشترکہ ٹیبلٹ میں؛ غلط ٹیبلٹ پر')
  })
})
