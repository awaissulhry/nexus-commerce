/**
 * Messages › WhatsApp — one message that Meta told us of becomes a message in a chat. Runs under a claim of the inbound ledger, inline in the
 * receiver or from the retry job (cx/ingress/handlers.ts: WHATSAPP / message). Safe to run twice: Meta's number of the message is the
 * message's id. Switched off (NEXUS_ENABLE_META_MESSAGES_READ=0), a message waits up to 7 days and is then forgotten.
 */
import prisma from '../../../../db.js'
import { InboundDeferred } from '../../../cx/ingress/ledger.js'
import { threadKeys } from '../../thread-rules.js'
import { upsertIncoming } from '../../thread-store.js'
import { metaReadOn } from '../meta-read.js'
import { tidy } from '../plain-text.js'
import type { WhatsAppMessage, WhatsAppPayload } from './whatsapp-event.js'

const HOUR = 3_600_000
const KEPT_MS = 7 * 24 * HOUR

function payloadOf(raw: unknown): WhatsAppPayload {
  const row = (raw ?? {}) as Partial<WhatsAppPayload>
  const message = row.message as WhatsAppMessage | undefined
  if (typeof row.sourceId !== 'string' || !message || typeof message.id !== 'string' || typeof message.words !== 'string' || typeof message.numberId !== 'string' || !(message.phone || message.userId)) throw new Error('This row names no message and no account.')
  return { sourceId: row.sourceId, receivedAt: typeof row.receivedAt === 'string' ? row.receivedAt : new Date(0).toISOString(), message }
}

/**
 * The chat of this person with this number of ours. A person may take a user name and hide the number later: Meta's own id of them, which
 * came with the earlier messages, still finds the chat.
 */
async function chatKey(sourceId: string, message: WhatsAppMessage): Promise<string> {
  const known = message.userId ? await prisma.buyerThread.findFirst({ where: { channel: 'WHATSAPP', sourceId, externalThreadId: message.userId, threadKey: { startsWith: `wa:${sourceId}:${message.numberId}:` } }, select: { threadKey: true } }) : null
  return known?.threadKey ?? threadKeys.whatsapp(sourceId, message.numberId, message.phone ?? message.userId!)
}

export async function handleWhatsAppMessage(raw: unknown): Promise<void> {
  const { sourceId, receivedAt, message } = payloadOf(raw)
  if (!metaReadOn()) {
    if (Date.now() - new Date(receivedAt).getTime() > KEPT_MS) return
    throw new InboundDeferred('Reading Meta is switched off. This message waits.', HOUR)
  }
  const source = await prisma.messageSource.findFirst({ where: { id: sourceId, kind: 'WHATSAPP_API' }, select: { id: true, connectionId: true } })
  if (!source) throw new Error('The WhatsApp account of this message is not here any more.')
  const at = new Date(message.at)
  await upsertIncoming({
    channel: 'WHATSAPP', threadKey: await chatKey(source.id, message), externalThreadId: message.userId, externalMessageId: message.id, connectionId: source.connectionId, sourceId: source.id,
    from: message.quiet ? 'CHANNEL' : message.direction === 'OUT' ? 'US' : 'BUYER', route: 'WHATSAPP', body: tidy(message.words), at, buyerName: message.name, replyTo: message.phone, buyer: message.phone ?? message.userId,
  })
  await prisma.messageSource.updateMany({ where: { id: source.id, OR: [{ lastInAt: null }, { lastInAt: { lt: at } }] }, data: { lastInAt: at } })
  await prisma.messageSource.updateMany({ where: { id: source.id }, data: { lastReadAt: new Date(), lastReadError: null } })
}
