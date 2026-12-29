/**
 * TECH_DEBT #51 — shared transactional email transport.
 *
 * Until this commit, two services duplicated the Resend HTTP shape +
 * dryRun gate + env-var lookups: `services/email/index.ts` (O.30
 * shipment emails) and `services/return-comms/return-emails.service.ts`
 * (R6.3 return-event emails). The duplication was small enough to
 * tolerate at two callsites but blocked any third caller (alert
 * notifications, H.17 supplier discrepancy reports) from picking a
 * single implementation to follow.
 *
 * `sendEmail()` is the one provider-touching function. Template
 * services (O.30, R6.3, future ones) keep their own `render()` and
 * call `sendEmail()` to do the actual delivery.
 *
 * WHO SENDS (29 December 2026): the mail service of the business in context when an owner started one in Settings › Mail, else the
 * lines of the server as before (`mail-service.ts`). So every question here is asked for the business, and is async.
 *
 * dryRun rule of the server's lines (unchanged): unless `NEXUS_ENABLE_OUTBOUND_EMAILS=true`
 * the call returns `{ok: true, dryRun: true, provider: 'mock'}` and
 * console-logs a one-line summary. This matches the safety pattern
 * the rest of Wave 7+ uses for outbound side effects (Sendcloud,
 * tracking emails, refund publishes).
 *
 * Provider: Resend by default. The shape is generic enough that
 * swapping to Postmark / SES later is a single function rewrite —
 * the same property the original O.30 service held.
 */
import { envEnabled } from '../../utils/env-flag.js'
import { withIngressWorkspace } from '../../lib/workspace-ingress.js'
import { isHeaderSafe, keyLooksReal, lineStops, mailService, ownKeyRefused, ownRow, serverFrom, serverSends, type MailService } from './mail-service.js'

export interface EmailAttachment {
  filename: string
  content: Buffer | string
  contentType?: string
}

export interface EmailMessage {
  to: string | string[]
  subject: string
  /** Left out for a plain-text mail (an answer to an Amazon buyer: Amazon refuses anything else); then `text` is required. */
  html?: string
  /** Optional plain-text alternative. Resend renders both when present. */
  text?: string
  /** Where an answer to this mail goes, when that is not the sender. */
  replyTo?: string
  /** The provider sends one mail per key, also when the same request arrives twice. */
  idempotencyKey?: string
  /** A mail of a login, which belongs to no business: the business whose mail service sends it (`businessThatMailsFor`). */
  inBusiness?: string
  /** The sender a business asks for; `sendsAs` makes the one that can really go of it. Left out: the address of the mail service. */
  from?: string
  attachments?: EmailAttachment[]
  /** Identifier surfaced in dryRun logs (e.g. 'shipment-shipped',
   *  'return-received', 'alert-critical'). Aids debugging when
   *  outbound is disabled. */
  tag?: string
  /** Optional extra SMTP headers. Used for RFC 8058 List-Unsubscribe
   *  + List-Unsubscribe-Post so Gmail/Apple Mail show the one-click
   *  Unsubscribe button. */
  headers?: Record<string, string>
}

export interface SendResult {
  ok: boolean
  provider: 'resend' | 'mock'
  messageId?: string
  error?: string
  dryRun: boolean
  /** The provider gave no answer (network, 5xx): the mail may have gone out. Never send it again by itself. */
  noAnswer?: boolean
}

const BUYER_LINE = 'NEXUS_ENABLE_AUTO_BUYER_MAILS'
/**
 * May a mail go to a BUYER although nobody pressed for it (the parcel is on its way, the request for a review)? Born off. An owner
 * switches it on in Settings › Mail, beside the mail service and never together with it: a real key alone must not start these mails.
 * The line NEXUS_ENABLE_AUTO_BUYER_MAILS=1 counts only for a business that sends by the lines of the server and never decided on that page:
 * one with a mail service of its own starts these mails only there. =0 stops them everywhere.
 */
