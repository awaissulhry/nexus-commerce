/**
 * Messages › mail — the door for the mail provider's webhook (POST /api/webhooks/mail/resend). In this order:
 *
 *   1. the signature (Svix = Standard Webhooks) over the raw bytes. No secret → 503. Wrong → 401. Two doors: the one of the server
 *      (RESEND_WEBHOOK_SECRET), and one per business (…/resend/<business>) with the secret its mailbox got in Settings › Mail. What a
 *      business proves with its own secret counts for that business alone: its mail service can write nothing into another one
 *   2. each reading address → its business and account (`nexus_message_mailbox`, before any business is known)
 *   3. one ledger row per business, with ids only: sender, subject and words of a mail never stand in the ledger
 *   4. claimed and handled at once; when that fails the retry job does it. The provider hears 200 as soon as the row stands
 */
import prisma from '../../../../db.js'
import { legacyIngress, withIngressWorkspace } from '../../../../lib/workspace-ingress.js'
import { logger } from '../../../../utils/logger.js'
import { visitActiveWorkspaces } from '../../../../lib/workspace-sweep.js'
import { markMailBounced } from '../../../supply/supply-alert-settings.service.js'
import { claimInbound, runWithInboundClaim } from '../../../cx/ingress/claims.js'
import { digestOf, InboundDeferred, recordInbound } from '../../../cx/ingress/ledger.js'
import { verifyStandardWebhook } from '../../../cx/ingress/standard-webhooks.js'
import { handleInboundMail } from './handle-mail.js'
import { MAIL_EVENT, type MailEventPayload } from './mail-event.js'
import { ownHookSecret } from './own-box.js'
import { personOf } from './sender-check.js'

type Headers = Record<string, string | string[] | undefined>
export interface DoorAnswer { status: number; body: Record<string, unknown> }
const MAX_ADDRESSES = 50

/** Where the mail was delivered: the receivers it names, and the ones the provider saw on the envelope. */
function addressesOf(data: Record<string, unknown>): string[] {
  const all = ['received_for', 'to', 'cc', 'bcc'].flatMap((field) => (Array.isArray(data[field]) ? data[field] as unknown[] : [data[field]]))
  return [...new Set(all.flatMap((value) => (typeof value === 'string' ? [personOf(value)?.address] : [])).filter((address): address is string => !!address))].slice(0, MAX_ADDRESSES)
}

export async function receiveMail(input: { rawBody: Buffer | null | undefined; headers: Headers; /** The door of one business. */ business?: string }): Promise<DoorAnswer> {
  const { business } = input
  // An unknown or closed business has no row to see, so it answers like one without a mailbox.
  const secret = business === undefined ? process.env.RESEND_WEBHOOK_SECRET?.trim() : await withIngressWorkspace(business, () => ownHookSecret()).catch(() => null)
  if (!secret) return { status: 503, body: { error: 'Incoming mail is not set up yet.', code: 'NOT_READY' } }
  const verdict = verifyStandardWebhook({ rawBody: input.rawBody, secret, headers: { id: input.headers['svix-id'], timestamp: input.headers['svix-timestamp'], signature: input.headers['svix-signature'] } })
  if (!verdict.ok) {
    // Counted, not kept: who sent it is not proven, so nothing of it is stored but its fingerprint.
    await legacyIngress(() => recordInbound({ ...MAIL_ROW, externalId: `refused:${digestOf(input.rawBody ?? '')}`, payload: {}, signatureOk: false, verifiedBy: 'none', status: 'failed', lastError: `The signature is not right: ${verdict.reason}` }))
    logger.warn('messages: a mail webhook was refused', { reason: verdict.reason })
    return { status: 401, body: { error: 'The signature is not right.' } }
  }
  let event: { type?: unknown; data?: unknown }
  try { event = JSON.parse(input.rawBody!.toString('utf8')) } catch { return { status: 400, body: { error: 'This is no JSON.' } } }
  // A mail of ours came back: the alert it was says so. Only its id is read; nothing of the mail is kept.
  if (event.type === 'email.bounced') return { status: 200, body: { received: true, used: await tellBounce(event.data, business) } }
  // The provider may tell more (sent, delivered …): not this door's work.
  if (event.type !== MAIL_EVENT.type) return { status: 200, body: { received: true, used: false } }
  const data = (event.data && typeof event.data === 'object' ? event.data : {}) as Record<string, unknown>
  const emailId = typeof data.email_id === 'string' ? data.email_id : null
  if (!emailId) return { status: 400, body: { error: 'This event names no mail.' } }

  // One account per business: the same mail to two addresses of one business is one mail.
  const accounts = new Map<string, string>()
  for (const address of addressesOf(data)) {
    const hits = await legacyIngress(() => prisma.$queryRaw<{ workspaceId: string; sourceId: string }[]>`SELECT "workspaceId", "sourceId" FROM nexus_message_mailbox(${address})`)
    for (const hit of hits) if ((business === undefined || hit.workspaceId === business) && !accounts.has(hit.workspaceId)) accounts.set(hit.workspaceId, hit.sourceId)
  }
  const receivedAt = new Date().toISOString()
  if (!accounts.size) {
    await legacyIngress(() => recordInbound({ ...MAIL_ROW, externalId: verdict.webhookId, payload: { emailId, receivedAt }, signatureOk: true, verifiedBy: 'resend_svix', status: 'failed', lastError: 'No account reads the address of this mail.' }))
    logger.warn('messages: a mail came to an address no account reads', { emailId })
    return { status: 200, body: { received: true, used: false } }
  }
  for (const [workspaceId, sourceId] of accounts) {
    const stood = await withIngressWorkspace(workspaceId, () => takeIn({ emailId, sourceId, receivedAt, ...(business === undefined ? {} : { door: 'BUSINESS' as const }) }, verdict.webhookId!))
    if (!stood) return { status: 503, body: { error: 'The mail could not be written down. Send it again.' } }
  }
  return { status: 200, body: { received: true, used: true } }
}
/** No address and no business stand in a bounce: the business is the one whose alert has this id. */
async function tellBounce(data: unknown, business?: string): Promise<boolean> {
  const id = (data as { email_id?: unknown } | null)?.email_id
  if (typeof id !== 'string' || !id) return false
  if (business !== undefined) return (await withIngressWorkspace(business, () => markMailBounced(id))) > 0
  let found = 0
  await visitActiveWorkspaces(async () => { if (!found) found = await markMailBounced(id) })
  return found > 0
}
const MAIL_ROW = { channel: MAIL_EVENT.channel, eventType: MAIL_EVENT.type, rawBody: null } as const

/** Writes the row and handles it once. False only when the row does not stand: then the provider must send it again. */
async function takeIn(payload: MailEventPayload, webhookId: string): Promise<boolean> {
  const row = await recordInbound({ ...MAIL_ROW, externalId: webhookId, payload, signatureOk: true, verifiedBy: 'resend_svix' })
  if (!row.id) return false
  if (row.duplicate && row.existingStatus === 'done') return true
  try {
    const claim = await claimInbound(row.id)
    if (claim) await runWithInboundClaim(claim, (stored) => handleInboundMail(stored.payload))
  } catch (error) {
    // The claim wrote down what comes next (wait, try again, dead letter). Only the kind of error is logged.
    if (!(error instanceof InboundDeferred)) logger.warn('messages: a mail will be read again', { emailId: payload.emailId, kind: error instanceof Error ? error.name : 'unknown' })
  }
  return true
}
