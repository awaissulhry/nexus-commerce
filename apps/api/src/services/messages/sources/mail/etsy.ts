/**
 * Messages › mail — Etsy's notice mails. Etsy lets no program read or answer its messages, so the mail is all there is: who
 * wrote, the words as far as the mail shows them, and the way to the chat on Etsy. Pure.
 *
 * The layout is not proven with real mails yet: when the words do not stand between clear signs, the whole mail is shown.
 */
import { cutQuoted } from './mail-text.js'
import { NOT_CHECKED, notUnderstood, type MailInput, type ParsedMail } from './parsed-mail.js'

export const isEtsy = (domain: string) => /(?:^|\.)etsy\.com$/.test(domain)

/** "Anna sent you a message", "New message from Anna", "Etsy Conversation with Anna" and the same in four languages. */
const WROTE: readonly RegExp[] = [
  /^(?:re:\s*)?(?:you have a )?(?:new )?(?:etsy )?(?:message|conversation|convo) (?:from|with) (.{1,80}?)(?: (?:on|about) .*)?$/iu,
  /^(.{1,80}?) (?:sent you a message|has sent you a message|messaged you|wrote (?:to )?you)\b/iu,
  /^(?:hai (?:ricevuto )?)?(?:un )?nuovo messaggio da (.{1,80})$/iu, /^(.{1,80}?) ti ha (?:inviato|mandato|scritto)\b/iu,
  /^(?:du hast eine )?neue nachricht von (.{1,80})$/iu, /^(.{1,80}?) hat dir (?:eine nachricht )?(?:gesendet|geschickt|geschrieben)\b/iu,
  /^(?:vous avez (?:reçu )?)?(?:un )?nouveau message de (.{1,80})$/iu, /^(.{1,80}?) vous a (?:envoyé|écrit)\b/iu,
  /^(?:tienes )?(?:un )?(?:nuevo mensaje|mensaje nuevo) de (.{1,80})$/iu, /^(.{1,80}?) te ha (?:enviado|escrito)\b/iu,
]
const CHAT = /etsy\.com\/(?:[a-z-]{2,5}\/)?(?:your\/)?(?:conversations|messages|convos)\/(\d{4,20})/i
const WORDS_START = /(?:wrote|says|said|message|ha scritto|messaggio|schrieb|nachricht|a écrit|escribió|mensaje)\s?:\s*$/iu
const WORDS_END = /^(?:view|read|reply|respond|open|see)\b.{0,40}$|^(?:rispondi|vedi|visualizza|leggi|antworten|nachricht (?:ansehen|lesen)|répondre|voir|lire|responder|ver|leer)\b.{0,40}$/iu
const RECEIPT = /(?:order|receipt|ordine|ricevuta|bestellung|commande|pedido)\D{0,14}(\d{8,14})(?!\d)/iu

export function parseEtsy({ mail, from, proof, plain }: MailInput): ParsedMail {
  const base = { channel: 'ETSY' as const, marketplace: null, notes: [] as string[], replyTo: null, orderNumber: null, buyerName: null }
  if (!isEtsy(from.domain) || proof === 'failed') return { ...base, kind: 'SPAM', body: plain, sender: `spam:${from.address}`, buyerName: from.name }
  const checked = proof === 'proven' ? [] : [NOT_CHECKED]
  const orderNumber = RECEIPT.exec(mail.subject)?.[1] ?? RECEIPT.exec(plain)?.[1] ?? null
  const name = WROTE.map((rule) => rule.exec(mail.subject)?.[1]?.trim()).find(Boolean) ?? null
  // Only the number is taken out of a link; the link itself is never kept or opened.
  const chat = CHAT.exec(`${mail.html ?? ''}\n${mail.text ?? ''}`)?.[1] ?? null
  if (!name && !chat) return { ...base, kind: 'SYSTEM', body: plain, sender: `notice:${from.address}`, orderNumber, notes: checked }

  const lines = plain.split('\n')
  const start = lines.findIndex((line) => WORDS_START.test(line))
  const end = lines.findIndex((line, i) => i > start && WORDS_END.test(line))
  const words = start >= 0 && end > start + 1 ? cutQuoted(lines.slice(start + 1, end).join('\n').trim()) : ''
  return { ...base, kind: 'BUYER', body: words || plain, sender: chat ? `etsy:${chat}` : `etsy:${name!.toLowerCase()}`, buyerName: name, externalThreadId: chat, orderNumber, notes: [...checked, ...(words ? [] : [notUnderstood('Etsy')])] }
}
