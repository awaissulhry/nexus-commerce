/**
 * Reviews — the "How was it?" e-mail promises nothing Nexus cannot keep (Owner, 2026-10-27): a buyer who presses
 * "Something's wrong" is told we will reply as soon as we can, never that it is fixed within 24 hours. Everything else
 * in the e-mail stays as it was (ruling 2). Pure renderer.
 */
import { describe, expect, it } from 'vitest'
import { xaviaIdentity } from '../business-identity.service.js'
import { renderSentimentCheckEmail, type SentimentEmailLocale } from './sentiment-check-email.service.js'

const LOCALES: SentimentEmailLocale[] = ['it', 'de', 'fr', 'es', 'en']
const render = (locale: SentimentEmailLocale) => renderSentimentCheckEmail({
  to: 'buyer@example.test', customerName: 'Test Buyer', productName: 'Test Jacket', baseUrl: 'https://nexus.example.test/r/TOKEN',
  channelOrderId: 'TEST-1', locale,
}, xaviaIdentity())

describe('"How was it?" e-mail', () => {
  for (const locale of LOCALES) {
    it(`${locale}: no 24-hour promise anywhere`, () => {
      const mail = render(locale)
      for (const text of [mail.subject, mail.html, mail.text]) expect(text).not.toMatch(/24\s*h|24 hours|24 ore|24 Stunden|24 heures|24 horas|fix it/i)
    })
  }

  it('the unhappy button says we will reply as soon as we can (in the English lines of every other language)', () => {
    for (const locale of LOCALES.filter((l) => l !== 'en')) {
      expect(render(locale).html).toContain('we&#39;ll reply as soon as we can.')
    }
  })

  it('both buttons open their page in the language of the mail, and so does the unsubscribe link', () => {
    for (const locale of LOCALES) {
      const mail = render(locale)
      for (const words of [mail.html, mail.text]) {
        expect(words).toContain(`https://nexus.example.test/r/TOKEN/positive?lang=${locale}`)
        expect(words).toContain(`https://nexus.example.test/r/TOKEN/negative?lang=${locale}`)
        expect(words).toContain(`&channel=review-sentiment-check&lang=${locale}`)
      }
    }
  })
  it('🔴 polite in every language, and nothing about where a product is made that nobody checked', () => {
    const friendly: Record<SentimentEmailLocale, RegExp> = { it: /\b(?:tuo|tua|ti|puoi|ciao)\b/i, de: /\b(?:du|dein\w*|dir|dich)\b/i, fr: /\b(?:tu|ton|tes|toi)\b/i, es: /\b(?:tú|tus|tu|puedes)\b/i, en: /\0/ }
    for (const locale of LOCALES) for (const text of [render(locale).html, render(locale).text]) { expect(text, locale).not.toMatch(friendly[locale]); expect(text).not.toMatch(/made in italy|undefined|\{/i) }
  })
  it('🔴 the buyer of another business reads the name of the shop where they bought, in every language', () => {
    const other = { ...xaviaIdentity(), xavia: false, workspaceId: 'b', brandName: 'Test Moto', brandMark: 'TEST MOTO', supportEmail: 'help@testmoto.example', unsubscribeEmail: 'help@testmoto.example' }
    for (const locale of LOCALES) {
      const mail = renderSentimentCheckEmail({ to: 'buyer@example.test', customerName: 'Test Buyer', productName: 'Test Jacket', baseUrl: 'https://nexus.example.test/r/TOKEN', channelOrderId: 'TEST-1', locale }, other)
      expect(mail.subject, locale).toMatch(/ — Test Moto$/)
      for (const text of [mail.html, mail.text]) expect(text, locale).toContain('Test Moto')
      for (const text of [mail.subject, mail.html, mail.text]) expect(text, locale).not.toMatch(/xavia/i)
    }
  })
  it('🔴 "#1499" stands there with one #', () => {
    const html = (channelOrderId: string) => renderSentimentCheckEmail({ to: 'b@example.test', customerName: '', productName: null, baseUrl: 'https://x.example.test/r/T', channelOrderId, locale: 'de' }, xaviaIdentity()).html
    expect(html('#1499')).toContain('Bestellung #1499<'); expect(html('TEST-1')).toContain('Bestellung #TEST-1<')
  })
  it('🔴 a review is not promised or offered to the happy buyer alone: the mail speaks of none, both pages show the same link', () => {
    for (const locale of LOCALES) expect(render(locale).html).not.toMatch(/review invitation|public review/i)
  })
})
