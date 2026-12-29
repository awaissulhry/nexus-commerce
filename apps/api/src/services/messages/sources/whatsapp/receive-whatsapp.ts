/**
 * Messages › WhatsApp — the door for Meta (routes/whatsapp-webhooks.routes.ts). In this order:
 *
 *   1. the address → its business and its row (`nexus_message_mailbox`, before any business is known). Unknown or switched off → 404, and
 *      Meta tries again later
 *   2. GET: the word a person typed at Meta is the one the page shows → the row notes that Meta knows the address
 *   3. POST: X-Hub-Signature-256 over the raw bytes, with the secret of the Meta app of THIS business. Not proven → nothing is read, only
 *      a fingerprint is kept, and the page says what to look at
 *   4. only what came for the number of THIS business (two businesses may share one Meta app: then one address hears both)
 *   5. one ledger row per message, claimed and handled at once; when that fails the retry job does it. Meta hears 200 when all rows stand.
 *      A row is emptied when its message stands in the chat, and after 7 days in any case (cx/ingress/claims.ts, archive.ts).
 */
import prisma from '../../../../db.js'
import { legacyIngress, withIngressWorkspace } from '../../../../lib/workspace-ingress.js'
import { logger } from '../../../../utils/logger.js'
import { metaVerifyTokenOk } from '../../../cx/connectors/meta/webhook-signature.js'
import { claimInbound, runWithInboundClaim } from '../../../cx/ingress/claims.js'
import { digestOf, InboundDeferred, recordInbound } from '../../../cx/ingress/ledger.js'
import { metaStoredAppId, metaWebhookSignatureCheck } from '../../../cx/token.service.js'
import { handleWhatsAppMessage } from './handle-whatsapp.js'
import { WHATSAPP_EVENT, whatsAppMessages, type WhatsAppPayload } from './whatsapp-event.js'
import { numberDigits } from './whatsapp-number.js'
import { verifyWordOf, WHATSAPP_DOOR } from './whatsapp-setup.js'

export interface DoorAnswer { status: number; body: Record<string, unknown> }
export interface Door { workspaceId: string; sourceId: string; door: string }
/** So many are handled before Meta hears the answer; the retry job takes the rest at once. */
const INLINE_MOST = 20
export const WRONG_SIGNATURE = 'Messages came in with a wrong signature, so Nexus read nothing of them. The app secret in Channels › Meta must be the one of the app where you put the address in.'

/** Only the end of it: it may be the number of somebody else. */
const anotherNumber = (number: string | null) => `A message came, but for another number${number ? ` (it ends with ${numberDigits(number).slice(-3)})` : ''}. Nexus read nothing of it. Look if your WhatsApp number stands right here.`

/** Whose door this is; null = nobody's (or it is switched off). */
export async function whatsAppDoor(door: string): Promise<Door | null> {
  if (!WHATSAPP_DOOR.test(door)) return null
  const [hit] = await legacyIngress(() => prisma.$queryRaw<{ workspaceId: string; sourceId: string }[]>`SELECT "workspaceId", "sourceId" FROM nexus_message_mailbox(${door})`)
  return hit ? { ...hit, door } : null
}

/** Meta asks once whether the address is ours. True = answer it with its own challenge. */
export async function verifyWhatsAppDoor(door: Door, word: unknown): Promise<boolean> {
  if (!metaVerifyTokenOk(word, verifyWordOf(door.door))) return false
  await withIngressWorkspace(door.workspaceId, async () => {
    const row = await prisma.messageSource.findFirst({ where: { id: door.sourceId }, select: { stepsDone: true } })
    const steps = row?.stepsDone && typeof row.stepsDone === 'object' && !Array.isArray(row.stepsDone) ? row.stepsDone : {}
    await prisma.messageSource.updateMany({ where: { id: door.sourceId }, data: { stepsDone: { ...steps, verified: new Date().toISOString() } } })
  })
  return true
}

