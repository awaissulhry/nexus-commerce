/**
 * Messages › eBay — the Message API (REST, since November 2025): an answer inside a conversation, or a first message to the
 * buyer of an item. Through the channel gateway as an ACTION: the listing publish mode does not apply, and a call that got
 * no answer is never repeated. eBay's answer names no conversation: the next read finds it (thread-store.ts).
 * Files go as links that end after 7 days: eBay reads them from the private store.
 */
import { ebayGatewayFetch } from '../../gateway/ebay.js'
import { GatewayNoAnswer } from '../../gateway/gateway.js'
import { fileLink } from '../file-store.js'
import { failed, unsure, type ChannelAdapter, type OutgoingMessage } from './types.js'

const SEND = 'https://api.ebay.com/commerce/message/v1/send_message'

export function ebayRequest(message: OutgoingMessage): Record<string, unknown> | null {
  const where = message.externalThreadId ? { conversationId: message.externalThreadId }
    : message.to && message.externalListingId ? { otherPartyUsername: message.to, reference: { referenceType: 'LISTING', referenceId: message.externalListingId } } : null
  return where && { ...where, messageText: message.body }
}

const mediaType = (mime: string) => (mime.startsWith('image/') ? 'IMAGE' : mime === 'application/pdf' ? 'PDF' : mime === 'text/plain' ? 'TXT' : 'DOC')

export const ebayAdapter: ChannelAdapter = {
  route: 'EBAY',
  async send(message) {
    const body = ebayRequest(message)
    if (!body || !message.connectionId) return failed('NO_ADDRESS', 'Nexus does not know the eBay buyer, item or account of this chat.')
    if (message.files.length) {
      try {
        body.messageMedia = await Promise.all(message.files.map(async (file) => ({ mediaName: file.name, mediaType: mediaType(file.mime), mediaUrl: await fileLink(file.storageKey, file.mime) })))
      } catch { return failed('FILE_GONE', 'The file storage did not answer, so the files could not go with it. Nothing left.') }
    }
    try {
      const answer = await ebayGatewayFetch({ connectionId: message.connectionId, url: SEND, method: 'POST', kind: 'action', operation: 'message.sendMessage', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const text = await answer.text().catch(() => '')
      if (answer.status >= 500) return unsure(`eBay had a fault (HTTP ${answer.status}).`)
      const parsed = (() => { try { return JSON.parse(text) as { messageId?: unknown; errors?: { message?: unknown; longMessage?: unknown; errorId?: unknown }[] } } catch { return {} } })()
      if (!answer.ok) {
        const error = parsed.errors?.[0]
        return failed(error?.errorId ? `EBAY_${String(error.errorId)}` : `HTTP_${answer.status}`, String(error?.longMessage ?? error?.message ?? `HTTP ${answer.status}`).slice(0, 300))
      }
      return { outcome: 'SENT', externalMessageId: typeof parsed.messageId === 'string' ? parsed.messageId : null }
    } catch (error) {
      const words = error instanceof Error ? error.message : String(error)
      return error instanceof GatewayNoAnswer ? unsure(words) : failed('NOT_CALLED', words)
    }
  },
}
