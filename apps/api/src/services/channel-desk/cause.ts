/**
 * Why a change did not reach a channel, or why the channel is not content with a listing: one cause for many products, so the
 * Channels page can show one line and one button for all of them.
 *
 * `causeOf` reads only what is stored: the code, the words and the fields that came with them. What it cannot name becomes a
 * cause of its own with the channel's words, never a guess. `causeWords` says it in plain words, for a number of products.
 */
import { createHash } from 'node:crypto'
import { conceptForChannelField } from '@nexus/shared/attribute-concepts'
import type { AttributeChannel } from '@nexus/shared/attributes'
import { placeName } from '@nexus/shared/listing-readiness'

export type CauseKind = 'MISSING' | 'LIMIT' | 'NO_ANSWER' | 'BUSY' | 'OTHER_PRODUCT' | 'GONE' | 'PRICE_BOUNDS' | 'NO_ACCOUNT' | 'SIGN_IN' | 'REFUSED'
export interface CauseInput {
  channel: string
  market: string | null
  code: string | null
  message: string | null
  /** The fields that the channel named. */
  fields?: readonly string[]
}
export interface Cause {
  /** The same for every product with this fault on one account. */
  key: string
  kind: CauseKind
  /** MISSING: the field as the channel names it. */
  field: string | null
  market: string | null
  /** Sending the same value again can help. */
  again: boolean
  /** Red: buyers see a wrong or no value and a person must act. Amber: it can still go out. */
  tone: 'danger' | 'warning'
}

