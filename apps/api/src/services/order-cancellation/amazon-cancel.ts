/**
 * The seller's cancel on Amazon, for an order we ship: the "order acknowledgement" file (feed POST_ORDER_ACKNOWLEDGEMENT_DATA,
 * status Failure). The steps, the claim and the words are the same for every channel (cancel-ask.ts); here only what is
 * Amazon's own:
 *
 *   - The order is read first. Amazon takes no cancel while it still checks the payment ("Pending"), nor once it has left.
 *   - Three calls: a place for the file, the file itself, "work on it". Until the third one nothing is asked. A lost answer
 *     to the third one is "nobody knows", and it is never sent again.
 *   - Amazon answers with the number of the file only: that means it TOOK it, not that the order is cancelled. The file's
 *     result comes minutes later and is read by the job (jobs/channel-cancel-look.job.ts). Until 2026-12-24 nobody read it.
 *   - Each line is named by Amazon's own number (OrderItemId). Until 2026-12-24 a "0" stood there.
 *
 * Switch: channel-cancel.ts.
 */
import { amazonSellerFetch } from '../gateway/amazon-sdk.js'
import { decodeReportBytes } from '../amazon-flat-file-feed.service.js'
import { askedAnswer, NotAsked, refusedAnswer, type CancelDoor } from './cancel-ask.js'
import type { CancelAnswer } from './cancel-tries.js'
import type { ChannelReasonAmazon } from './cancel-reasons.js'

const NAME = 'Amazon'
const TAKES = 'that takes some minutes'
const FEEDS = '/feeds/2021-06-30'
const FEED_TYPE = 'POST_ORDER_ACKNOWLEDGEMENT_DATA'
const XML = 'text/xml; charset=UTF-8'

const escape = (text: string) => text.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!)

