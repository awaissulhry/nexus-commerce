/**
 * Messages — the way out of a chat: which route an answer takes, whether it may be used now, and the words when it may not.
 * The page shows these words BEFORE the press; the send service asks again at the press and once more before the wire.
 *
 * TWO LOCKS stand before every real send of the Messages area:
 *   1. the switch the channel always had: NEXUS_ENABLE_AMAZON_MESSAGING, …_EBAY_MESSAGING, …_OUTBOUND_EMAILS (= 'true');
 *   2. NEXUS_MESSAGES_LIVE_ROUTES, a list of route names ("EBAY,EMAIL"), empty by default. The old switches may be on
 *      already for reviews and shipping mails, so without this one a release could make the new page live by itself.
 * And NEXUS_ENABLE_MESSAGES=1: without it no process would carry a queued message out. Read at each call, never cached.
 */
import { amazonMessages, orderOnChannel, sellerCentral } from '@nexus/shared/channel-links'
import { ROUTE_RULES } from '@nexus/shared/message-check'
import { languageName, languageOfPlace } from '@nexus/shared/message-language'
import { ROUTE_WORDS, type ComposerState, type MessageRoute } from '@nexus/shared/messages'
import { envEnabled } from '../../utils/env-flag.js'
import { mailsLeave } from '../email/transport.js'
import { isAmazonFulfilledOrder } from '../fulfillment/amazon-fulfilled-order.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import { fileStoreProblem } from './file-store.js'
import { usableEmail } from './thread-store.js'

export const OLD_SWITCH: Record<MessageRoute, string | null> = {
  AMAZON: 'NEXUS_ENABLE_AMAZON_MESSAGING', EBAY: 'NEXUS_ENABLE_EBAY_MESSAGING', EMAIL: 'NEXUS_ENABLE_OUTBOUND_EMAILS', AMAZON_MAIL: 'NEXUS_ENABLE_OUTBOUND_EMAILS',
  ETSY: null, INSTAGRAM: null, MESSENGER: null,
}

/** The routes named in NEXUS_MESSAGES_LIVE_ROUTES. An unknown name opens nothing. */
export function liveRoutes(): Set<string> {
  return new Set((process.env.NEXUS_MESSAGES_LIVE_ROUTES ?? '').split(',').map((name) => name.trim().toUpperCase()).filter(Boolean))
}
/** Do both locks (and the processes) let this route reach a buyer? */
export function routeIsLive(route: MessageRoute): boolean {
  const old = OLD_SWITCH[route]
  if ((route === 'EMAIL' || route === 'AMAZON_MAIL') && !mailsLeave()) return false
  return !!old && process.env[old] === 'true' && liveRoutes().has(route) && envEnabled('NEXUS_ENABLE_MESSAGES')
}

export interface RouteThread {
  channel: string
  marketplace: string | null
  replyTo: string | null
  externalThreadId: string | null
  externalListingId: string | null
  purgedAt: Date | null
  lastInAt: Date | null
  language: string | null
}
export interface RouteOrder {
  id: string
  channelOrderId: string
  marketplace: string | null
  status: string
  fulfillmentMethod: string | null
  customerEmail: string
  shippingAddress: unknown
  shippingAddressOverride?: unknown
  /** Live MCF requests: Amazon ships it. */
  activeMcf?: number
}
export interface RouteSource { sendingAddress: string | null; address: string | null; kind: string }
export interface RouteConnection { grantedScopes: string[]; authStatus: string }

/** The route an answer of this chat takes. Amazon: by mail once the buyer wrote; before that only its official question. */
export function routeOf(thread: Pick<RouteThread, 'channel' | 'replyTo' | 'lastInAt'>): MessageRoute {
  switch (thread.channel) {
    case 'AMAZON': return thread.replyTo && thread.lastInAt ? 'AMAZON_MAIL' : 'AMAZON'
    case 'EBAY': return 'EBAY'
    case 'ETSY': return 'ETSY'
    case 'INSTAGRAM': return 'INSTAGRAM'
    case 'MESSENGER': return 'MESSENGER'
    default: return 'EMAIL'
  }
}

const EBAY_MESSAGE_SCOPE = 'https://api.ebay.com/oauth/api_scope/commerce.message'
const NOT_SHIPPED = ['PENDING', 'PROCESSING', 'ON_HOLD', 'AWAITING_PAYMENT']

export interface RouteInput {
  thread: RouteThread
  order: RouteOrder | null
  source: RouteSource | null
  connection: RouteConnection | null
  /** Did the buyer opt out of e-mails? */
  optedOut?: boolean
  now?: Date
}
type Held = { code: NonNullable<ComposerState['heldCode']>; words: string }

