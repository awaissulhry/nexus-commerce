/**
 * Outbound v2 Carriers (O31) — carrier-list.service.ts: the label modes from the server's switches, the key ends and the
 * webhook's state beside GET /fulfillment/carriers. Pure for the words; the one query is checked against a stand-in.
 * Invented keys only.
 */
import { Prisma } from '@prisma/client'
import { aroundEach, describe, expect, it, vi } from 'vitest'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

// Every real caller runs inside a business (the workspace hook of a request, or the clock of the jobs).
aroundEach((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const findFirst = vi.fn()
const lastMessage = vi.fn(async (..._args: unknown[]): Promise<unknown> => null)
vi.mock('../../db.js', () => ({ default: { trackingEvent: { findFirst: (...args: unknown[]) => findFirst(...args) }, webhookEvent: { findFirst: (...args: unknown[]) => lastMessage(...args) } } }))

const { carrierListExtras, carrierListExtrasFrom } = await import('./carrier-list.service.js')

// A stand-in envelope: "v1:" + the plain text in base64 (the real one is AES-GCM; isEncrypted only checks the shape).
const sealed = (plain: string) => `v1:${Buffer.from(plain).toString('base64')}`
const open = (envelope: string) => Buffer.from(envelope.slice(3), 'base64').toString()

vi.mock('../../lib/crypto.js', () => ({
  isEncrypted: (value: unknown) => typeof value === 'string' && value.startsWith('v1:'),
  decryptSecret: (envelope: string) => open(envelope),
}))

const sendcloud = (over: Partial<{ credentialsEncrypted: string | null; webhookSecret: string | null }> = {}) => ({
  code: 'SENDCLOUD',
  credentialsEncrypted: sealed(JSON.stringify({ publicKey: 'test-public-3F9A', privateKey: 'test-private-never-shown', integrationId: 418820 })),
  webhookSecret: null,
  ...over,
})

describe('carrierListExtrasFrom', () => {
  it('reads the label modes from the switches the purchase reads', () => {
    expect(carrierListExtrasFrom([], null, {}).modes).toEqual({ SENDCLOUD: 'dry-run', AMAZON_BUY_SHIPPING: 'off' })
    expect(carrierListExtrasFrom([], null, { NEXUS_ENABLE_SENDCLOUD_REAL: 'true' }).modes.SENDCLOUD).toBe('test')
    expect(carrierListExtrasFrom([], null, { NEXUS_ENABLE_SENDCLOUD_REAL: 'true', NEXUS_SENDCLOUD_ENV: 'production' }).modes.SENDCLOUD).toBe('live')
    // The environment alone buys nothing: without the real switch it stays a dry run.
    expect(carrierListExtrasFrom([], null, { NEXUS_SENDCLOUD_ENV: 'production' }).modes.SENDCLOUD).toBe('dry-run')
    expect(carrierListExtrasFrom([], null, { NEXUS_ENABLE_AMAZON_BUY_SHIPPING: 'true' }).modes.AMAZON_BUY_SHIPPING).toBe('live')
    // Any other word is off, as the purchase reads it.
    expect(carrierListExtrasFrom([], null, { NEXUS_ENABLE_AMAZON_BUY_SHIPPING: 'false' }).modes.AMAZON_BUY_SHIPPING).toBe('off')
    expect(carrierListExtrasFrom([], null, { NEXUS_ENABLE_AMAZON_BUY_SHIPPING: '1' }).modes.AMAZON_BUY_SHIPPING).toBe('off')
  })

  it('shows only the end of the public key and the integration id, never the private key', () => {
    const extras = carrierListExtrasFrom([sendcloud()], null, {})
    expect(extras.keys.SENDCLOUD).toEqual({ publicKeyEnd: '3F9A', integrationId: 418820 })
    expect(JSON.stringify(extras)).not.toContain('test-private')
    expect(JSON.stringify(extras)).not.toContain('test-public')
  })

  it('has no keys when Sendcloud has none or they cannot be read', () => {
    expect(carrierListExtrasFrom([], null, {}).keys.SENDCLOUD).toBeNull()
    expect(carrierListExtrasFrom([sendcloud({ credentialsEncrypted: null })], null, {}).keys.SENDCLOUD).toBeNull()
    const broken = carrierListExtrasFrom([sendcloud()], null, {}, () => { throw new Error('no key') })
    expect(broken.keys.SENDCLOUD).toBeNull()
    // No integration id stored: the key end alone.
    const noId = sendcloud({ credentialsEncrypted: sealed(JSON.stringify({ publicKey: 'abcd1234' })) })
    expect(carrierListExtrasFrom([noId], null, {}).keys.SENDCLOUD).toEqual({ publicKeyEnd: '1234', integrationId: null })
  })

  it('says where the webhook secret comes from: rotated in Nexus first, then the server, else none', () => {
    const rotated = carrierListExtrasFrom([sendcloud({ webhookSecret: sealed('test-secret-a91c') })], null, { NEXUS_SENDCLOUD_WEBHOOK_SECRET: 'x' })
    expect(rotated.webhook).toMatchObject({ secret: 'nexus', secretEnd: 'a91c' })
    expect(JSON.stringify(rotated)).not.toContain('test-secret')
    expect(carrierListExtrasFrom([sendcloud()], null, { NEXUS_SENDCLOUD_WEBHOOK_SECRET: 'x' }).webhook).toMatchObject({ secret: 'server', secretEnd: null })
    // The secret of the server belongs to the first business. Another one has the secret key of its own Sendcloud keys, or nothing.
    expect(carrierListExtrasFrom([sendcloud()], null, { NEXUS_SENDCLOUD_WEBHOOK_SECRET: 'x' }, undefined, false).webhook).toMatchObject({ secret: 'key', secretEnd: null })
    expect(carrierListExtrasFrom([sendcloud()], null, {}).webhook).toMatchObject({ secret: 'key', secretEnd: null })
    expect(carrierListExtrasFrom([sendcloud({ credentialsEncrypted: null })], null, {}).webhook).toMatchObject({ secret: 'none', secretEnd: null })
  })

  it('names the last status update Sendcloud sent, or none', () => {
    const at = new Date('2026-12-10T09:31:00Z')
    expect(carrierListExtrasFrom([], { createdAt: at, description: 'Parcel en route', code: 'IN_TRANSIT' }, {}).webhook)
      .toMatchObject({ lastUpdateAt: '2026-12-10T09:31:00.000Z', lastUpdate: 'Parcel en route' })
    expect(carrierListExtrasFrom([], { createdAt: at, description: ' ', code: 'IN_TRANSIT' }, {}).webhook.lastUpdate).toBe('IN_TRANSIT')
    expect(carrierListExtrasFrom([], null, {}).webhook).toMatchObject({ lastUpdateAt: null, lastUpdate: null })
  })
})

describe('carrierListExtras', () => {
  it('reads the newest status webhook Sendcloud sent once (not the rows Nexus writes), newest received first', async () => {
    findFirst.mockResolvedValueOnce({ createdAt: new Date('2026-12-10T09:31:00Z'), description: 'Delivered', code: 'DELIVERED' })
    const extras = await carrierListExtras([sendcloud()], {})
    expect(findFirst).toHaveBeenCalledTimes(1)
    expect(findFirst.mock.calls[0]![0]).toEqual({
      where: { source: 'SENDCLOUD', carrierRawPayload: { not: Prisma.AnyNull } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, description: true, code: true },
    })
    expect(extras.webhook.lastUpdate).toBe('Delivered')
  })
  it('the newest message counts, also when Nexus knows no such parcel; it is of this business only', async () => {
    findFirst.mockResolvedValueOnce({ createdAt: new Date('2026-12-10T09:31:00Z'), description: 'Delivered', code: 'DELIVERED' })
    lastMessage.mockResolvedValueOnce({ createdAt: new Date('2026-12-11T09:31:00Z'), payload: { parcel: { id: 1, status: { message: 'On the way' } } } })
    expect((await carrierListExtras([sendcloud()], {})).webhook).toMatchObject({ lastUpdateAt: '2026-12-11T09:31:00.000Z', lastUpdate: 'On the way' })
    expect(lastMessage.mock.lastCall![0]).toMatchObject({ where: { channel: 'SENDCLOUD', eventType: 'parcel_status_changed' } })
  })
})
