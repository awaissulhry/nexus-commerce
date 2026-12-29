/**
 * Messages — the way out of a chat: which route an answer takes, whether it may be used now, and the words when it may not.
 * The page shows these words BEFORE the press; the send service asks again at the press and once more before the wire.
 *
 * Whether a route reaches a buyer at all is a switch per channel on Messages › Settings, born Off (message-ways.ts). The old lines of the
 * server (NEXUS_MESSAGES_LIVE_ROUTES and the channel's own line) count as before where nobody pressed that switch.
 */
import { amazonMessages, orderOnChannel, sellerCentral } from '@nexus/shared/channel-links'
import { ROUTE_RULES } from '@nexus/shared/message-check'
import { languageName, languageOfPlace } from '@nexus/shared/message-language'
import { ROUTE_WORDS, WAY_NAMES, type ComposerState, type MessageRoute } from '@nexus/shared/messages'
import { isAmazonFulfilledOrder } from '../fulfillment/amazon-fulfilled-order.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import { fileStoreProblem } from './file-store.js'
import { routeState, wayOf, type RouteState, type Switches } from './message-ways.js'
import { metaRefusal, metaRule } from './meta-window.js'
import { usableEmail } from './thread-store.js'

export { liveRoutes, OLD_SWITCH, routeIsLive } from './message-ways.js'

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
    case 'WHATSAPP': return 'WHATSAPP'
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
export type Held = { code: NonNullable<ComposerState['heldCode']>; words: string }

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
    case 'INSTAGRAM': case 'MESSENGER': return metaRefusal(route, input)
    // Nobody sends there from Nexus: the text is copied.
    case 'ETSY': case 'WHATSAPP': return null
  }
}

/** Why Send reaches nobody although the chat itself could be answered. */
export function offWords(route: MessageRoute, state: Pick<RouteState, 'stopped'>): string {
  const way = wayOf(route)
  return state.stopped ?? `Answers from Nexus are off for ${way === 'EMAIL' ? 'your own shop' : way ? WAY_NAMES[way] : 'this channel'}. You can switch them on in Messages › Settings.`
}

/** The chat or the order on the channel's own page; null = Nexus knows none. */
export function openOnChannel(thread: Pick<RouteThread, 'channel' | 'externalThreadId'> & { replyTo?: string | null }, order: { number: string; market: string | null } | null): { words: string; url: string } | null {
  switch (thread.channel) {
    case 'AMAZON': return { words: 'Open on Amazon', url: order ? amazonMessages(order.market ?? 'IT', order.number) : `${sellerCentral('IT')}/messaging/inbox` }
    case 'EBAY': case 'SHOPIFY': return order ? orderOnChannel({ channel: thread.channel, marketplace: order.market, number: order.number }) : null
    // Only Etsy's own chat number goes into the address: the id came in with a mail.
    case 'ETSY': return { words: 'Open on Etsy', url: `https://www.etsy.com/messages${/^\d+$/.test(thread.externalThreadId ?? '') ? `/${thread.externalThreadId}` : ''}` }
    case 'INSTAGRAM': return { words: 'Open Instagram', url: 'https://www.instagram.com/direct/inbox/' }
    case 'MESSENGER': return { words: 'Open Messenger', url: 'https://business.facebook.com/latest/inbox' }
    // The chat with this person when Meta gave their number; else WhatsApp itself.
    case 'WHATSAPP': return { words: 'Open WhatsApp', url: /^\d{5,20}$/.test(thread.replyTo ?? '') ? `https://wa.me/${thread.replyTo}` : 'https://web.whatsapp.com/' }
    default: return null
  }
}

/** Everything about the write box but the draft and the newest message. `switches` = what the page and the server say now (message-ways.ts). */
export function composerOf(input: RouteInput & { market: string | null; switches: Switches }): Omit<ComposerState, 'draft' | 'seenMessageId'> {
  const route = routeOf(input.thread)
  const rule = ROUTE_RULES[route]
  const known = input.thread.language && input.thread.language !== 'und' ? input.thread.language : null
  const language = known ?? languageOfPlace(input.market, input.order ? shipToCountryOf(input.order) : null)
  const refusal = routeRefusal(route, input)
  const copyOnly = route === 'ETSY' || route === 'WHATSAPP'
  const way = routeState(route, input.switches)
  const live = !refusal && !copyOnly && way.open
  return {
    route, way: ROUTE_WORDS[route], rule: metaRule(route, input.thread.lastInAt, input.now ?? new Date()) ?? rule.rule, max: rule.max, files: { max: rule.files.max, words: rule.files.words, held: rule.files.max === 0 ? rule.files.words : fileStoreProblem() },
    language, languageName: languageName(language), english: language === 'en', live,
    held: refusal?.words ?? (live || copyOnly ? null : offWords(route, way)), heldCode: refusal?.code ?? (live || copyOnly ? null : 'SENDING_OFF'), copyOnly,
    open: openOnChannel(input.thread, input.order ? { number: input.order.channelOrderId, market: input.market } : null),
  }
}