/** The file: this order cannot be fulfilled, line by line, with the reason. PURE. */
export function cancelFile(input: { sellerId: string; amazonOrderId: string; itemIds: readonly string[]; reason: ChannelReasonAmazon }): string {
  const items = input.itemIds.map((id) => `      <Item><AmazonOrderItemCode>${escape(id)}</AmazonOrderItemCode><CancelReason>${input.reason}</CancelReason></Item>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<AmazonEnvelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="amzn-envelope.xsd">
  <Header><DocumentVersion>1.01</DocumentVersion><MerchantIdentifier>${escape(input.sellerId)}</MerchantIdentifier></Header>
  <MessageType>OrderAcknowledgement</MessageType>
  <Message>
    <MessageID>1</MessageID>
    <OrderAcknowledgement>
      <AmazonOrderID>${escape(input.amazonOrderId)}</AmazonOrderID>
      <StatusCode>Failure</StatusCode>
${items}
    </OrderAcknowledgement>
  </Message>
</AmazonEnvelope>`
}

const tag = (xml: string, name: string): string | null => {
  const found = new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml)
  return found ? found[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim() || null : null
}
/** What Amazon's report on our one message says. Null = it does not say it clearly. PURE. */
export function readReport(xml: string): { taken: true } | { taken: false; words: string } | null {
  const errors = [...xml.matchAll(/<(?:\w+:)?Result>([\s\S]*?)<\/(?:\w+:)?Result>/g)].map((m) => m[1]).filter((r) => /^error$/i.test(tag(r, 'ResultCode') ?? ''))
  const [good, bad] = [tag(xml, 'MessagesSuccessful'), tag(xml, 'MessagesWithError')].map((n) => (n && /^\d+$/.test(n) ? Number(n) : null))
  if (errors.length || (bad ?? 0) > 0) return { taken: false, words: (errors[0] && tag(errors[0], 'ResultDescription')) || 'Amazon gave no reason' }
  return good === 1 && bad === 0 ? { taken: true } : null
}

const json = async (answer: Response): Promise<Record<string, unknown>> => { try { const body = JSON.parse(await answer.text()); return body && typeof body === 'object' ? body : {} } catch { return {} } }
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const wordsOf = (body: Record<string, unknown>, status: number): string => { const first = Array.isArray(body.errors) ? body.errors[0] as Record<string, unknown> | undefined : undefined; return text(first?.message) ?? `HTTP ${status}` }

export function amazonDoor(input: { orderId: string; amazonOrderId: string; marketplaceId: string; itemIds: readonly string[]; reason: ChannelReasonAmazon; accountId: string }): CancelDoor {
  const { orderId, amazonOrderId, marketplaceId, accountId } = input
  // An order action with its own switch, not a listing write: the listing publish mode does not apply.
  const post = (path: string, operation: string, body: unknown) => amazonSellerFetch({ accountId, method: 'POST', path: `${FEEDS}${path}`, operation, kind: 'action', idempotent: false, body })
  const get = (path: string, operation: string) => amazonSellerFetch({ accountId, path: `${FEEDS}${path}`, operation })

  const read: CancelDoor['read'] = async () => {
    const { AmazonService } = await import('../marketplaces/amazon.service.js')
    const order = await new AmazonService().fetchOrderById(amazonOrderId, accountId)
    if (!order) throw new Error('Amazon does not know this order on this account')
    const status = String(order.OrderStatus ?? '')
    if (/^cancell?ed$/i.test(status)) return { state: 'CANCELLED', ref: null }
    if (order.FulfillmentChannel === 'AFN') return { state: 'NO', words: 'Amazon ships this order, so only Amazon can cancel it' }
    if (/^(shipped|partiallyshipped|invoiceunconfirmed)$/i.test(status)) return { state: 'NO', words: 'Amazon says that this order, or a part of it, has left' }
    if (/^pending/i.test(status)) return { state: 'NO', words: 'Amazon still checks the payment of this order, and takes no cancel from a shop until that is done. Try again later' }
    return { state: 'OPEN' }
  }

  /** Amazon's report on the file; null = it could not be read, or it is not clear. */
  const report = async (documentId: string): Promise<ReturnType<typeof readReport>> => {
    const place = await get(`/documents/${encodeURIComponent(documentId)}`, 'feeds.getFeedDocument')
    const { url, compressionAlgorithm } = place.ok ? await json(place) : {}
    if (!text(url)) return null
    // gateway-exempt: pre-signed report document on Amazon's storage, not the API
    const file = await fetch(url as string, { signal: AbortSignal.timeout(20_000) })
    return file.ok ? readReport(decodeReportBytes(Buffer.from(await file.arrayBuffer()), text(compressionAlgorithm) ?? undefined)) : null
  }

  return {
    channel: 'AMAZON', name: NAME, channelReason: input.reason, takes: TAKES, waits: [], read,
    async ask() {
      if (!input.itemIds.length) return { no: 'Nexus does not know Amazon’s numbers of the lines of this order, so Amazon was not asked' }
      let documentId: string | null = null
      try {
        const { getAmazonSellerId } = await import('../../lib/amazon-sp-client.js')
        const file = cancelFile({ sellerId: await getAmazonSellerId(accountId), amazonOrderId, itemIds: input.itemIds, reason: input.reason })
        const place = await post('/documents', 'feeds.createFeedDocument', { contentType: XML })
        const body = await json(place)
        const url = text(body.url)
        documentId = text(body.feedDocumentId)
        if (!place.ok || !url || !documentId) throw new Error(wordsOf(body, place.status))
        // gateway-exempt: pre-signed feed-document upload to Amazon's storage; the feed itself goes through the gateway
        const upload = await fetch(url, { method: 'PUT', headers: { 'Content-Type': XML }, body: file, signal: AbortSignal.timeout(30_000) })
        if (!upload.ok) throw new Error(`the file could not be put down (HTTP ${upload.status})`)
      } catch (error) { throw new NotAsked(error instanceof Error ? error.message : String(error)) }

      const answer = await post('/feeds', 'feeds.createFeed', { feedType: FEED_TYPE, marketplaceIds: [marketplaceId], inputFeedDocumentId: documentId })
      const body = await json(answer)
      if (answer.status >= 500) throw new Error(`HTTP ${answer.status}`)
      if (!answer.ok) return { no: `Amazon refused the cancel: ${wordsOf(body, answer.status)}` }
      const feedId = text(body.feedId)
      if (!feedId) throw new Error('Amazon gave no number for the file')
      return { ref: feedId }
    },
    async look(feedId): Promise<CancelAnswer> {
      const asked = askedAnswer(NAME, feedId, TAKES)
      try {
        const answer = await get(`/feeds/${encodeURIComponent(feedId)}`, 'feeds.getFeed')
        if (!answer.ok) return asked
        const feed = await json(answer)
        const status = String(feed.processingStatus ?? '').toUpperCase()
        if (status === 'FATAL' || status === 'CANCELLED') return refusedAnswer(`Amazon did not work on the cancel (${status.toLowerCase()})`, feedId)
        const documentId = text(feed.resultFeedDocumentId)
        const said = status === 'DONE' && documentId ? await report(documentId) : null
        if (said?.taken === true) return { state: 'CANCELLED', ref: feedId, words: null }
        if (said?.taken === false) return refusedAnswer(`Amazon refused the cancel: ${said.words}`, feedId)
        return asked
      } catch { return asked }
    },
  }
}
