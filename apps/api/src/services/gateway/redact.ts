/**
 * P1.1 — what the call ledger may keep of a request or an answer (plan section 7.1 item 11: "personal
 * data and secrets removed and bodies capped").
 *
 * Secrets: any key that looks like credential material (the logger's own rule, utils/logger.ts `redact`).
 * Personal data: buyer and address fields the channels return on orders, returns and messages. A value
 * under such a key becomes "[personal]"; the structure stays, so a failure can still be read.
 * Size: 32 KB per body, then a marker with the first 32 KB (the ledger's existing cap).
 */
import { redact as redactSecrets } from '../../utils/logger.js'

const PERSONAL_KEY = /^(buyer.*|recipient.*|shipTo|shippingAddress|billingAddress|address(line\d*)?|addressLine\d*|street\d*|postalCode|zip(code)?|city|county|stateOrProvince|phone(number)?|email(address)?|buyerEmail|firstName|lastName|fullName|name|contactAddress|customer|taxIdentifier|vatNumber|primaryPhone|deliveryAddress|senderUsername|otherPartyUsername|recipientUsername|messageText|messageBody|messageMedia)$/i
/**
 * Messages with buyers (Amazon `messaging.*`, eBay `message.*` and Trading's member messages): their text key is plain
 * `text` or an XML body, and the words themselves may hold anything. Of these calls NO body is kept, only its size and the
 * channel's own error words.
 */
const MESSAGE_OPERATION = /^(messaging|message)\.|MemberMessage/i
export const keepsNoBody = (operation: string | null | undefined): boolean => MESSAGE_OPERATION.test(operation ?? '')

/** What the ledger keeps of a call about a buyer's message: sizes, and for a refusal the channel's error codes and words. */
export function messageLedgerBody(body: unknown, answer = false): unknown {
  if (body === undefined || body === null || body === '') return undefined
  const text = typeof body === 'string' ? body : JSON.stringify(body) ?? ''
  const kept: Record<string, unknown> = { __omitted: 'a message with a buyer is never kept', bytes: text.length }
  if (!answer) return kept
  try {
    const errors = (JSON.parse(text) as { errors?: unknown }).errors
    if (Array.isArray(errors)) kept.errors = errors.slice(0, 5).map((e) => ({ code: (e as Record<string, unknown>)?.code ?? (e as Record<string, unknown>)?.errorId, message: String((e as Record<string, unknown>)?.message ?? '').slice(0, 300) }))
  } catch {
    // eBay Trading answers in XML: its error sentences, nothing else.
    const words = [...text.matchAll(/<(?:LongMessage|ShortMessage)>([^<]{1,300})</g)].slice(0, 4).map((m) => ({ message: m[1] }))
    if (words.length) kept.errors = words
  }
  return kept
}
/**
 * OAuth's form-encoded bodies (`grant_type=refresh_token&refresh_token=…&client_secret=…`) and the
 * answers some token endpoints give in the same shape: the value after each credential name is masked.
 * `code` is the one-time authorisation code; the boundary keeps `postal_code=` and `country_code=` intact.
 * Meta (M1): `appsecret_proof`, the token being renewed (`fb_exchange_token`) and the one inspected (`input_token`).
 */
const FORM_SECRET = /(^|[?&\s])(access_token|refresh_token|id_token|client_secret|code|code_verifier|token|assertion|client_assertion|appsecret_proof|fb_exchange_token|input_token)=([^&\s]*)/gi
const MAX_DEPTH = 8
export const LEDGER_BODY_MAX = 32 * 1024

function stripPersonal(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) return value
  if (Array.isArray(value)) return value.map((v) => stripPersonal(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = PERSONAL_KEY.test(k) && v !== null && v !== undefined && v !== '' ? '[personal]' : stripPersonal(v, depth + 1)
  }
  return out
}

/** A body (JSON text, object, XML text) made safe for the ledger. Never throws. */
export function ledgerSafeBody(body: unknown): unknown {
  if (body === undefined || body === null || body === '') return undefined
  try {
    let value: unknown = body
    if (typeof body === 'string') {
      const trimmed = body.trim()
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try { value = JSON.parse(trimmed) } catch { value = trimmed }
      } else {
        // XML (eBay Trading) or text: mask credential elements and obvious personal elements.
        value = trimmed
          .replace(FORM_SECRET, (_m, lead: string, name: string) => `${lead}${name}=[redacted]`)
          .replace(/<(eBayAuthToken|RequesterCredentials|Password|Token)>[\s\S]*?<\/\1>/gi, '<$1>[redacted]</$1>')
          .replace(/<(Email|Phone|Name|Street1|Street2|PostalCode|CityName|StateOrProvince)>[\s\S]*?<\/\1>/gi, '<$1>[personal]</$1>')
      }
    }
    const safe = typeof value === 'string' ? value : stripPersonal(redactSecrets(value))
    const text = typeof safe === 'string' ? safe : JSON.stringify(safe)
    if (text.length <= LEDGER_BODY_MAX) return safe
    return { __truncated: true, bytes: text.length, preview: text.slice(0, LEDGER_BODY_MAX) }
  } catch {
    return { __unserialisable: true }
  }
}