/** Why nothing can go out on this route; null = only the locks decide. */
export function routeRefusal(route: MessageRoute, input: RouteInput): Held | null {
  const { thread, order } = input
  // Amazon's masked address stays longer than the name: while it is there, an answer goes out.
  const answerable = route === 'AMAZON_MAIL' && !!thread.replyTo
  if (thread.purgedAt && route !== 'ETSY' && !answerable) return { code: 'PURGED', words: thread.channel === 'AMAZON' ? 'The address is deleted (Amazon’s rule). Open the chat on Amazon.' : 'The address of this buyer is deleted. Open the order.' }
  switch (route) {
    case 'AMAZON':
      if (!order) return { code: 'CHANNEL_FORBIDS', words: 'Amazon lets a shop write first only about an order.' }
      if (isAmazonFulfilledOrder({ channel: 'AMAZON', fulfillmentMethod: order.fulfillmentMethod }, order.activeMcf ?? 0)) return { code: 'CHANNEL_FORBIDS', words: 'Amazon ships this order, so Amazon lets the shop only answer. You can write when the buyer writes first.' }
      if (!NOT_SHIPPED.includes(order.status)) return { code: 'CHANNEL_FORBIDS', words: 'Amazon lets a shop ask only before the parcel leaves. You can write when the buyer writes first.' }
      return null
    case 'AMAZON_MAIL':
      return input.source?.sendingAddress ? null : { code: 'NOT_CONNECTED', words: 'Nexus does not know the sending address Amazon accepts. Add it in Messages › Settings.' }
    case 'EBAY':
      if (!input.connection) return { code: 'NOT_CONNECTED', words: 'No eBay account is linked to this chat.' }
      if (input.connection.authStatus === 'needs_reauth' || input.connection.authStatus === 'revoked') return { code: 'NOT_CONNECTED', words: 'The eBay sign-in ended. Connect the account again in Settings.' }
      if (!input.connection.grantedScopes.includes(EBAY_MESSAGE_SCOPE)) return { code: 'NOT_CONNECTED', words: 'eBay did not give Nexus the right to messages yet. Connect the account again in Settings.' }
      return thread.externalThreadId || (thread.replyTo && thread.externalListingId) ? null : { code: 'NO_ADDRESS', words: 'Nexus does not know the eBay buyer or the item of this chat. Write in eBay Messages.' }
    case 'EMAIL':
      if (!usableEmail(thread.replyTo) && !usableEmail(order?.customerEmail)) return { code: 'NO_ADDRESS', words: 'There is no e-mail address of this buyer.' }
      return input.optedOut ? { code: 'OPTED_OUT', words: 'This buyer wants no mails.' } : null
    case 'ETSY': return null
    default: return { code: 'NOT_CONNECTED', words: 'Nexus cannot answer here yet. Copy the text and answer in the app.' }
  }
}

export const SENDING_OFF = 'Sending is off. Nothing goes to a buyer from this page yet.'

/** The chat or the order on the channel's own page; null = Nexus knows none. */
export function openOnChannel(thread: Pick<RouteThread, 'channel' | 'externalThreadId'>, order: { number: string; market: string | null } | null): { words: string; url: string } | null {
  switch (thread.channel) {
    case 'AMAZON': return { words: 'Open on Amazon', url: order ? amazonMessages(order.market ?? 'IT', order.number) : `${sellerCentral('IT')}/messaging/inbox` }
    case 'EBAY': case 'SHOPIFY': return order ? orderOnChannel({ channel: thread.channel, marketplace: order.market, number: order.number }) : null
    // Only Etsy's own chat number goes into the address: the id came in with a mail.
    case 'ETSY': return { words: 'Open on Etsy', url: `https://www.etsy.com/messages${/^\d+$/.test(thread.externalThreadId ?? '') ? `/${thread.externalThreadId}` : ''}` }
    case 'INSTAGRAM': return { words: 'Open Instagram', url: 'https://www.instagram.com/direct/inbox/' }
    case 'MESSENGER': return { words: 'Open Messenger', url: 'https://business.facebook.com/latest/inbox' }
    default: return null
  }
}

/** Everything about the write box but the draft and the newest message. */
export function composerOf(input: RouteInput & { market: string | null }): Omit<ComposerState, 'draft' | 'seenMessageId'> {
  const route = routeOf(input.thread)
  const rule = ROUTE_RULES[route]
  const known = input.thread.language && input.thread.language !== 'und' ? input.thread.language : null
  const language = known ?? languageOfPlace(input.market, input.order ? shipToCountryOf(input.order) : null)
  const refusal = routeRefusal(route, input)
  const copyOnly = route === 'ETSY'
  const live = !refusal && !copyOnly && routeIsLive(route)
  return {
    route, way: ROUTE_WORDS[route], rule: rule.rule, max: rule.max, files: { max: rule.files.max, words: rule.files.words, held: rule.files.max === 0 ? rule.files.words : fileStoreProblem() },
    language, languageName: languageName(language), english: language === 'en', live,
    held: refusal?.words ?? (live || copyOnly ? null : SENDING_OFF), heldCode: refusal?.code ?? (live || copyOnly ? null : 'SENDING_OFF'), copyOnly,
    open: openOnChannel(input.thread, input.order ? { number: input.order.channelOrderId, market: input.market } : null),
  }
}