export async function buyerMailsByThemselves(): Promise<{ on: boolean; /** Only for parcels that came after this: what waited from before never goes out in a wave. */ since: Date | null }> {
  if (lineStops(BUYER_LINE)) return { on: false, since: null }
  const row = await ownRow()
  if (row && (row.startedAt || row.buyerMails !== null)) return { on: !!row.startedAt && row.buyerMails === true, since: row.buyerMailsAt }
  return { on: ['1', 'true'].includes(process.env[BUYER_LINE]?.trim().toLowerCase() ?? ''), since: null }
}
export const autoBuyerMailsOn = async (): Promise<boolean> => (await buyerMailsByThemselves()).on
/**
 * Can a mail leave for this business? The switch alone is not enough: without a real key every mail fails, and a page that promised it told
 * an untruth (live until 28 December 2026: the switch was on and the key a stand-in, so not one mail went). A page asks here first.
 */
export const mailsLeave = async (): Promise<boolean> => (await mailService()).leaves
/** Why no mail can leave, in words for a person; null: it can. */
export const mailsHeldWords = async (): Promise<string | null> => (await mailService()).held
/**
 * A mail that goes only when a person presses, and that had a line on the server of its own (sheets, the accountant). With a mail service
 * of its own a business needs no line: only =0 stops it. By the lines of the server it is as before: off until the line is there.
 */
export async function pressedMailsLeave(line: string): Promise<boolean> {
  const service = await mailService()
  return service.leaves && (service.owner === 'BUSINESS' ? !lineStops(line) : envEnabled(line))
}

/**
 * Where each part of a message goes, and why none of it can break the request (2026-10-07):
 *   · the subject, the sender (with its display name), the recipients and the bodies go in the JSON BODY, the fields
 *     Resend expects (`subject`, `from`, `to`, `html`, `text`), as UTF-8: "…", "€", "à" arrive as written, and Resend
 *     encodes them for the mail itself;
 *   · the HTTP request headers carry only the API key and the content type. A header value must be a ByteString (no
 *     character above 255): fetch threw "Cannot convert argument to a ByteString because the character at index 10 has
 *     a value of 8230" for a shortened placeholder key "re_…" ("Bearer " is 7 characters, "re_" 3: index 10 is its
 *     "…"). The key is checked before the call (`isHeaderSafe`);
 *   · the message's own extra headers (`msg.headers`, e.g. List-Unsubscribe) go in the JSON body too, but Resend writes
 *     them into the mail as raw header lines, which must be ASCII (RFC 5322). `mailHeaderValue` encodes any other
 *     character per RFC 2047, so the meaning is kept whole.
 */

/** A header field name as RFC 5322 allows it: printable ASCII, no colon. */
function isHeaderName(name: string): boolean {
  return /^[\x21-\x39\x3b-\x7e]+$/.test(name)
}

/** One RFC 2047 encoded-word holds at most 75 characters: "=?UTF-8?B?" + base64 + "?=", so 45 bytes of text. */
const ENCODED_WORD_BYTES = 45

/**
 * A mail header value that a raw header line can carry. Printable ASCII (with spaces) is returned as it is. A value
 * with any other character (…, €, à) becomes RFC 2047 encoded-words (`=?UTF-8?B?…?=`, base64 of the UTF-8 bytes, a
 * character never split between two words, the words separated by a space, which a decoder drops), so every mail
 * client shows the value exactly as written. A line break would start a new header line: it is unfolded to one space.
 */
export function mailHeaderValue(value: string): string {
  const unfolded = value.replace(/[\t ]*(?:\r\n|\r|\n)[\t ]*/g, ' ')
  if (/^[\x20-\x7e\t]*$/.test(unfolded)) return unfolded
  const words: string[] = []
  let chunk = ''
  for (const ch of unfolded) {
    if (chunk && Buffer.byteLength(chunk + ch, 'utf8') > ENCODED_WORD_BYTES) {
      words.push(chunk)
      chunk = ''
    }
    chunk += ch
  }
  if (chunk) words.push(chunk)
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join(' ')
}

