/** The mails "your parcel is on its way" and "it has arrived": in the language of the buyer, polite, as the business where they bought. All names are invented. */
import { describe, expect, it } from 'vitest'
import { guessLanguage } from '@nexus/shared/message-language'
import { renderReturnEmail } from '../return-comms/return-emails.service.js'
import { fallbackReply } from '../reviews/review-reply.service.js'
import { renderReviewRequestEmail } from '../reviews/review-request-email.service.js'
import { renderSentimentCheckEmail } from '../reviews/sentiment-check-email.service.js'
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

describe('a mail on a phone', () => {
  it('🔴 no frame is wider than the screen: a fixed width always has "width:100%" beside it, and a long word breaks', () => {
    const who = { to: 'b@example.test', customerName: 'Anna Beispiel', channelOrderId: 'T-1', channel: 'SHOPIFY' }
    const mails = [
      __test.render('shipped', { ...ctx, locale: 'de' }, other).html,
      renderReturnEmail('received', { ...who, rmaNumber: 'R-1', refundCents: null, currencyCode: 'EUR', reason: null, refundDeadlineDays: 14, locale: 'it' }, other).html,
      renderReviewRequestEmail({ ...who, marketplace: 'DE', productName: null, productType: null, reviewUrl: null, locale: 'de' }, other).html,
      renderSentimentCheckEmail({ ...who, productName: null, baseUrl: 'https://x.example.test/r/T', locale: 'de' }, other).html,
    ]
    for (const html of mails) {
      const fixed = [...html.matchAll(/<(?:table|td|div|img)[^>]*\bwidth="\d+"[^>]*>/g)].map((m) => m[0])
      expect(fixed.length).toBeGreaterThan(0)
      for (const tag of fixed) expect(tag).toMatch(/style="width:100%;max-width:\d+px;overflow-wrap:anywhere/)
    }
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