export async function receiveWhatsApp(door: Door, rawBody: Buffer, signature: string | string[] | undefined): Promise<DoorAnswer> {
  return withIngressWorkspace(door.workspaceId, async () => {
    const source = await prisma.messageSource.findFirst({ where: { id: door.sourceId }, select: { id: true, connectionId: true, sendingAddress: true, lastInAt: true } })
    if (!source?.connectionId) return { status: 404, body: { error: 'Nobody reads this address.' } }
    const appId = await metaStoredAppId(source.connectionId).catch(() => undefined)
    const verdict = appId ? await metaWebhookSignatureCheck(source.connectionId, appId, rawBody, signature) : 'error'
    // The secret could not be read now, or Meta is not connected at this moment: Meta sends it again later.
    if (verdict !== 'match' && verdict !== 'mismatch') return { status: 503, body: { error: 'Not checked; send again.' } }
    if (verdict === 'mismatch') {
      await recordInbound({ channel: WHATSAPP_EVENT.channel, eventType: WHATSAPP_EVENT.type, externalId: `refused:${digestOf(rawBody)}`, payload: {}, rawBody: null, connectionId: source.connectionId, signatureOk: false, verifiedBy: 'none', status: 'failed', lastError: 'The signature is not right.' })
      await prisma.messageSource.updateMany({ where: { id: source.id }, data: { lastReadError: WRONG_SIGNATURE } })
      logger.warn('messages: a WhatsApp delivery was refused: wrong signature', { sourceId: source.id })
      return { status: 401, body: { error: 'The signature is not right.' } }
    }
    let body: unknown
    try { body = JSON.parse(rawBody.toString('utf8')) } catch { return { status: 400, body: { error: 'This is no JSON.' } } }
    const all = whatsAppMessages(body), ours = numberDigits(source.sendingAddress)
    // The app may serve another business too: what came for another number is not ours, and nothing of it is kept.
    const messages = all?.filter((message) => !!ours && numberDigits(message.number) === ours)
    if (all?.length && !messages?.length && !source.lastInAt) await prisma.messageSource.updateMany({ where: { id: source.id }, data: { lastReadError: anotherNumber(all[0].number) } })
    // Another object, a state of a message, a field Nexus has no use for: heard, and nothing is kept of it.
    if (!messages?.length) return { status: 200, body: { received: true, used: 0 } }
    const receivedAt = new Date().toISOString()
    let inline = INLINE_MOST
    for (const message of messages) if (!(await takeIn({ sourceId: source.id, receivedAt, message }, source.connectionId, inline-- > 0))) return { status: 503, body: { error: 'Not written down; send again.' } }
    return { status: 200, body: { received: true, used: messages.length } }
  })
}

/** Writes the row and handles it once. False only when the row does not stand: then Meta must send it again. */
async function takeIn(payload: WhatsAppPayload, connectionId: string, now: boolean): Promise<boolean> {
  const row = await recordInbound({ channel: WHATSAPP_EVENT.channel, eventType: WHATSAPP_EVENT.type, externalId: `${payload.sourceId}:${payload.message.id}`, payload, rawBody: null, connectionId, providerTimestamp: new Date(payload.message.at), signatureOk: true, verifiedBy: 'meta_hmac' })
  if (!row.id) return row.conflict === 'identity_mismatch'
  if (!now || (row.duplicate && row.existingStatus === 'done')) return true
  try {
    const claim = await claimInbound(row.id)
    if (claim) await runWithInboundClaim(claim, (stored) => handleWhatsAppMessage(stored.payload))
  } catch (error) {
    // The claim wrote down what comes next (wait, try again, dead letter). Only the kind of error is logged.
    if (!(error instanceof InboundDeferred)) logger.warn('messages: a WhatsApp message will be tried again', { sourceId: payload.sourceId, kind: error instanceof Error ? error.name : 'unknown' })
  }
  return true
}
