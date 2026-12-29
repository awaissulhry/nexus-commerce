/**
 * MCP full control 07 O15 — writing to an Amazon or eBay buyer through the marketplace's own messaging (decision OD2 =
 * A: those buyers are never e-mailed directly). Both calls go through the channel gateway (hard rule 4) on the order's
 * own seller account; each has its own switch, and while it is off nothing is sent (a dry run, said in the preview). The switch is
 * "Answers from Nexus go out" on Messages › Settings (messages/message-ways.ts); where nobody pressed it, the line below counts as before.
 *
 *   - Amazon: SP-API Messaging. Amazon allows only its own message kinds per order; Nexus maps its templates to one
 *     (address-check → confirmDeliveryDetails; delay-apology → unexpectedProblem, which Amazon offers only in America and
 *     the Far East), asks Amazon which kinds this order allows (getMessagingActionsForOrder), and sends only an allowed one.
 *     "Your order is on its way" has no kind: Amazon forbids shipping news in a message, and the question kind
 *     (confirmOrderDetails) is only for a question before shipping, which the Messages page asks.
 *     Switch: NEXUS_ENABLE_AMAZON_MESSAGING=true.
 *   - eBay: Trading AddMemberMessageAAQToPartner — a message to the buyer of the order's item, in eBay Messages.
 *     Switch: NEXUS_ENABLE_EBAY_MESSAGING=true.
 *
 * Never throws past its boundary: the outcome comes back (SENT, DRY_RUN, FAILED with the channel's words). UNKNOWN = the
 * call left and no clear answer came (a time-out, a server error): the buyer may have the message, so nobody sends it
 * again by itself.
 */

import { tryResolveConnection } from '../connection-resolver.service.js'
import { amazonSellerFetch } from '../gateway/amazon-sdk.js'
import { ebayTradingSend } from '../gateway/ebay.js'
import { GatewayNoAnswer } from '../gateway/gateway.js'
import { claudeMayWrite } from '../messages/message-ways.js'

export type MarketplaceSendOutcome = { outcome: 'SENT' | 'DRY_RUN' | 'FAILED' | 'UNKNOWN'; providerRef: string | null; error: string | null }

/** The kind Amazon has for a question about an order before it ships (the Messages page and the size check). */
export const AMAZON_QUESTION_KIND = 'confirmOrderDetails'
/** The Amazon message kind each template is sent as (Amazon allows no free kind). */
export const AMAZON_MESSAGE_KINDS: Record<string, string> = {
  'address-check': 'confirmDeliveryDetails',
}
/** Amazon offers "an unexpected problem" only in its markets in America and the Far East (its regions table, 2026). */
const PROBLEM_MARKETS = new Set(['US', 'CA', 'MX', 'BR', 'JP', 'AU', 'SG', 'IN'])

/** The kind of one template in one market, or why Amazon has none for it. */
export function amazonKindFor(template: string | undefined, market: string | null | undefined): { kind: string } | { refusal: string } {
  if (template && AMAZON_MESSAGE_KINDS[template]) return { kind: AMAZON_MESSAGE_KINDS[template] }
  if (template === 'delay-apology') {
    return PROBLEM_MARKETS.has((market ?? '').toUpperCase()) ? { kind: 'unexpectedProblem' }
      : { refusal: 'Amazon has no message for a delay in Europe: the buyer sees the new date in Your Orders. Answer in the chat when the buyer asks.' }
  }
  if (template === 'shipping-update') return { refusal: 'Amazon forbids shipping news in a message: Amazon tells the buyer itself when the parcel leaves.' }
  return { refusal: `Amazon allows only its own message kinds, so name a template (${Object.keys(AMAZON_MESSAGE_KINDS).join(', ')}); a message of your own is added below it.` }
}

export async function amazonMessagingMode(): Promise<string> {
  return await claudeMayWrite('AMAZON')
    ? 'live: Amazon delivers it through Buyer-Seller Messaging'
    : 'dry run: Amazon is not called (answers from Nexus are off for Amazon: Messages › Settings)'
}

export async function ebayMessagingMode(): Promise<string> {
  return await claudeMayWrite('EBAY')
    ? 'live: eBay delivers it to the buyer\'s eBay Messages'
    : 'dry run: eBay is not called (answers from Nexus are off for eBay: Messages › Settings)'
}

const dryRun = (): MarketplaceSendOutcome => ({ outcome: 'DRY_RUN', providerRef: null, error: null })
const failed = (error: string): MarketplaceSendOutcome => ({ outcome: 'FAILED', providerRef: null, error })
const unknown = (error: string): MarketplaceSendOutcome => ({ outcome: 'UNKNOWN', providerRef: null, error })
/** What a throw means: no answer = nobody knows; any other = nothing went out. */
const thrown = (error: unknown, called: boolean): MarketplaceSendOutcome => {
  const words = error instanceof Error ? error.message : String(error)
  return called && error instanceof GatewayNoAnswer ? unknown(words) : failed(words)
}

/**
 * One Amazon buyer message: the kind must be among the ones Amazon allows for this order now. `text` is the whole
 * message (Amazon adds its own frame).
 */