/** The message's extra headers, ready for Resend; a name no header can have is a refusal (named), never dropped. */
function mailHeaders(headers: Record<string, string>): { headers: Record<string, string> } | { error: string } {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (!isHeaderName(name)) return { error: `the e-mail header name ${JSON.stringify(name)} is not a valid header name (printable ASCII, no colon)` }
    out[name] = mailHeaderValue(String(value ?? ''))
  }
  return { headers: out }
}

const addressIn = (from: string): string => /<([^<>\s]+)>/.exec(from)?.[1] ?? from.trim()
const nameIn = (from: string): string => (/^\s*"?([^"<]*?)"?\s*</.exec(from)?.[1] ?? '').trim()
const domainOf = (address: string): string => address.split('@')[1]?.toLowerCase() ?? ''

/**
 * Who a mail really comes from, and where an answer goes. The mail service sends only for a domain that is set up there: the one of
 * Settings › Mail, or of the server (NEXUS_EMAIL_FROM; more of them, with commas, in NEXUS_EMAIL_DOMAINS). A business that writes from
 * another address (its mailbox at a free provider) keeps its NAME in front of the known address, and answers go to its own one. Without
 * this every such mail was refused.
 */
export async function sendsAs(from?: string, replyTo?: string, by?: Pick<MailService, 'from' | 'domains'>): Promise<{ from: string; replyTo?: string }> {
  const service = by ?? await mailService()
  const base = service.from, wanted = from?.trim() || base
  if (!base || wanted === base) return { from: wanted, ...(replyTo ? { replyTo } : {}) }
  const own = addressIn(wanted)
  if (service.domains.includes(domainOf(own))) return { from: wanted, ...(replyTo ? { replyTo } : {}) }
  const name = nameIn(wanted) || nameIn(base)
  return { from: name ? `"${name}" <${addressIn(base)}>` : addressIn(base), replyTo: replyTo ?? own }
}

/** The addresses that stood in the first version as an example. The domain belongs to nobody here: no mail may ever go to it. */
const STAND_IN = /@(?:[\w-]+\.)*xavia\.it$/i
export const isStandInAddress = (address: string): boolean => STAND_IN.test(addressIn(address))

function encodeAttachment(att: EmailAttachment): {
  filename: string
  content: string
  content_type?: string
} {
  const buf = Buffer.isBuffer(att.content)
    ? att.content
    : Buffer.from(att.content, 'utf8')
  return {
    filename: att.filename,
    content: buf.toString('base64'),
    content_type: att.contentType,
  }
}

export async function sendEmail(msg: EmailMessage): Promise<SendResult> {
  const send = async (): Promise<SendResult> => {
    let service: MailService
    // Nobody knows which mail service may send: nothing leaves, and the caller hears a no, as for every other fault.
    try { service = await mailService() } catch { return { ok: false, provider: 'resend', dryRun: false, error: 'the mail service of this business could not be read' } }
    return sendBy(service, msg)
  }
  return msg.inBusiness ? withIngressWorkspace(msg.inBusiness, send) : send()
}

