/** The mails "your parcel is on its way" and "it has arrived": in the language of the buyer, polite, as the business where they bought. All names are invented. */
import { describe, expect, it } from 'vitest'
import { guessLanguage } from '@nexus/shared/message-language'
import { fallbackReply } from '../reviews/review-reply.service.js'
import { __test, type EmailKind, type ShipmentEmailContext } from './index.js'

const LANGUAGES = ['it', 'de', 'fr', 'es', 'en'] as const
const FRIENDLY: Record<(typeof LANGUAGES)[number], RegExp> = { it: /\b(?:tuo|tua|tuoi|ti|puoi|ciao|contatta)\b/i, de: /\b(?:du|dein\w*|dir|dich|kontaktiere)\b/i, fr: /\b(?:tu|ton|tes|toi)\b/i, es: /\b(?:tú|tus|tu|te|puedes|contacta)\b/i, en: /\0/ }
const ctx: ShipmentEmailContext = { to: 'buyer@example.test', customerName: 'Anna Beispiel', orderId: 'o', orderChannelId: 'T-1', trackingNumber: '1Z', trackingUrl: null, carrier: 'BRT', estimatedDelivery: '2027-01-08T10:00:00Z', destinationCity: 'Testville', brandedTrackingUrl: 'https://web.example.test/track/1Z?lang=de&proof=x' }
const other = { xavia: false, workspaceId: 'b', brandName: 'Test Moto', brandMark: 'TEST MOTO', emailFrom: undefined, supportEmail: 'help@testmoto.example', unsubscribeEmail: 'help@testmoto.example' }

describe('the parcel mails', () => {
  it('🔴 a German buyer reads German, never English and never "du"; the same for every language', () => {
    for (const locale of LANGUAGES) for (const kind of ['shipped', 'delivered', 'exception'] as EmailKind[]) {
      const mail = __test.render(kind, { ...ctx, locale }, other)
      expect(guessLanguage(mail.text.split('\n').slice(0, 3).join(' ')), `${locale} ${kind}`).toBe(locale)
      expect(mail.html).toContain(`<html lang="${locale}">`)
      for (const text of [mail.subject, mail.html, mail.text]) { expect(text, `${locale} ${kind}`).not.toMatch(FRIENDLY[locale]); expect(text).not.toMatch(/undefined|\bnull\b|xavia/i) }
    }
    expect(__test.render('shipped', { ...ctx, locale: 'de' }, other)).toMatchObject({ subject: 'Ihre Bestellung bei Test Moto ist unterwegs · T-1', text: expect.stringMatching(/^Guten Tag Anna,\n\ngute Nachricht: Ihre Bestellung ist mit BRT unterwegs nach Testville\./) })
  })
  it('🔴 what a buyer typed as their name or town is text, never a piece of the page; no name leaves no hole', () => {
    const mail = __test.render('delivered', { ...ctx, locale: 'it', customerName: '', destinationCity: '<b>X</b>' }, other)
    expect(mail.html).not.toContain('<b>X</b>'); expect(mail.html).toContain('&lt;b&gt;X&lt;/b&gt;')
    expect(mail.text.startsWith('Buongiorno,\n')).toBe(true)
  })
})

describe('the ready answers to a review', () => {
  it('🔴 polite in every language, and never with the name of another business', () => {
    for (const locale of LANGUAGES) for (const tone of ['apologetic', 'appreciative', 'neutral'] as const) for (const product of ['Test Jacket', null]) {
      const text = fallbackReply(locale, tone, product)
      expect(text, `${locale} ${tone}`).not.toMatch(FRIENDLY[locale]); expect(text).not.toMatch(/xavia|undefined|\bnull\b/i)
      if (locale !== 'en') expect(text).not.toContain('our product')
      expect(text).not.toContain(' su il ')
    }
  })
})
