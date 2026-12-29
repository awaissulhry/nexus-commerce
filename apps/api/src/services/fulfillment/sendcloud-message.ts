/**
 * Sendcloud's messages about parcels: whose they are, and what is kept of them.
 *
 * Every business has a Sendcloud of its own, and all of them send to one address. A message does not say whose it is in a way that
 * can be trusted, but its signature does: each business is asked, inside itself, whether one of ITS secrets signed it. The secret
 * never leaves its business, and a stranger cannot choose one.
 *
 * What counts as a secret of a business: the one made in Nexus (Carriers › Sendcloud › Webhook), and the secret key of its Sendcloud
 * keys, because Sendcloud signs with either. The secret of the server (NEXUS_SENDCLOUD_WEBHOOK_SECRET) is the first business's, as
 * before, while that one has made none of its own.
 *
 * Two businesses can use one Sendcloud account, and then both know the secret: the parcel says whose message it is.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import prisma from '../../db.js'
import { decryptSecret, isEncrypted } from '../../lib/crypto.js'
import { LEGACY_WORKSPACE_ID } from '../../lib/workspace-context.js'
import { inEveryBusiness, withIngressWorkspace } from '../../lib/workspace-ingress.js'
import { logger } from '../../utils/logger.js'
import { writeDailyNote } from '../cx/ingress/daily-note.js'

export const SENDCLOUD_EVENT = 'parcel_status_changed'
interface Scan { parcel_status?: { id?: number; message?: string }; timestamp?: string; location?: string }
export interface SendcloudMessage {
  action?: string
  timestamp?: number
  parcel?: {
    id?: number
    tracking_number?: string | null
    tracking_url?: string | null
    expected_delivery_date?: string | null
    status?: { id?: number; message?: string }
    carrier?: { code?: string }
    parcel_status_history?: Scan[]
  }
}

/** What Nexus keeps of a message: the parcel and its way. Sendcloud also sends the buyer's name, address, e-mail and phone: none of it. */
export function keptOf(message: SendcloudMessage): SendcloudMessage {
  const p = message.parcel
  return { action: message.action, timestamp: message.timestamp, ...(p ? { parcel: {
    id: p.id, tracking_number: p.tracking_number, tracking_url: p.tracking_url, expected_delivery_date: p.expected_delivery_date,
    status: p.status && { id: p.status.id, message: p.status.message }, carrier: p.carrier && { code: p.carrier.code },
    parcel_status_history: Array.isArray(p.parcel_status_history) ? p.parcel_status_history.map((h) => ({ parcel_status: h.parcel_status && { id: h.parcel_status.id, message: h.parcel_status.message }, timestamp: h.timestamp, location: h.location })) : undefined,
  } } : {}) }
}

/** Constant time; Sendcloud sends the HMAC-SHA256 of the raw body as hex. */
export function signedWith(secret: string, raw: Buffer | string, signature: string | undefined): boolean {
  if (!signature) return false
  const ours = createHmac('sha256', secret).update(raw).digest(), theirs = Buffer.from(signature, 'hex')
  return ours.length === theirs.length && timingSafeEqual(ours, theirs)
}

function plain(value: string | null | undefined): string | null {
  if (!value) return null
  try { return isEncrypted(value) ? decryptSecret(value) : value } catch (error) {
    logger.warn('[sendcloud-webhook] a stored secret could not be read', { error: error instanceof Error ? error.message : String(error) })
    return null
  }
}
function keyOf(credentials: string | null): string | null {
  try { const key = (JSON.parse(plain(credentials) ?? '{}') as { privateKey?: unknown }).privateKey; return typeof key === 'string' && key ? key : null } catch { return null }
}

/** Runs inside the business. */
async function secretsOf(workspaceId: string): Promise<string[]> {
  const carrier = await prisma.carrier.findFirst({ where: { code: 'SENDCLOUD' }, select: { webhookSecret: true, credentialsEncrypted: true, accounts: { select: { credentialsEncrypted: true } } } })
  const made = plain(carrier?.webhookSecret) ?? (workspaceId === LEGACY_WORKSPACE_ID ? process.env.NEXUS_SENDCLOUD_WEBHOOK_SECRET || null : null)
  return [made, keyOf(carrier?.credentialsEncrypted ?? null), ...(carrier?.accounts ?? []).map((one) => keyOf(one.credentialsEncrypted))].filter((one): one is string => !!one)
}

const hasParcel = async (parcelId: string): Promise<boolean> =>
  !!(await prisma.shipment.findFirst({ where: { sendcloudParcelId: parcelId }, select: { id: true } }) ?? await prisma.return.findFirst({ where: { sendcloudParcelId: parcelId }, select: { id: true } }))

export type OwnerOfMessage = { workspaceId: string } | { refused: 'no_secret' | 'wrong_signature' | 'nobody_has_parcel' | 'two_have_parcel' }

/** Whose message this is. Throws when the database could not be read: then nobody knows, and Sendcloud must send it again. */
export async function ownerOfMessage(raw: Buffer | string, signature: string | undefined): Promise<OwnerOfMessage> {
  const asked = await inEveryBusiness(async (workspaceId) => { const secrets = await secretsOf(workspaceId); return { has: secrets.length > 0, signed: secrets.some((one) => signedWith(one, raw, signature)) } })
  if (!asked.some((one) => one.found.has)) return { refused: 'no_secret' }
  const signers = asked.filter((one) => one.found.signed).map((one) => one.workspaceId)
  if (!signers.length) return { refused: 'wrong_signature' }
  if (signers.length === 1) return { workspaceId: signers[0] }
  // One Sendcloud account in several businesses. The signature is right, so the number of the parcel can be read.
  const id = parcelIdOf(raw)
  const owners: string[] = []
  if (id) for (const workspaceId of signers) if (await withIngressWorkspace(workspaceId, () => hasParcel(id))) owners.push(workspaceId)
  if (owners.length === 1) return { workspaceId: owners[0] }
  if (!owners.length) return { refused: 'nobody_has_parcel' }
  for (const workspaceId of owners) await withIngressWorkspace(workspaceId, () => writeDailyNote({
    channel: 'SENDCLOUD', event: 'two businesses', key: 'parcel', verifiedBy: 'sendcloud_hmac',
    words: 'Two of your businesses have the same Sendcloud account and a parcel with the same number. Nothing was taken in.',
    bell: { title: 'A parcel message fits two businesses', body: 'Give each business its own integration in Sendcloud, with its own keys. Then every message says whose it is.', href: '/fulfillment/outbound/carriers?carrier=SENDCLOUD&tab=webhook' },
  }))
  return { refused: 'two_have_parcel' }
}

function parcelIdOf(raw: Buffer | string): string | null {
  try { const id = (JSON.parse(raw.toString()) as SendcloudMessage).parcel?.id; return id ? String(id) : null } catch { return null }
}

/** The newest message of this business's Sendcloud, for Carriers: also one about a parcel that Nexus does not know. */
export const lastSendcloudMessage = () => prisma.webhookEvent.findFirst({ where: { channel: 'SENDCLOUD', eventType: SENDCLOUD_EVENT }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, updatedAt: true, payload: true } })
