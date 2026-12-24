/**
 * Outbound v2 — Carriers (board O31Carriers): what GET /fulfillment/carriers says beside its rows, so the Carriers page
 * shows real readings instead of the board's sample words.
 *
 *   modes     whether a label is really bought, from the switches the label purchase itself reads:
 *             Sendcloud 'live' (NEXUS_ENABLE_SENDCLOUD_REAL=true and NEXUS_SENDCLOUD_ENV=production), 'test' (real calls to
 *             a non-production Sendcloud environment) or 'dry-run' (no Sendcloud call at all); Amazon Buy Shipping 'live'
 *             (NEXUS_ENABLE_AMAZON_BUY_SHIPPING set) or 'off'
 *   keys      Sendcloud's public key (its last 4 characters only) and integration id, read from the stored credentials
 *   webhook   the address to give Sendcloud, where its signing secret comes from ('nexus' = made in Nexus, its last 4
 *             characters; 'server' = NEXUS_SENDCLOUD_WEBHOOK_SECRET, only for the first business; 'key' = only the secret key of
 *             the Sendcloud keys, which Sendcloud signs with when no other one is set; 'none' = messages are refused) and the
 *             last message Sendcloud sent (sendcloud-message.ts; before 24 December 2026 the newest SENDCLOUD tracking event)
 *
 * Never a secret: the private key is not read out, and of the public key and the webhook secret only the last 4
 * characters leave the server. Two queries (the newest message, the newest Sendcloud scan), the rest from the rows already read.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { decryptSecret, isEncrypted } from '../../lib/crypto.js'
import { LEGACY_WORKSPACE_ID, workspaceIdForQuery } from '../../lib/workspace-context.js'
import { publicApiOrigin } from '../public-api-origin.js'
import { lastSendcloudMessage, type SendcloudMessage } from './sendcloud-message.js'

export type SendcloudMode = 'live' | 'test' | 'dry-run'
export type BuyShippingMode = 'live' | 'off'

export interface CarrierListExtras {
  modes: { SENDCLOUD: SendcloudMode; AMAZON_BUY_SHIPPING: BuyShippingMode }
  keys: { SENDCLOUD: { publicKeyEnd: string | null; integrationId: number | null } | null }
  webhook: { address: string | null; secret: 'nexus' | 'server' | 'key' | 'none'; secretEnd: string | null; lastUpdateAt: string | null; lastUpdate: string | null }
}

export interface CarrierSecrets {
  code: string
  credentialsEncrypted: string | null
  webhookSecret: string | null
}

export interface LastSendcloudEvent {
  createdAt: Date
  description: string | null
  code: string
}

type Env = Record<string, string | undefined>

/** The last 4 characters of a value, or null when there is none. */
const lastFour = (value: unknown): string | null => (typeof value === 'string' && value.length >= 4 ? value.slice(-4) : null)

/** A stored secret in plain text (rows written before encryption keep plain text), or null when it cannot be read. */
function readSecret(value: string | null, decrypt: (envelope: string) => string): string | null {
  if (!value) return null
  try {
    return isEncrypted(value) ? decrypt(value) : value
  } catch {
    return null
  }
}

/** The whole address, so that a person can paste it; null when the server does not know its own address. */
function addressOf(): string | null {
  const here = publicApiOrigin()
  return 'error' in here ? null : `${here.origin}/api/webhooks/sendcloud`
}

/** Pure: the extras from the carrier rows, the newest Sendcloud event and the server's switches. */
export function carrierListExtrasFrom(
  carriers: readonly CarrierSecrets[],
  lastEvent: LastSendcloudEvent | null,
  env: Env,
  decrypt: (envelope: string) => string = decryptSecret,
  /** The secret of the server belongs to the first business. */
  isFirst = true,
): CarrierListExtras {
  const sendcloud = carriers.find((c) => c.code === 'SENDCLOUD') ?? null
  const real = env.NEXUS_ENABLE_SENDCLOUD_REAL === 'true'
  const credentials = (() => {
    const plain = readSecret(sendcloud?.credentialsEncrypted ?? null, decrypt)
    if (!plain) return null
    try {
      const parsed = JSON.parse(plain) as { publicKey?: unknown; integrationId?: unknown }
      const integrationId = Number(parsed.integrationId)
      return { publicKeyEnd: lastFour(parsed.publicKey), integrationId: Number.isFinite(integrationId) && integrationId > 0 ? integrationId : null }
    } catch {
      return null
    }
  })()
  const stored = readSecret(sendcloud?.webhookSecret ?? null, decrypt)
  return {
    modes: {
      SENDCLOUD: !real ? 'dry-run' : env.NEXUS_SENDCLOUD_ENV === 'production' ? 'live' : 'test',
      // The same test as amazon-buy-shipping.service.ts (ENABLED): only the word 'true' switches it on.
      AMAZON_BUY_SHIPPING: env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING === 'true' ? 'live' : 'off',
    },
    keys: { SENDCLOUD: credentials },
    webhook: {
      address: addressOf(),
      // In the order the receiver takes them (sendcloud-message.ts `secretsOf`).
      secret: stored ? 'nexus' : isFirst && env.NEXUS_SENDCLOUD_WEBHOOK_SECRET ? 'server' : credentials ? 'key' : 'none',
      secretEnd: stored ? lastFour(stored) : null,
      lastUpdateAt: lastEvent ? lastEvent.createdAt.toISOString() : null,
      lastUpdate: lastEvent ? (lastEvent.description?.trim() || lastEvent.code) : null,
    },
  }
}

/** The extras for the carriers just read. */
export async function carrierListExtras(carriers: readonly CarrierSecrets[], env: Env = process.env): Promise<CarrierListExtras> {
  const [message, scan] = await Promise.all([lastSendcloudMessage(), prisma.trackingEvent.findFirst({
    // Only Sendcloud's own messages keep the parcel they sent; the rows Nexus writes itself (label bought, label found after
    // a lost answer) have no payload. Newest received first.
    where: { source: 'SENDCLOUD', carrierRawPayload: { not: Prisma.AnyNull } },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, description: true, code: true },
  })])
  const said = (message?.payload as SendcloudMessage | null)?.parcel?.status?.message
  const last = message && (!scan || message.createdAt >= scan.createdAt) ? { createdAt: message.createdAt, description: said ?? null, code: 'A message about a parcel' } : scan
  const id = workspaceIdForQuery()
  return carrierListExtrasFrom(carriers, last as LastSendcloudEvent | null, env, decryptSecret, !id || id === LEGACY_WORKSPACE_ID)
}
