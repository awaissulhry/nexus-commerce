/**
 * Products › "Read from the shop" on a real PostgreSQL, with several businesses ON as production runs: several persons at once.
 *
 * 🔴 WHAT THIS GUARDS. The check ("does it still say what the person saw?") and the save are one: a value that somebody types at the
 * same moment is never lost, a press by six at once is one change with one Undo, an Undo by four at once happens once, and another
 * business sees neither the product, nor its places, nor the Undo. A look sees nothing of a transaction that is still open.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => { const { contextualDatabase } = await import('../../lib/database-context.js'); const lazy = new Proxy({}, { get: (_t, p) => { const v = (database.client as any)[p]; return typeof v === 'function' ? v.bind(database.client) : v } }); return { default: contextualDatabase(lazy as never) } })
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(async () => null), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, readinessQueue: null, redis: null }))
const MP = 'APJ6JRA9NG5V4'
vi.mock('../live-read/index.js', async () => {
  const { readAmazonListing } = await import('../live-read/amazon.js')
  const raw = { attributes: { item_name: [{ value: 'Giacca Bosco', language_tag: 'it_IT', marketplace_id: MP }], country_of_origin: [{ value: 'AR', marketplace_id: MP }], purchasable_offer: [{ marketplace_id: MP, currency: 'EUR', our_price: [{ schedule: [{ value_with_tax: 45 }] }] }] } }
  return { readLiveListing: async (productId: string) => ({ ...await readAmazonListing({ productId, channel: 'AMAZON', marketplace: 'IT', accountId: 'ssr-acc-amazon', aliasKey: '', expectedSkus: ['SSR-A-M', 'SSR-A-L'], parentSku: 'SSR-A', marketplaceId: MP, languageTags: ['it_IT'] }, { listing: async () => ({ status: 'found', raw }), schemaProperties: async () => null }), cached: false }) }
})
const { livePlaces, readLive, takeLive, undoLive } = await import('./read-live.js')
const { saveEdits } = await import('./save-edits.js')
const { SSR, seedStudioFamilies } = await import('../../test-support/studio-sheet-families.js')
const { getStudioSheet } = await import('../pim/studio-sheet.service.js')

const OTHER = randomUUID(), who = { id: null, name: null } as never, SPOT = 'AMAZON:IT'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const look = () => inside(() => readLive(SSR.a.root, SPOT))
const press = (l: Awaited<ReturnType<typeof look>>, facts: string[]) => inside(() => takeLive(l.id, SPOT, l.lines.filter((x) => facts.includes(x.fact) && x.value !== null).map((x) => ({ fact: x.fact, productIds: x.productIds, was: x.was, value: x.value! })), l.readAt, who))
const cell = (id: string, key: string) => inside(async () => { const s = await getStudioSheet({ productId: SSR.a.root, scope: 'channel' as never, channel: 'AMAZON', market: 'IT', accountId: SSR.account.AMAZON, locale: 'it' }); return s.rows.find((r) => r.id === id)!.values[key] as any })
const type = (id: string, field: string, value: string | null, address?: unknown) => inside(() => saveEdits({ changes: [{ id, field, value, target: 'channel', ...(value === null ? { intent: 'reset' } : {}), ...(address ? { contentAddress: address, contentAcknowledged: true } : {}) }], marketplaceContexts: [{ channel: 'AMAZON', marketplace: 'IT', accountId: SSR.account.AMAZON }] } as never, { formulaCascade: false, logger: console as never }))

describe.skipIf(!concurrentDatabaseUrl())('Read from the shop, several persons at once', () => {
  beforeAll(async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    database = await concurrentDatabase({ maxConnections: 12 })
    await database.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, now())`, [OTHER])
    await inside(async () => {
      await seedStudioFamilies(db())
      await db().fieldLinkGroup.deleteMany(); await db().marketplace.updateMany({ data: { isParticipating: true } })
      await db().categorySchema.updateMany({ where: { channel: 'AMAZON' }, data: { schemaDefinition: JSON.parse(readFileSync(new URL('../pim/channel-specs/__tests__/fixtures/amazon-it-outerwear.trimmed.json', import.meta.url), 'utf8')) } })
    })
  }, 180_000)
  afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 60_000)

  it('🔴 six press the same ticks at once: one change with one Undo, the five others read that it stands there already', async () => {
    const l = await look(), answers = await Promise.all(Array.from({ length: 6 }, () => press(l, ['name', 'country_of_origin', '__price'])))
    expect(answers.map((a) => a.saved).sort((a, b) => b - a)).toEqual([5, 0, 0, 0, 0, 0])
    expect([answers.filter((a) => a.undo).length, answers.flatMap((a) => a.problems)]).toEqual([1, []])
    const undo = answers.find((a) => a.undo)!.undo!, backs = await Promise.allSettled(Array.from({ length: 4 }, () => inside(() => undoLive(undo, who))))
    expect([backs.filter((b) => b.status === 'fulfilled').map((b) => (b as PromiseFulfilledResult<unknown>).value), backs.flatMap((b) => (b.status === 'rejected' ? [b.reason.message] : []))]).toEqual([[{ back: 8, kept: 0 }], Array(3).fill('This was taken back already.')])
    expect([(await cell(SSR.a.root, 'name')).value, (await cell(SSR.a.m, 'country_of_origin')).value]).toEqual(['Roots jacket A', null])
  }, 120_000)

  it('🔴 a value typed at the same moment is never lost, whoever comes first', async () => {
    for (let round = 0; round < 8; round++) {
      const l = await look(), address = (await cell(SSR.a.root, 'name')).contentAcknowledgement?.pin?.address, typed = `Typed ${round}`
      const [taken, wrote] = await Promise.all([press(l, ['name', 'country_of_origin']), (async () => { await new Promise((r) => setTimeout(r, round * 35)); return type(SSR.a.root, 'name', typed, address).catch((error) => ({ errors: [{ error: String(error.message) }] })) })()])
      const now = (await cell(SSR.a.root, 'name')).value
      // The typist reads a refusal when the press came in between ("changed, reload"); without a refusal the typed words stand.
      expect([round, wrote.errors.length ? 'refused' : now]).toEqual([round, wrote.errors.length ? 'refused' : typed])
      if (now === typed && taken.problems.length) expect(taken.problems).toEqual([{ label: 'Title, SSR-A', words: 'It changed in Nexus while you looked. It stays.' }])
      for (const id of [SSR.a.root, SSR.a.m, SSR.a.l]) { await type(id, 'attr_country_of_origin', null); await type(id, 'name', null, address) }
    }
  }, 180_000)

  it('🔴 another business: no product, no place, no Undo', async () => {
    const l = await look(), { undo } = await press(l, ['country_of_origin'])
    expect(await inside(() => livePlaces([SSR.a.root]), OTHER)).toMatchObject({ products: [], places: [], gone: 1 })
    await expect(inside(() => readLive(SSR.a.root, SPOT), OTHER)).rejects.toThrow()
    await expect(inside(() => undoLive(undo!, who), OTHER)).rejects.toThrow('This cannot be taken back.')
    expect((await cell(SSR.a.root, 'country_of_origin')).value).toBe('AR')
  }, 60_000)
})
