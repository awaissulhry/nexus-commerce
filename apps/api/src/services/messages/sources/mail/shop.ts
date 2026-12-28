/**
 * Messages › mail — the service mailbox of the own shop: mails people write, and the contact form of the shop. Pure.
 *
 * WHERE AN ANSWER GOES is the one thing a stranger must not decide for somebody else: an answer goes to the address the
 * mail came from. "Reply-To" counts only for the contact form, where the shop system itself (proven) names the buyer.
 */
import { cutQuoted, shopNumbersOf } from './mail-text.js'
import { type MailInput, type ParsedMail } from './parsed-mail.js'
import { personOf } from './sender-check.js'

export const NOT_PROVEN = 'The mail server could not prove that this mail is really from this address. Ask before you change an address or pay money back.'
/** Systems that send the form of a shop in their own name. */
const FORM_SENDER = /(?:^|\.)(?:shopify\.com|shopifyemail\.com)$/
const LABEL = /^(name|nome|e-?mail|phone(?: number)?|telefono|country code|body|message|messaggio|comment|nachricht|mensaje)\s?:\s*(.*)$/iu
const BODY_LABEL = /^(?:body|message|messaggio|comment|nachricht|mensaje)$/iu

/** The fields of a contact form: a label alone on its line, or before the value. The words are the last field. */
export function contactForm(plain: string): { name: string | null; email: string | null; words: string } | null {
  const lines = plain.split('\n')
  const fields = new Map<string, string>()
  for (let i = 0; i < lines.length; i++) {
    const hit = LABEL.exec(lines[i])
    if (!hit) continue
    const label = hit[1].toLowerCase()
    if (BODY_LABEL.test(label)) {
      const words = [hit[2], ...lines.slice(i + 1)].join('\n').trim()
      return words ? { name: fields.get('name') ?? fields.get('nome') ?? null, email: fields.get('email') ?? fields.get('e-mail') ?? null, words } : null
    }
    const next = lines.slice(i + 1, i + 4).find((line) => line.trim())
    fields.set(label, hit[2].trim() || (next && !LABEL.test(next) ? next.trim() : ''))
  }
  return null
}

/** A machine wrote it: an answer to it could go round for ever. */
function automatic({ mail, from, own }: MailInput): boolean {
  const header = (name: string) => mail.header(name).join(' ').trim().toLowerCase()
  const auto = header('auto-submitted')
  return own.has(from.address) || (!!auto && !auto.startsWith('no')) || /\b(?:bulk|list|junk)\b/.test(header('precedence')) || !!header('list-id') || !!header('list-unsubscribe') || !!header('x-autoreply')
    || /^(?:mailer-daemon|postmaster)$/.test(from.local) || /multipart\/report/.test(header('content-type'))
}

export function parseShop(input: MailInput): ParsedMail {
  const { mail, from, proof, plain } = input
  const base = { channel: 'SHOPIFY' as const, marketplace: null, orderNumber: null, notes: [] as string[], buyerName: from.name, replyTo: null }
  const verdict = (name: string) => mail.header(name).some((value) => /^\s*FAIL\b/i.test(value))
  if (verdict('x-ses-spam-verdict') || verdict('x-ses-virus-verdict')) return { ...base, kind: 'SPAM', body: plain, sender: `spam:${from.address}` }

  if (FORM_SENDER.test(from.domain)) {
    if (proof === 'failed') return { ...base, kind: 'SPAM', body: plain, sender: `spam:${from.address}` }
    const form = contactForm(plain)
    const buyer = proof === 'proven' ? personOf(mail.replyTo) ?? personOf(form?.email) : null
    if (form && buyer && !own(input, buyer.address)) return { ...base, kind: 'BUYER', body: form.words, sender: buyer.address, buyerName: form.name ?? buyer.name, replyTo: buyer.address, namedOrders: shopNumbersOf(form.words) }
    return { ...base, kind: 'SYSTEM', body: plain, sender: `notice:${from.address}` }
  }
  if (automatic(input)) return { ...base, kind: 'SYSTEM', body: plain, sender: `notice:${from.address}` }
  // Many small mail servers cannot prove themselves, so the mail comes in; a person must know it.
  return { ...base, kind: 'BUYER', body: cutQuoted(plain), sender: from.address, replyTo: from.address, namedOrders: shopNumbersOf(mail.subject, plain), notes: proof === 'failed' ? [NOT_PROVEN] : [] }
}
const own = (input: MailInput, address: string) => input.own.has(address)