export async function sendAmazonMessage(input: { orderId: string; amazonOrderId: string; marketplaceId: string; kind: string; text: string }): Promise<MarketplaceSendOutcome> {
  if (!(await claudeMayWrite('AMAZON'))) return dryRun()
  let called = false
  try {
    const account = await tryResolveConnection({ orderId: input.orderId })
    if (!account) return failed('No Amazon seller account is linked to this order; nothing was sent.')
    const order = encodeURIComponent(input.amazonOrderId)
    const market = encodeURIComponent(input.marketplaceId)
    const actions = await amazonSellerFetch({ accountId: account.id, path: `/messaging/v1/orders/${order}?marketplaceIds=${market}`, operation: 'messaging.getMessagingActionsForOrder' })
    if (!actions.ok) return failed(`Amazon did not say which messages this order allows (HTTP ${actions.status}); nothing was sent.`)
    const listed = (await actions.json().catch(() => ({}))) as { _links?: { actions?: Array<{ name?: string; href?: string }> } }
    const allowed = (listed._links?.actions ?? []).map((a) => a.name ?? String(a.href ?? '').split('/').pop() ?? '')
    if (!allowed.includes(input.kind)) {
      return failed(`Amazon does not allow a "${input.kind}" message for this order now (it allows: ${allowed.join(', ') || 'none'}); nothing was sent.`)
    }
    called = true
    const sent = await amazonSellerFetch({
      accountId: account.id, method: 'POST', path: `/messaging/v1/orders/${order}/messages/${encodeURIComponent(input.kind)}?marketplaceIds=${market}`,
      operation: `messaging.${input.kind}`, body: { text: input.text },
    })
    if (sent.status >= 500) return unknown(`Amazon had a fault (HTTP ${sent.status}): the message may have gone out.`)
    if (!sent.ok) return failed(`Amazon refused the message (HTTP ${sent.status}): ${(await sent.text().catch(() => '')).slice(0, 300)}`)
    return { outcome: 'SENT', providerRef: sent.headers.get('x-amzn-requestid'), error: null }
  } catch (error) {
    return thrown(error, called)
  }
}

/** The language the buyer reads, as Amazon knows it ("it" of "it-IT"); null when Amazon does not say. Reads only. */
export async function amazonBuyerLanguage(input: { orderId: string; amazonOrderId: string; marketplaceId: string }): Promise<string | null> {
  if (!(await claudeMayWrite('AMAZON'))) return null
  try {
    const account = await tryResolveConnection({ orderId: input.orderId })
    if (!account) return null
    const answer = await amazonSellerFetch({ accountId: account.id, path: `/messaging/v1/orders/${encodeURIComponent(input.amazonOrderId)}/attributes?marketplaceIds=${encodeURIComponent(input.marketplaceId)}`, operation: 'messaging.getAttributes' })
    if (!answer.ok) return null
    const locale = ((await answer.json().catch(() => ({}))) as { buyer?: { locale?: unknown } }).buyer?.locale
    return typeof locale === 'string' && /^[a-z]{2}\b/i.test(locale) ? locale.slice(0, 2).toLowerCase() : null
  } catch {
    return null
  }
}

const TRADING_ENDPOINT = process.env.EBAY_SANDBOX === 'true' ? 'https://api.sandbox.ebay.com/ws/api.dll' : 'https://api.ebay.com/ws/api.dll'
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** One eBay member message to the buyer of the order's item (eBay Messages). */
export async function sendEbayMemberMessage(input: { orderId: string; itemId: string; buyerUserId: string; subject: string; body: string; siteId: string }): Promise<MarketplaceSendOutcome> {
  if (!(await claudeMayWrite('EBAY'))) return dryRun()
  let called = false
  try {
    const account = await tryResolveConnection({ orderId: input.orderId })
    if (!account) return failed('No eBay account is linked to this order; nothing was sent.')
    const { ebayAuthService } = await import('../ebay-auth.service.js')
    const token = await ebayAuthService.getValidToken(account.id)
    const request =
      '<?xml version="1.0" encoding="utf-8"?>'
      + '<AddMemberMessageAAQToPartnerRequest xmlns="urn:ebay:apis:eBLBaseComponents">'
      + `<ItemID>${xml(input.itemId)}</ItemID>`
      + '<MemberMessage>'
      + `<Subject>${xml(input.subject.slice(0, 100))}</Subject>`
      + `<Body>${xml(input.body.slice(0, 2000))}</Body>`
      + '<QuestionType>General</QuestionType>'
      + `<RecipientID>${xml(input.buyerUserId)}</RecipientID>`
      + '</MemberMessage>'
      + '</AddMemberMessageAAQToPartnerRequest>'
    called = true
    const res = await ebayTradingSend(account.id, TRADING_ENDPOINT, {
      method: 'POST',
      headers: {
        'X-EBAY-API-CALL-NAME': 'AddMemberMessageAAQToPartner',
        'X-EBAY-API-COMPATIBILITY-LEVEL': process.env.EBAY_COMPAT_LEVEL || '1193',
        'X-EBAY-API-SITEID': input.siteId,
        'X-EBAY-API-IAF-TOKEN': token,
        'Content-Type': 'text/xml',
      },
      body: request,
    })
    const text = await res.text().catch(() => '')
    if (res.status >= 500) return unknown(`eBay had a fault (HTTP ${res.status}): the message may have gone out.`)
    if (!res.ok || /<Ack>(Failure|PartialFailure)<\/Ack>/.test(text)) {
      const message = text.match(/<LongMessage>([^<]+)<\/LongMessage>/)?.[1] ?? text.match(/<ShortMessage>([^<]+)<\/ShortMessage>/)?.[1] ?? `HTTP ${res.status}`
      return failed(`eBay refused the message: ${message}`)
    }
    return { outcome: 'SENT', providerRef: text.match(/<CorrelationID>([^<]+)<\/CorrelationID>/)?.[1] ?? null, error: null }
  } catch (error) {
    return thrown(error, called)
  }
}
