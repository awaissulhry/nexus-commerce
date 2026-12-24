/** Messages › mail — the words of a mail: which part to read, where the quoted old mail begins, which order it names. Pure. */
import { htmlToPlain, looksLikeHtml, tidy } from '../plain-text.js'
import type { ReceivedMail } from './resend-read.js'

/** The mail as plain text. A text part that is only a stub ("open this in a browser") gives way to the HTML part. */
export function plainOf(mail: Pick<ReceivedMail, 'text' | 'html'>): string {
  const text = mail.text ? (looksLikeHtml(mail.text) ? htmlToPlain(mail.text) : tidy(mail.text)) : ''
  if (!mail.html || text.length >= 80) return text || (mail.html ? htmlToPlain(mail.html) : '')
  const html = htmlToPlain(mail.html)
  return html.length > text.length * 3 ? html : text || html
}

/** The line a mail program puts before the old mail, in five languages. */
const QUOTE_START: readonly RegExp[] = [
  /^(?:on|il(?: giorno)?|am|le|el)\b.{4,200}\b(?:wrote|ha scritto|schrieb|a écrit|escribió)\b.{0,80}:?\s*$/iu,
  /^-{2,}\s*(?:original message|messaggio originale|ursprüngliche nachricht|message d[’']origine|mensaje original|forwarded message)\s*-{2,}$/iu,
  /^(?:from|da|von|de)\s?:\s.+@.+$/iu,
  /^_{10,}$/u,
]
/** The new words of an answer, without the old mail under them. Never empty when the mail had words. */
export function cutQuoted(text: string): string {
  const lines = text.split('\n')
  let end = lines.findIndex((line, i) => {
    if (!i) return false
    // A mail program breaks its line in two: "On Mon, … <a@b>" / "wrote:".
    const joined = `${line} ${lines[i + 1] ?? ''}`.trim()
    return QUOTE_START.some((rule) => rule.test(line)) || QUOTE_START[0].test(joined)
  })
  if (end < 0) end = lines.length
  while (end > 0 && /^\s*(?:>.*)?$/.test(lines[end - 1])) end--
  const kept = lines.slice(0, end).filter((line) => !/^\s*>/.test(line)).join('\n').trim()
  return kept || text
}

export const AMAZON_ORDER = /(?<!\d)\d{3}-\d{7}-\d{7}(?!\d)/
/** Numbers a shop buyer may mean as their order: "#1001", "ordine 1001". At most ten, in the order of the mail. */
export function shopNumbersOf(...texts: string[]): string[] {
  const found = texts.flatMap((text) => [...text.matchAll(/#\s?(\d{3,12})(?!\d)|(?<!\p{L})(?:order|ordine|bestellung|bestellnummer|commande|pedido)\D{0,14}?(\d{3,12})(?!\d)/giu)].map((m) => m[1] ?? m[2]))
  return [...new Set(found)].slice(0, 10)
}