/** One mail by one mail service. Settings › Mail sends its test this way before the service counts for anything else. */
export async function sendBy(service: MailService, msg: EmailMessage): Promise<SendResult> {
  const { from, replyTo } = await sendsAs(msg.from, msg.replyTo, service)
  const to = (Array.isArray(msg.to) ? msg.to : [msg.to]).filter((address) => !isStandInAddress(address))
  if (!to.length) return { ok: false, provider: service.real ? 'resend' : 'mock', dryRun: !service.real, error: 'the address is an example of an older version and belongs to nobody here' }

  if (!service.real) {
    const tag = msg.tag ?? 'untagged'
    // eslint-disable-next-line no-console
    console.log(`[email:dry-run] ${tag} → ${to.join(', ')} | "${msg.subject}"`)
    return { ok: true, provider: 'mock', dryRun: true, messageId: `mock-${Date.now()}` }
  }
  const no = (error: string): SendResult => ({ ok: false, provider: 'resend', dryRun: false, error })

  if (!msg.html && !msg.text) return no('the e-mail has no text')
  let apiKey: string | null
  // Never the words of the error: what could not be opened is a secret.
  try { apiKey = await service.key() } catch { return no('the key of the mail service could not be opened (api key)') }
  if (!apiKey) return no(service.owner === 'SERVER' ? 'RESEND_API_KEY not set' : 'the mail service has no api key')
  // A key that cannot go in an HTTP header (a pasted, shortened placeholder) made fetch throw "Cannot convert
  // argument to a ByteString" on every send. Say what is wrong instead; never echo the key.
  if (!isHeaderSafe(apiKey)) return no('RESEND_API_KEY is not a real key: it holds characters an API key never has (a shortened placeholder?) — paste the full key from Resend')

  if (!from) return no('NEXUS_EMAIL_FROM is not set: the mail has no sender')

  const payload: Record<string, unknown> = {
    from,
    to,
    subject: msg.subject,
  }
  if (msg.html) payload.html = msg.html
  if (msg.text) payload.text = msg.text
  if (replyTo) payload.reply_to = replyTo
  if (msg.attachments?.length) {
    payload.attachments = msg.attachments.map(encodeAttachment)
  }
  // RV.9.5 — Resend forwards `headers` as raw SMTP headers, which is
  // how List-Unsubscribe + List-Unsubscribe-Post get to the inbox. Raw header lines are ASCII: see `mailHeaderValue`.
  if (msg.headers && Object.keys(msg.headers).length > 0) {
    const safe = mailHeaders(msg.headers)
    // (`in`, not a flag: this tsconfig is not strict, so a literal `ok` would not narrow.)
    if ('error' in safe) return { ok: false, provider: 'resend', dryRun: false, error: safe.error }
    payload.headers = safe.headers
  }

  let res: Response
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(msg.idempotencyKey && isHeaderSafe(msg.idempotencyKey) ? { 'Idempotency-Key': msg.idempotencyKey } : {}),
      },
      body: JSON.stringify(payload),
    })
  } catch (err) {
    return {
      ok: false,
      provider: 'resend',
      dryRun: false,
      error: err instanceof Error ? err.message : String(err),
      noAnswer: true,
    }
  }

  const body: any = await res.json().catch(() => null)
  if (!res.ok) {
    // Resend names a key it does not take `invalid_api_key` or `suspended_api_key` (names: its own SDK 6.51.2, read 29 December 2026).
    if (service.owner === 'BUSINESS' && (res.status === 401 || res.status === 403) && /^(?:invalid|missing|suspended)_api_key$/.test(String(body?.name ?? ''))) await ownKeyRefused()
    return {
      ok: false,
      provider: 'resend',
      dryRun: false,
      error: body?.message ?? `HTTP ${res.status}`,
      ...(res.status >= 500 ? { noAnswer: true } : {}),
    }
  }
  return {
    ok: true,
    provider: 'resend',
    dryRun: false,
    messageId: body?.id,
  }
}

/**
 * Why a mail did not go, for the person who pressed: never the raw words of the service. A sender whose domain the service does not
 * know, or a key it does not take, is nothing the person can mend by looking at the address they typed.
 */
export async function mailRefusedWords(result: SendResult, from?: string): Promise<string> {
  if (result.noAnswer) return 'The mail service gave no answer. The mail may have arrived: look before you send it again.'
  const why = result.error ?? ''
  if (/verif/i.test(why)) {
    const domain = domainOf(addressIn((await sendsAs(from)).from))
    return `The mail service does not send for ${domain ? `“${domain}”` : 'our address'} yet. This domain must be set up at the mail service first. No mail went out.`
  }
  if (/NEXUS_EMAIL_FROM/.test(why)) return 'Nexus has no sender address yet. An owner sets it up in Settings › Mail. No mail went out.'
  if (/api.?key|restricted|unauthori[sz]ed/i.test(why)) return 'The mail service did not take our key. An owner puts it right in Settings › Mail. No mail went out.'
  return 'The mail service did not take the mail. Look at the address, then try again.'
}

export const defaultFrom = serverFrom
export const __test = { isReal: serverSends, defaultFrom: serverFrom, encodeAttachment, isHeaderName, mailHeaders, keyLooksReal }
