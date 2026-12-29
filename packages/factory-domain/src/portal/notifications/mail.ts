import { mailLink, mailPage, mailText } from '../../email/page'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { escapeHtml, safeUrl, type Footer } from '../../email/footer'
import type { PortalLocale } from '../tasks/kinds'
// th-backend-g step 2: the new-message mail in its template's words.
import { composeWordsMail } from '../../templates/compose'
import type { MailWords } from '../../templates/mail'

/**
 * The e-mails a partner person gets from the portal (B-W2b-167; PLT-148, COL-063; design portal.frame E-mail settings "also
 * the 'Manage e-mails' link in every e-mail footer", "Unsubscribe from all non-essential mail in one switch (GDPR)"):
 *
 *   portal.notification   one notification as it happens (an INSTANT topic, a transactional one, a reminder set so)
 *   portal.digest         the daily or weekly summary: the notifications of the DAILY (and on Monday the WEEKLY) topics not
 *                         e-mailed yet
 *
 * Every mail ends with the person's two links before the company's legal footer: "Manage e-mails" (the portal's E-mail
 * settings) and "Unsubscribe from non-essential mail" (a signed link: one press turns every non-essential topic off;
 * order, delivery and invoice mail keeps coming, and the mail says so). Composed in memory; the body is never stored.
 */

export const PORTAL_MAIL_TEMPLATES = { notification: 'portal.notification', digest: 'portal.digest' } as const
export const DIGEST_MAX_ITEMS = 50

export interface MailItem {
  readonly sentence: string
  /** The record's page in the portal (absolute). */
  readonly link: string
  /**
   * B-TH-080 (threads plan TH-6, thread-G11): the message the notice is about — only a message shared with the reader's own
   * customer, never an internal note (the API's email-out/digest/message-text cuts it); null or left out: none.
   */
  readonly quote?: string | null
  /** What the reader needs to do it, line by line, under the sentence (a return: what goes in the parcel, and where to). */
  readonly facts?: string | null
}

export interface MailLinks {
  /** The portal's first page: the button of a summary. */
  readonly home?: string
  readonly manage: string
  readonly unsubscribe: string
}

export interface ComposedMail {
  readonly subject: string
  readonly text: string
  readonly html: string
}

const WORDS = {
  it: {
    hello: (name: string) => `Buongiorno ${name},`,
    open: 'Apri nel portale',
    home: 'Apri il portale',
    digestIntro: (company: string) => `ecco le novità dal portale di ${company}:`,
    daily: (count: number) => `Il riepilogo di oggi: ${count} novità`,
    weekly: (count: number) => `Il riepilogo della settimana: ${count} novità`,
    more: (count: number) => `e altre ${count} nel portale.`,
    manage: 'Gestisci le e-mail',
    unsubscribe: 'Disiscriviti dalle e-mail non essenziali',
    essential: 'Le e-mail su ordini, consegne e fatture continuano ad arrivare: servono per gestire i vostri ordini.',
  },
  en: {
    hello: (name: string) => `Hello ${name},`,
    open: 'Open in the portal',
    home: 'Open the portal',
    digestIntro: (company: string) => `this is what is new in the ${company} portal:`,
    daily: (count: number) => `Today's summary: ${count} ${count === 1 ? 'update' : 'updates'}`,
    weekly: (count: number) => `This week's summary: ${count} ${count === 1 ? 'update' : 'updates'}`,
    more: (count: number) => `and ${count} more in the portal.`,
    manage: 'Manage e-mails',
    unsubscribe: 'Unsubscribe from non-essential mail',
    essential: 'Order, delivery and invoice mail keeps coming: it is needed to run your orders.',
  },
} as const

function linkOrThrow(value: string): string {
  const url = safeUrl(value)
  if (!url) throw new Error('A portal mail link must be an http(s) URL.')
  return url
}

/** `guest`: the accountant has no orders, so nothing is said of the mail that keeps coming for them. */
function closing(links: MailLinks, footer: Footer, locale: PortalLocale, guest = false): { text: string[]; html: string } {
  const words = WORDS[locale]
  const manage = linkOrThrow(links.manage)
  const unsubscribe = linkOrThrow(links.unsubscribe)
  return {
    text: ['', `${words.manage}: ${manage}`, `${words.unsubscribe}: ${unsubscribe}`, ...(guest ? [] : [words.essential]), '', footer.text],
    html:
      '<p class="m-small" style="margin:16px 0 0;color:#5f6368;font-size:13px">' +
      `<a href="${escapeHtml(manage)}" style="color:#5f6368">${escapeHtml(words.manage)}</a> · ` +
      `<a href="${escapeHtml(unsubscribe)}" style="color:#5f6368">${escapeHtml(words.unsubscribe)}</a>${guest ? '' : `<br>${escapeHtml(words.essential)}`}</p>` +
      footer.html,
  }
}

