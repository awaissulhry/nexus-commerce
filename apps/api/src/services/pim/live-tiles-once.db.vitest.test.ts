/**
 * Listings speed (2026-12-24) — the live tiles read the readiness index ONCE. `lt_fp` and `lt_shown` are each named only
 * inside an EXISTS per listing, and PostgreSQL inlines such a CTE: the whole index was read again for every listing, and the
 * Listings page took 9 to 19 seconds. They are MATERIALIZED now.
 *
 * Proof: the statement as it was (the same text without the word) and the statement as it is give the same row on a real
 * PostgreSQL (PGlite), over GB and UK, a customization (alias), a listing on a destination nobody checks, a listing without an
 * account, a deleted channel state and a family without listings — with and without the "not computed" fill, a language filter
 * and a channel. Ids invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))

import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { liveSqlView, liveTileCtes } from './listing-readiness-live.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)

const DESTINATIONS = [
  { channel: 'AMAZON', market: 'IT', accountId: 'lo-a', aliasId: null },
  { channel: 'AMAZON', market: 'GB', accountId: 'lo-a', aliasId: null },
  { channel: 'EBAY', market: 'IT', accountId: 'lo-e', aliasId: null },
  { channel: 'EBAY', market: 'IT', accountId: 'lo-e', aliasId: 'lo-alias' },
] as const
const FAMILIES = [['lo-1', 'lo-1a', 'lo-1b'], ['lo-2'], ['lo-3', 'lo-3a']]

beforeAll(async () => {
  await scoped(() => prisma.channelListing.count())
  await scoped(async () => {
    for (const [id, channelType] of [['lo-a', 'AMAZON'], ['lo-e', 'EBAY']]) await prisma.channelConnection.create({ data: { id, channelType, isActive: true, externalAccountId: `seller-${id}` } as never })
    for (const [root, ...sizes] of FAMILIES) {
      await prisma.product.create({ data: { id: root, sku: root.toUpperCase(), name: root, basePrice: 10, status: 'ACTIVE', isParent: sizes.length > 0 } as never })
      for (const id of sizes) await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10, status: 'ACTIVE', parentId: root } as never })
    }
    const products = FAMILIES.flat()
    await prisma.readinessIndex.createMany({ data: products.flatMap((productId, p) => [
      { productId, coordinateKey: '[null,null,null,null]', channel: null, market: null, accountId: null, aliasId: null, language: 'it' },
      // The third family is checked on fewer destinations, in two languages.
      ...DESTINATIONS.slice(0, p > 3 ? 2 : 4).flatMap(d => ['it', ...(p % 2 ? ['de'] : [])].map(language => ({ productId, ...d, language, coordinateKey: JSON.stringify([d.channel, d.market, d.accountId, d.aliasId]) }))),
    ]).map(row => ({ ...row, label: 'x', state: 'ready', requiredFilled: 1, requiredTotal: 1, missing: [], computedAt: new Date('2026-10-01T10:00:00Z') })) as never })
    const listing = (id: string, productId: string, channel: string, marketplace: string, account: string | null, extra: Record<string, unknown> = {}) =>
      ({ id, productId, channel, marketplace, channelConnectionId: account, aliasKey: '', channelMarket: `${channel}_${marketplace}`, region: marketplace, listingStatus: 'ACTIVE', externalListingId: `X-${id}`, isPublished: true, platformAttributes: {}, quantity: 3, ...extra })
    await prisma.channelListing.createMany({ data: [
      listing('l1', 'lo-1a', 'AMAZON', 'IT', 'lo-a'), listing('l2', 'lo-1b', 'AMAZON', 'UK', 'lo-a'), listing('l3', 'lo-1a', 'EBAY', 'IT', 'lo-e', { quantity: 0 }),
      listing('l4', 'lo-1b', 'EBAY', 'IT', 'lo-e', { listingStatus: 'DRAFT', externalListingId: null, isPublished: false }),
      listing('l5', 'lo-2', 'AMAZON', 'DE', 'lo-a'), // a market nobody checks
      listing('l6', 'lo-2', 'EBAY', 'IT', null), // no account
      listing('l7', 'lo-3a', 'AMAZON', 'IT', 'lo-a', { listingStatus: 'ENDED' }), listing('l8', 'lo-3a', 'AMAZON', 'GB', 'lo-a', { listingStatus: 'ERROR' }),
    ] as never })
  })
}, 240_000)
afterAll(async () => { await state.db?.close() })

const MATERIALIZED = /\bAS MATERIALIZED \(/g
/** The statement as it was before: the same text and values, the two parts not kept. */
const before = (sql: Prisma.Sql) => Prisma.sql(sql.strings.map(part => part.replace(MATERIALIZED, 'AS (')) as unknown as TemplateStringsArray, ...(sql.values as never[]))

describe('the live tiles read the index once', () => {
  it('the two parts an EXISTS names are kept, not worked out again for each listing', async () => {
    const sql = liveTileCtes('f', true, (await scoped(() => liveSqlView({} as never, true)))!, true).strings.join('?')
    expect(sql).toMatch(/lt_fp AS MATERIALIZED \(/)
    expect(sql).toMatch(/lt_shown AS MATERIALIZED \(/)
    expect(before(liveTileCtes('f', true, (await scoped(() => liveSqlView({} as never, true)))!, true)).strings.join('?')).not.toMatch(/MATERIALIZED/)
  })

  it.each([
    ['the whole page', {}, true, null], ['without the fill', {}, false, null], ['German only', {}, true, 'de'],
    ['one channel', { channel: 'EBAY' }, true, null], ['GB reads as UK', { channel: 'AMAZON', marketplace: 'GB' }, false, 'it'],
  ] as const)('%s: the same numbers as before', async (_name, query, fill, language) => {
    const [was, now] = await scoped(async () => {
      const view = (await liveSqlView(query as never, true))!
      const statement = Prisma.sql`WITH f AS (
        SELECT COALESCE(p."parentId", p.id) AS root, r."productId" AS pid, r.channel, r.market, r."accountId" AS account, r."aliasId" AS alias
          FROM "ReadinessIndex" r JOIN "Product" p ON p.id = r."productId" ${language ? Prisma.sql`WHERE r.language = ${language}` : Prisma.empty}),
        ${liveTileCtes('f', fill, view, !!language)} SELECT * FROM lt_tiles`
      return [await prisma.$queryRaw<Array<Record<string, number>>>(before(statement)), await prisma.$queryRaw<Array<Record<string, number>>>(statement)]
    })
    expect(now).toEqual(was)
    expect(now[0].listings).toBeGreaterThan(0)
  })

  it('a listing on a market nobody checks, and one without an account, are counted apart', async () => {
    const [row] = await scoped(async () => prisma.$queryRaw<Array<Record<string, number>>>(Prisma.sql`WITH f AS (
      SELECT COALESCE(p."parentId", p.id) AS root, r."productId" AS pid, r.channel, r.market, r."accountId" AS account, r."aliasId" AS alias FROM "ReadinessIndex" r JOIN "Product" p ON p.id = r."productId"),
      ${liveTileCtes('f', true, (await liveSqlView({} as never, true))!, false)} SELECT * FROM lt_tiles`))
    expect(row).toMatchObject({ listings: 8, unmatched: 2 })
  })
})