const CHANNEL_NAMES: Record<string, string> = { SENDCLOUD: 'Sendcloud', AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce', AMAZON_ADS: 'Amazon Ads', GOOGLE: 'Google', META: 'Meta' }
export const channelName = (channel: string): string => CHANNEL_NAMES[channel] ?? channel

const MISSING_CODES = new Set(['AMAZON:90220', 'EBAY:21919303', 'EBAY:21916519'])
const MISSING_WORDS = /\b(is|are) (required|missing)|required but|must be (provided|filled)|missing (a )?required|obbligatori[oa]|\bmanca\b|erforderlich|\bfehlt\b|obligatoire|\bmanquant|obligatori[oa]|\bfalta\b/i
const LIMIT_WORDS = /selling limit|reached the (amount|number|maximum|limit)|(items|amount) you can list|limite di vendita|verkaufslimit|limite de vente|límite de venta/i
const NO_ANSWER_CODES = new Set(['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE', 'TIMEOUT', 'NETWORK', 'NO_ANSWER'])
const NO_ANSWER_WORDS = /did not answer|no answer|timed?[ -]?out|socket hang up|fetch failed|network error|service unavailable|bad gateway|gateway timeout|internal server error|\b(http|status|error|code)[ :=]*50[0234]\b/i
const BUSY_WORDS = /rate.?limit|too many requests|throttl|quota ?exceeded|\b(http|status|error|code)[ :=]*429\b/i
const GONE_WORDS = /(listing|item|auction|annuncio|inserzione|angebot).{0,40}(has )?(ended|closed|been deleted|no longer|not found|does not exist|scadut|terminat|beendet)/i
const SIGN_IN_WORDS = /sign-?in|re-?auth|unauthori[sz]ed|invalid (access )?token|token (has )?expired/i

const quoted = (message: string): string | null => /['"“«]([^'"”»]{2,60})['"”»]/.exec(message)?.[1] ?? null
/** The words without their numbers, ids and names: two products with the same fault read the same. */
const skeleton = (message: string): string => message.toLowerCase().replace(/['"“«][^'"”»]*['"”»]/g, '…').replace(/\b[a-z]*\d[\w-]*\b/g, '#').replace(/\s+/g, ' ').trim()

export function causeOf(input: CauseInput): Cause {
  const code = (input.code ?? '').trim()
  const message = (input.message ?? '').trim()
  const market = input.market && input.market !== 'GLOBAL' ? input.market : null
  const make = (kind: CauseKind, rest: Partial<Cause> & { of?: string } = {}): Cause => {
    const { of = '', ...own } = rest
    return { key: [kind, of].filter(Boolean).join(':'), kind, field: null, market: null, again: false, tone: 'danger', ...own }
  }
  if (code === 'AUTH_REQUIRED' || /^(AUTH_|TOKEN_)/.test(code)) return make('SIGN_IN')
  if (code === 'PRICE_OUT_OF_BOUNDS') return make('PRICE_BOUNDS')
  if (code === 'NO_CONNECTION' || code === 'NO_DESTINATION_ACCOUNT') return make('NO_ACCOUNT')
  if (MISSING_CODES.has(`${input.channel}:${code}`) || MISSING_WORDS.test(message)) {
    const field = input.fields?.[0] ?? quoted(message)
    if (field) return make('MISSING', { of: `${market ?? ''}:${field.toLowerCase()}`, field, market })
  }
  if (LIMIT_WORDS.test(message)) return make('LIMIT')
  if (BUSY_WORDS.test(message) || /RATE_LIMIT/.test(code)) return make('BUSY', { again: true, tone: 'warning' })
  if (NO_ANSWER_CODES.has(code) || NO_ANSWER_WORDS.test(message)) return make('NO_ANSWER', { again: true, tone: 'warning' })
  if (input.channel === 'AMAZON' && (code === '8541' || code === '8542')) return make('OTHER_PRODUCT')
  if (GONE_WORDS.test(message)) return make('GONE')
  if (SIGN_IN_WORDS.test(message)) return make('SIGN_IN')
  return make('REFUSED', { of: createHash('md5').update(`${code}|${skeleton(message)}`).digest('hex').slice(0, 12) })
}

/** The channel's field as the product sheet calls it: "Material" for "Materiale", "Fabric type" for "fabric_type". */
export function fieldWords(channel: string, field: string): string {
  // Amazon's sheet columns carry Amazon's own names; eBay names its fields in the language of the market.
  const known = channel === 'AMAZON' ? undefined : conceptForChannelField(channel as AttributeChannel, field, field)
  if (known?.label) return known.label
  const plain = field.replace(/[_.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

export interface CauseCount {
  products: number
  /** Changes that did not arrive (a product can have a price and a stock number that failed). */
  changes: number
  /** The changes by what they carry. */
  kinds: { price: number; stock: number; other: number }
  /** Every one of them was stopped by Nexus before it was sent. */
  stoppedHere: boolean
  /** MISSING: products with a value that Nexus can suggest. */
  suggested?: number
  /** NO_ANSWER: since when the channel answers again; null = it does not yet, undefined = not known. */
  answersSince?: string | null
}

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`
const what = (c: CauseCount): string => (c.changes === c.kinds.price ? many(c.changes, 'new price') : c.changes === c.kinds.stock ? many(c.changes, 'stock number') : many(c.changes, 'change'))

/** The title of the group, and one sentence: what it means and what helps. The channel's own words are shown below them. */
export function causeWords(cause: Cause, channel: string, count: CauseCount): { title: string; why: string } {
  const name = channelName(channel)
  const products = many(count.products, 'product')
  const has = count.products === 1 ? 'has' : 'have'
  const were = count.changes === 1 ? 'was' : 'were'
  switch (cause.kind) {
    case 'MISSING': {
      const suggested = count.suggested ?? 0
      const help = suggested === 0 ? '' : suggested >= count.products ? ` Nexus has a suggestion for ${count.products === 1 ? 'it' : `all ${count.products}`}.` : ` Nexus has a suggestion for ${suggested} of ${count.products}.`
      return {
        title: `${products} ${has} no “${fieldWords(channel, cause.field!)}” for ${placeName(channel, cause.market)}`,
        why: `${count.stoppedHere ? `Nexus stopped ${count.products === 1 ? 'it' : 'them'} before sending.` : `${name} asks for it.`}${help}`,
      }
    }
    case 'LIMIT': return { title: `${what(count)} refused: over your ${name} selling limit`, why: `The old values stay on ${name}. Sending again does not help before ${name} raises the limit.` }
    case 'NO_ANSWER': return {
      title: `${what(count)} did not arrive: ${name} gave no answer`,
      why: count.answersSince ? `${name} answers again, so you can send ${count.changes === 1 ? 'it' : 'them'} now.` : count.answersSince === null ? `${name} still gives no answer. Wait, then send again.` : 'You can send again.',
    }
    case 'BUSY': return { title: `${what(count)} did not arrive: too many calls to ${name}`, why: `${name} takes only so many calls in one hour. You can send again.` }
    case 'OTHER_PRODUCT': return { title: `${products} ${count.products === 1 ? 'does' : 'do'} not match the ${name} product`, why: `${name} has another brand, colour or size under this number. Sending again does not help before both say the same.` }
    case 'GONE': return { title: `${products}: the listing is not on ${name} any more`, why: `It was ended or taken away. Publish it again, or end it in Nexus too.` }
    case 'PRICE_BOUNDS': return { title: `${what(count)} stopped: outside your lowest or highest price`, why: `Nexus stopped ${count.changes === 1 ? 'it' : 'them'} before sending. The old price stays on ${name}.` }
    case 'NO_ACCOUNT': return { title: `${what(count)} ${were} not sent: no ${name} account is set`, why: 'Say on the listing which account sells it, then send again.' }
    case 'SIGN_IN': return { title: `${what(count)} ${count.changes === 1 ? 'waits' : 'wait'} for the ${name} sign-in`, why: `Sign in again. ${count.changes === 1 ? 'It goes' : 'They go'} out by ${count.changes === 1 ? 'itself' : 'themselves'} after that.` }
    default: return { title: `${count.changes > 0 ? what(count) : products} refused by ${name}`, why: 'Open them to see what to change. Sending the same again gives the same answer.' }
  }
}

/** The inner number of an account says nothing to a person: "Connection cmx81… has no credentials" is "this account has no credentials". */
export const withoutNumbers = (text: string): string => text.replace(/\b(?:Channel)?Connection [\w-]{6,}(?= (?:is|has|not)\b)/g, 'this account')

/** What a job says of itself, for a person: "manual scheduled=0 due=2 sent=0 tooEarly=1" is "Due 2, too early 1". Only zeros: "Nothing to do". */
export function jobSays(text: string): string {
  const plain = text.replace(/^manual (?=\w+=)/, '').replace(/(\w)\(s\)/g, '$1s')
  if (!/(?:^|\s)[A-Za-z][\w-]*=\S/.test(plain)) return plain
  const words = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase()
  const said = plain.split(/\s+(?=[A-Za-z][\w-]*=)/).map((part) => /^([A-Za-z][\w-]*)=(.*)$/.exec(part)).filter((m): m is RegExpExecArray => !!m && !/^(?:0|false|none|null|undefined)?$/.test(m[2])).map((m) => (m[2] === 'true' ? words(m[1]) : `${words(m[1])} ${m[2]}`)).join(', ')
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : 'Nothing to do'
}