/** One notification as it happens. */
export function composeNotificationMail(input: { readonly recipientName: string; readonly item: MailItem; readonly links: MailLinks; readonly footer: Footer; readonly locale: PortalLocale; readonly guest?: boolean }): ComposedMail {
  const words = WORDS[input.locale]
  const link = linkOrThrow(input.item.link)
  const end = closing(input.links, input.footer, input.locale, input.guest)
  // B-TH-080: the shared message quoted under the sentence.
  const quote = input.item.quote ? [`“${input.item.quote}”`, ''] : []
  const facts = input.item.facts ? [input.item.facts, ''] : []
  const text = [words.hello(input.recipientName), '', input.item.sentence, '', ...facts, ...quote, `${words.open}: ${link}`, ...end.text].join('\n')
  const html =
    mailText(words.hello(input.recipientName)) + mailText(input.item.sentence) + (input.item.facts ? mailText(input.item.facts) : '') + (input.item.quote ? mailText(`“${input.item.quote}”`) : '') + mailLink(link, words.open) + end.html
  return { subject: input.item.sentence.slice(0, 200), text, html: mailPage(html) }
}

// ---- th-backend-g step 2 (B-TH-279: the new mail templates are read) -----------------------------------------------------------
/**
 * A new message for the customer, in the words of the e-mail template `thread.message_posted` (the company's version in use, else the
 * code's: factory-domain templates/mail.ts), already filled — who wrote, on which of its records, the shared message, the portal link —
 * ended like every partner mail: "Manage e-mails", the unsubscribe link, the legal footer.
 */
export function composeTemplatedNotificationMail(input: { readonly words: MailWords; /** the link the words carry */ readonly link: string; readonly links: MailLinks; readonly footer: Footer; readonly locale: PortalLocale }): ComposedMail {
  const end = closing(input.links, input.footer, input.locale)
  return composeWordsMail(input.words, { text: end.text, html: end.html, link: { url: input.link, label: WORDS[input.locale].open } })
}
// ---- end th-backend-g step 2

/** The daily or weekly summary: at most 50 items listed, "and N more in the portal". */
export function composeDigestMail(input: {
  readonly recipientName: string
  readonly company: string
  readonly weekly: boolean
  readonly items: readonly MailItem[]
  readonly more: number
  readonly links: MailLinks
  readonly footer: Footer
  readonly locale: PortalLocale
}): ComposedMail {
  const words = WORDS[input.locale]
  const total = input.items.length + input.more
  const subject = (input.weekly ? words.weekly : words.daily)(total)
  const end = closing(input.links, input.footer, input.locale)
  // B-TH-080: each item's shared message quoted under its sentence.
  const lines = input.items.map((item) => `• ${item.sentence}${item.quote ? `\n  “${item.quote}”` : ''}\n  ${linkOrThrow(item.link)}`)
  const text = [words.hello(input.recipientName), words.digestIntro(input.company), '', ...lines, ...(input.more > 0 ? ['', words.more(input.more)] : []), ...(input.links.home ? ['', `${words.home}: ${linkOrThrow(input.links.home)}`] : []), ...end.text].join('\n')
  const html =
    `${mailText(words.hello(input.recipientName))}${mailText(words.digestIntro(input.company))}<ul style="margin:0 0 12px;padding:0;list-style:none">` +
    input.items.map((item) => `<li style="margin:0 0 4px"><a class="m-way" href="${escapeHtml(linkOrThrow(item.link))}" style="display:inline-block;padding:10px 0;color:#1f4e79">${escapeHtml(item.sentence)}</a>${item.quote ? `<br><em>“${escapeHtml(item.quote)}”</em>` : ''}</li>`).join('') +
    '</ul>' +
    (input.more > 0 ? mailText(words.more(input.more)) : '') +
    (input.links.home ? mailLink(linkOrThrow(input.links.home), words.home) : '') +
    end.html
  return { subject, text, html: mailPage(html) }
}

// --- the unsubscribe link -----------------------------------------------------------------------------------------------------

/**
 * `pu1.<tenant>.<person>.<mac>`: the person's unsubscribe token, HMAC-SHA-256 with a key derived from the cookie secret.
 * It names nobody else and does nothing but turn the person's non-essential mail off; it does not expire (an old mail's
 * link keeps working). It travels in the link's fragment (`#token=`), never in a query string or an access log.
 */
const TOKEN = /^pu1\.([0-9a-f-]{36})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/

const macOf = (key: Buffer, tenantId: string, userId: string): string => createHmac('sha256', key).update(`pu1|${tenantId}|${userId}`).digest('base64url')

export function unsubscribeToken(key: Buffer, tenantId: string, userId: string): string {
  return `pu1.${tenantId}.${userId}.${macOf(key, tenantId, userId)}`
}

/** The token's tenant and person, or null when it is not one we made. */
export function readUnsubscribeToken(key: Buffer, token: unknown): { tenantId: string; userId: string } | null {
  if (typeof token !== 'string') return null
  const match = TOKEN.exec(token)
  if (!match) return null
  const [, tenantId, userId, mac] = match as unknown as [string, string, string, string]
  const expected = Buffer.from(macOf(key, tenantId, userId))
  const given = Buffer.from(mac)
  return expected.length === given.length && timingSafeEqual(expected, given) ? { tenantId, userId } : null
}

/** The web page of the link (it reads `#token=`, shows what it will do and asks for one press). */
export const unsubscribeUrl = (webOrigin: string, token: string): string => `${webOrigin.replace(/\/+$/, '')}/p/unsubscribe#token=${encodeURIComponent(token)}`
