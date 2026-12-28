import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The studio's dot says what Publish says (red dot repair, step 1a). Before the repair the dot answered "Blocked" where
 * nothing was listed, where Publish only warns, and for a variant that is not in the listing.
 *
 *   1. the four cases: a place that was never set up; a value not on eBay's list; a variant left out; a missing translation;
 *   2. the parity test: for many cases, the rows and fields the dot blocks on ARE the ones Publish's own facts block on —
 *      so the two can never drift apart again without this file going red;
 *   3. the words, the rule version that marks old rows stale, and the family a person opens.
 *
 * The real writer (`reconcileFamilyReadiness`) and Publish's real facts (`readPublicationFacts`) on one in-process
 * PostgreSQL. No channel, no network. Every name and number is invented.
 */
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => { const { formulaDatabase } = await import('../../test-support/formula-database.js'); state.db = await formulaDatabase(); return { default: state.db.client } })
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(), resolveRedisTarget: () => null }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn() }, FACE_IMAGE_ORDER_BY: [], FACE_IMAGE_SELECT: {}, pickFaceImage: () => null }))
vi.stubGlobal('fetch', vi.fn(async (url: unknown) => { throw new Error(`network refused in a gate: ${String(url)}`) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { drainPendingReadiness, markStaleReadinessRules, reconcileFamilyReadiness } from './readiness-index.service.js'
import { familyReadinessSettled } from './readiness-after-response.js'
import { READINESS_RULES_VERSION, type MissingReadinessField } from './readiness-model.js'
import { getProductReadiness } from './scope-readiness.service.js'
import { readPublicationFacts } from './studio-publication-plan.js'
import { etsyAxisUnchosen } from './studio-publication-etsy-build.js'
import { getStudioSheet } from './studio-sheet.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ACCOUNT = { EBAY: 'dot-EBAY', AMAZON: 'dot-AMAZON' } as const
type Channel = keyof typeof ACCOUNT

beforeAll(() => scoped(async () => {
  for (const [channel, code, language] of [['EBAY', 'IT', 'it'], ['EBAY', 'DE', 'de'], ['AMAZON', 'IT', 'it'], ['AMAZON', 'DE', 'de']] as const)
    await prisma.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, currency: 'EUR', region: 'EU', language, languages: [language] } as never })
  for (const channel of ['EBAY', 'AMAZON']) await prisma.channelConnection.create({ data: { id: `dot-${channel}`, externalAccountId: `dot-${channel}`, channelType: channel, isPrimary: true, isActive: true, authStatus: 'connected' } as never })
  for (const code of ['IT', 'DE']) await prisma.categorySchema.create({ data: { channel: 'EBAY', marketplace: code, productType: '100', schemaVersion: 'dot', expiresAt: new Date('2099-01-01'), schemaDefinition: { aspects: [
    { id: 'Colore', label: 'Colore', localizedName: 'Colore', englishName: 'Color', kind: 'select', options: ['Nero', 'Rosso', 'Giallo'], enumMode: 'open', required: false, variantEligible: true },
    { id: 'Stagione', label: 'Stagione', localizedName: 'Stagione', englishName: 'Season', kind: 'select', options: ['Estate', 'Inverno'], enumMode: 'strict', required: false, variantEligible: false },
    { id: 'Marca', label: 'Marca', localizedName: 'Marca', englishName: 'Brand', kind: 'text', required: true, variantEligible: false },
    { id: 'Taglia', label: 'Taglia', localizedName: 'Taglia', englishName: 'Size', kind: 'text', required: true, variantEligible: true },
  ], conditions: [{ id: '1000', label: 'Nuovo' }] } } as never })
  const text = (max?: number) => ({ type: 'array', minUniqueItems: 1, maxUniqueItems: 1, items: { type: 'object', properties: { value: { type: 'string', ...(max ? { maxLength: max } : {}) } }, required: ['value'] } })
  for (const code of ['IT', 'DE']) await prisma.categorySchema.create({ data: { channel: 'AMAZON', marketplace: code, productType: 'COAT', schemaVersion: 'dot', expiresAt: new Date('2099-01-01'), schemaDefinition: { type: 'object',
    required: ['item_name', 'fabric_type'], properties: { item_name: text(60), fabric_type: text(), color: text(),
      variation_theme: { type: 'array', items: { type: 'object', properties: { name: { type: 'string', enum: ['COLOR', 'SIZE'] } }, required: ['name'] } }, season: { type: 'array', items: { type: 'object', properties: { value: { type: 'string', enum: ['Summer', 'Winter'] } }, required: ['value'] } } } } } as never })
}), 60_000)
afterAll(async () => { await state.db?.close() })

let serial = 0
interface Seed {
  name?: string
  brand?: null
  /** The family varies by size too: each variant's own size, '' = none. */
  sizes?: Record<string, string>
  /** Rows without a listing here. */
  without?: string[]
  /** Rows with a listing that is left out of it. */
  excluded?: string[]
  listing?: Record<string, unknown>
  specifics?: (row: string) => Record<string, unknown>
  /** Amazon: the listing's own attributes. */
  amazon?: (row: string) => Record<string, unknown>
  translations?: Array<{ row?: string; language: string; name?: string; source?: string; reviewedAt?: Date | null }>
}
/** A main row and three variants (a, b, c), listed on eBay Italy with every required value, then changed by the case. */
async function family(seed: Seed = {}, at: { channel: Channel; market: string } | null = { channel: 'EBAY', market: 'IT' }) {
  const id = `dot-${++serial}`
  const rows = ['', 'a', 'b', 'c']
  const productId = (row: string) => row ? `${id}-${row}` : id
  for (const row of rows) {
    await prisma.product.create({ data: { id: productId(row), sku: productId(row).toUpperCase(), name: seed.name ?? 'Giacca prova', description: 'Descrizione', basePrice: 50, brand: seed.brand === null ? null : 'Prova', productType: 'COAT',
      ...(row ? { parentId: id } : { isParent: true, variationAxes: seed.sizes ? ['Colore', 'Taglia'] : ['Colore'] }),
      categoryAttributes: { ...(row ? { variations: { Colore: { a: 'Nero', b: 'Rosso', c: 'Giallo' }[row], ...(seed.sizes?.[row] ? { Taglia: seed.sizes[row] } : {}) } } : {}) } } as never })
  }
  for (const t of seed.translations ?? []) await prisma.productTranslation.create({ data: { productId: productId(t.row ?? ''), language: t.language, name: t.name ?? 'Text', description: 'Text', source: t.source ?? 'manual', reviewedAt: t.reviewedAt ?? null } as never })
  if (at) for (const row of rows) {
    if (seed.without?.includes(row)) continue
    await prisma.channelListing.create({ data: { id: `l-${at.channel}-${productId(row)}`, productId: productId(row), channel: at.channel, marketplace: at.market, channelMarket: `${at.channel}_${at.market}`, region: 'EU', channelConnectionId: ACCOUNT[at.channel],
      listingStatus: 'DRAFT', isPublished: false, price: 50, ...(at.channel === 'AMAZON' ? { variationTheme: 'COLOR', overrideData: seed.amazon?.(row) ?? {} } : {}), ...seed.listing,
      platformAttributes: at.channel === 'AMAZON' ? { productType: 'COAT' } : { ...(row ? {} : { categoryId: '100', conditionId: '1000' }), ...(row ? { categoryId: '100' } : {}),
        itemSpecifics: { ...(row ? { Colore: { a: 'Nero', b: 'Rosso', c: 'Giallo' }[row], Taglia: seed.sizes ? seed.sizes[row] : 'M' } : { Marca: 'Prova', Stagione: 'Estate' }), ...seed.specifics?.(row) } } } as never })
    if (seed.excluded?.includes(row)) await state.db.client.$executeRawUnsafe(`UPDATE "ChannelListing" SET "variationExcluded" = true WHERE id = 'l-${at.channel}-${productId(row)}'`)
  }
  return { id, productId }
}
const fabric = (extra: Record<string, unknown> = {}) => (row: string) => ({ fabric_type: 'Cotton', ...(row ? extra : {}) })
const dot = async (id: string, channel: Channel, market: string, locale: string) => {
  const readiness = await getProductReadiness({ productId: id, market, channel, accountId: ACCOUNT[channel], locale })
  return readiness.scopes.find(scope => scope.id === channel)!
}
const stored = (id: string, channel: Channel, market: string) => prisma.readinessIndex.findMany({ where: { channel, market, product: { OR: [{ id }, { parentId: id }] } }, orderBy: { productId: 'asc' } })

describe('the four cases (each was "blocked" before the repair)', () => {
  it('1. a place that was never set up — no category, nothing listed — is a hollow dot, not Blocked, and says what to do', () => scoped(async () => {
    const { id } = await family()
    await reconcileFamilyReadiness(id)
    const de = await dot(id, 'EBAY', 'DE', 'de')
    expect(de.state).toBe('absent')
    expect(de.verdict).toMatchObject({ summary: 'Not listed yet', headline: 'Not listed on eBay Germany yet.', show: null })
    expect(de.verdict!.details[0]).toBe('No eBay category is chosen for eBay · DE. Choose one in Categories.')
    expect((await stored(id, 'EBAY', 'DE')).map(row => row.standing)).toEqual(['notListed', 'notListed', 'notListed', 'notListed'])
  }), 60_000)

  it('1b. a real listing whose category is not chosen stays red', () => scoped(async () => {
    const { id } = await family({}, { channel: 'EBAY', market: 'DE' })
    await prisma.channelListing.updateMany({ where: { product: { OR: [{ id }, { parentId: id }] } }, data: { platformAttributes: {} } })
    await reconcileFamilyReadiness(id)
    const de = await dot(id, 'EBAY', 'DE', 'de')
    expect(de.state).toBe('blocked')
    expect(de.verdict!.summary).toContain('No eBay category is chosen for eBay · DE')
  }), 60_000)

  it('2. a value that is not on eBay\'s list is a warning, as in Publish', () => scoped(async () => {
    const { id } = await family({ specifics: row => row ? {} : { Stagione: 'Tutto l\'anno' } })
    await reconcileFamilyReadiness(id)
    const facts = await readPublicationFacts(id, { channel: 'EBAY', marketplace: 'IT', accountId: ACCOUNT.EBAY })
    expect(facts.issues.map(issue => issue.severity)).toEqual(['warning'])
    const it = await dot(id, 'EBAY', 'IT', 'it')
    expect(it.state).toBe('warn')
    expect(it.verdict).toMatchObject({ summary: 'Will publish with 1 warning', headline: 'All 4 products can go out. Read this first.' })
  }), 60_000)

  it('3. a variant left out of a started listing does not count', () => scoped(async () => {
    const { id, productId } = await family({ excluded: ['c'], specifics: row => row === 'c' ? { Taglia: '' } : {} })
    await reconcileFamilyReadiness(id)
    const it = await dot(id, 'EBAY', 'IT', 'it')
    expect(it.state).toBe('ready')
    expect(it.verdict).toMatchObject({ summary: 'Ready', headline: 'All 3 products can go out.', details: ['1 variant is not in this listing.'] })
    expect((await stored(id, 'EBAY', 'IT')).find(row => row.productId === productId('c'))).toMatchObject({ state: 'absent', standing: 'leftOut', note: 'This variant is not in this listing.' })
  }), 60_000)

  it('4. an Italian title in a German market is a warning, as in Publish', () => scoped(async () => {
    const { id } = await family({ amazon: fabric() }, { channel: 'AMAZON', market: 'DE' })
    await reconcileFamilyReadiness(id)
    const de = await dot(id, 'AMAZON', 'DE', 'de')
    expect(de.state).toBe('warn')
    expect(de.verdict!.summary).toMatch(/^Will publish with \d+ warnings?$/)
  }), 60_000)
})

/** What each side blocks on: `row:field`, in the sheet's column keys. */
async function blockers(id: string, channel: Channel, market: string, locale: string) {
  const facts = await readPublicationFacts(id, { channel, marketplace: market, accountId: ACCOUNT[channel] })
  const sheet = await getStudioSheet({ productId: id, scope: 'channel', channel, market, locale, accountId: ACCOUNT[channel] })
  const columnOf = (field: string) => {
    const at = sheet.columns.find(column => {
      const facts = column.channels?.[sheet.scope.label] as { key?: string; attribute?: string; store?: { kind: string; path?: string[] } } | undefined
      return column.key === field || facts?.key === field || facts?.attribute === field || (field === 'title' && column.key === 'name')
        || (field.startsWith('itemSpecifics.') && facts?.store?.path?.[1] === field.slice(14))
        || (field.startsWith('aspect:') && facts?.store?.path?.[0] === 'itemSpecifics' && field.slice(7) === facts.store.path[1]?.toLowerCase())
    })
    return at?.key ?? field
  }
  const publish = [...new Set(facts.issues.filter(issue => issue.severity === 'error').map(issue => `${issue.productId ?? ''}:${issue.field ? columnOf(issue.field) : ''}`))].sort()
  const rows = await stored(id, channel, market)
  const shown = rows.filter(row => row.standing === 'listed').flatMap(row => (row.missing as unknown as MissingReadinessField[]).filter(entry => entry.blocks).map(entry => ({ productId: row.productId, ...entry })))
  // The variation theme's checks are the sheet's own; Publish's builder makes them after these facts.
  const own = [...new Set(shown.filter(entry => entry.field !== 'variation_theme').map(entry => `${entry.field ? entry.productId : ''}:${entry.field}`))].sort()
  return { publish, dot: own, warned: facts.issues.some(issue => issue.severity === 'warning'), rows }
}

describe('the dot and Publish give one answer', () => {
  const live = { externalListingId: '110000000001', listingStatus: 'ACTIVE', isPublished: true }
  const EBAY = { channel: 'EBAY', market: 'IT', locale: 'it' } as const, AMAZON = { channel: 'AMAZON', market: 'IT', locale: 'it' } as const, AMAZON_DE = { channel: 'AMAZON', market: 'DE', locale: 'de' } as const
  const cases: Array<{ name: string; at: { channel: Channel; market: string; locale: string }; seed: Seed; expect: 'blocked' | 'warn' | 'ready' }> = [
    { name: 'eBay · everything filled', at: EBAY, seed: {}, expect: 'ready' },
    { name: 'eBay · Brand empty everywhere', at: EBAY, seed: { brand: null, specifics: row => row ? {} : { Marca: '' } }, expect: 'blocked' },
    { name: 'eBay · Brand only on a variant (eBay takes the first one)', at: EBAY, seed: { brand: null, specifics: row => row === 'b' ? { Marca: 'Prova' } : row ? {} : { Marca: '' } }, expect: 'ready' },
    { name: 'eBay · a size that is no axis, empty on one variant (eBay takes the first one)', at: EBAY, seed: { specifics: row => row === 'c' ? { Taglia: '' } : {} }, expect: 'ready' },
    { name: 'eBay · a size that is an axis, empty on one variant', at: EBAY, seed: { sizes: { a: 'M', b: 'L', c: '' } }, expect: 'blocked' },
    { name: 'eBay · a size that is an axis, filled on every variant: the main row is not asked', at: EBAY, seed: { sizes: { a: 'M', b: 'L', c: 'S' } }, expect: 'ready' },
    { name: 'eBay · a value not on eBay\'s list', at: EBAY, seed: { specifics: row => row ? {} : { Stagione: 'Mai' } }, expect: 'warn' },
    { name: 'eBay · a variant\'s own off-list value, which eBay never gets', at: EBAY, seed: { specifics: row => row === 'a' ? { Stagione: 'Mai' } : {} }, expect: 'ready' },
    { name: 'eBay · Condition empty on a new listing', at: EBAY, seed: {}, expect: 'blocked' },
    { name: 'eBay · Condition empty on a live listing', at: EBAY, seed: { listing: live }, expect: 'warn' },
    { name: 'eBay · one variant left out with an empty size', at: EBAY, seed: { excluded: ['b'], specifics: row => row === 'b' ? { Taglia: '' } : {} }, expect: 'ready' },
    { name: 'eBay · one variant with no listing', at: EBAY, seed: { without: ['b'] }, expect: 'ready' },
    { name: 'eBay · a stored specific longer than eBay takes', at: EBAY, seed: { specifics: row => row ? {} : { Nota: 'x'.repeat(80) } }, expect: 'blocked' },
    { name: 'eBay · only the main row is listed: no variants to publish', at: EBAY, seed: { excluded: ['a', 'b', 'c'] }, expect: 'blocked' },
    { name: 'Amazon · everything filled', at: AMAZON, seed: { amazon: fabric() }, expect: 'ready' },
    { name: 'Amazon · a required field empty on every row', at: AMAZON, seed: {}, expect: 'blocked' },
    { name: 'Amazon · a title over Amazon\'s limit', at: AMAZON, seed: { name: 'Giacca '.repeat(12), amazon: fabric() }, expect: 'blocked' },
    { name: 'Amazon · a value not on Amazon\'s list', at: AMAZON, seed: { amazon: fabric({ season: 'Never' }) }, expect: 'blocked' },
    { name: 'Amazon · live, everything filled', at: AMAZON, seed: { listing: { ...live, externalListingId: 'B0INVENTED' }, amazon: fabric() }, expect: 'ready' },
    { name: 'Amazon Germany · no German text', at: AMAZON_DE, seed: { amazon: fabric() }, expect: 'warn' },
    { name: 'Amazon Germany · an AI draft nobody reviewed', at: AMAZON_DE, seed: { amazon: fabric(), translations: [{ language: 'de', name: 'Jacke', source: 'ai' }] }, expect: 'blocked' },
    { name: 'Amazon Germany · a German text a person wrote', at: AMAZON_DE, seed: { amazon: fabric(), translations: ['', 'a', 'b', 'c'].map(row => ({ row, language: 'de', name: 'Jacke' })) }, expect: 'ready' },
  ]
  it.each(cases)('$name', async ({ at, seed, expect: want, name }) => scoped(async () => {
    const { id } = await family(seed, at)
    if (name.includes('Condition empty')) await prisma.channelListing.updateMany({ where: { productId: id }, data: { platformAttributes: { categoryId: '100', itemSpecifics: { Marca: 'Prova' } } } })
    await reconcileFamilyReadiness(id)
    const both = await blockers(id, at.channel, at.market, at.locale)
    expect(both.dot).toEqual(both.publish)
    const shown = await dot(id, at.channel, at.market, at.locale)
    expect(shown.state === 'blocked').toBe(both.publish.length > 0)
    if (both.warned && !both.publish.length) expect(shown.state).toBe('warn')
    expect(shown.state).toBe(want)
  }), 60_000)
})

describe('Amazon asks for an axis in every row of the category', () => {
  it('🔴 the family\'s row, where the sheet locks it, is never asked; a variation without it is', () => scoped(async () => {
    const coat = await prisma.categorySchema.findFirstOrThrow({ where: { channel: 'AMAZON', marketplace: 'IT', productType: 'COAT' } }) as unknown as { schemaDefinition: { required: string[] } }
    await prisma.categorySchema.create({ data: { channel: 'AMAZON', marketplace: 'IT', productType: 'VEST', schemaVersion: 'dot', expiresAt: new Date('2099-01-01'), schemaDefinition: { ...coat.schemaDefinition, required: ['item_name', 'fabric_type', 'color'] } } as never })
    const { id, productId } = await family({ amazon: row => ({ fabric_type: 'Cotton', ...(row && row !== 'c' ? { color: 'Nero' } : {}) }), listing: {} }, { channel: 'AMAZON', market: 'IT' })
    const vest = async () => { await prisma.channelListing.updateMany({ where: { product: { OR: [{ id }, { parentId: id }] } }, data: { platformAttributes: { productType: 'VEST' } } }); await reconcileFamilyReadiness(id) }
    await prisma.product.update({ where: { id: productId('c') }, data: { categoryAttributes: {} } as never })
    await vest()
    const one = await blockers(id, 'AMAZON', 'IT', 'it')
    expect([one.publish, one.dot]).toEqual([[`${productId('c')}:color`], [`${productId('c')}:color`]])
    const sheet = await getStudioSheet({ productId: id, scope: 'channel', channel: 'AMAZON', market: 'IT', locale: 'it', accountId: ACCOUNT.AMAZON })
    const main = sheet.rows.find(row => row.id === id)!.values.color as { writeBlockedReason?: string | null; mapped?: { requiredByRule?: boolean } | null }
    expect(main.writeBlockedReason).toContain('Set on each variant')
    expect(main.mapped?.requiredByRule ?? false).toBe(false)
  }), 60_000)
})

describe('Etsy: a variation needs one of Etsy\'s own properties', () => {
  const property = (id: number, name: string, variations: boolean) => ({ property_id: id, name, display_name: name, is_required: false, is_multivalued: false, max_values_allowed: null,
    supports_attributes: true, supports_variations: variations, scales: [], possible_values: [{ value_id: id * 10, name: 'Nero', scale_id: null, equal_to: [] }], selected_values: [] })
  it('none is chosen: Publish refuses the listing, so the dot is red with Publish\'s sentence — it was amber', () => scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'ETSY', code: 'GLOBAL', name: 'Etsy', currency: 'EUR', region: 'GLOBAL', language: 'en', languages: ['en'] } as never })
    await prisma.channelConnection.create({ data: { id: 'dot-ETSY', externalAccountId: 'dot-ETSY', channelType: 'ETSY', isPrimary: true, isActive: true, authStatus: 'connected' } as never })
    await prisma.categorySchema.create({ data: { channel: 'ETSY', marketplace: 'GLOBAL', productType: '900', schemaVersion: 'dot', expiresAt: new Date('2099-01-01'),
      schemaDefinition: { count: 1, results: [property(7001, 'Occasion', false)] } } as never })
    const { id } = await family({}, null)
    for (const row of ['', 'a', 'b', 'c']) await prisma.channelListing.create({ data: { id: `l-ETSY-${id}-${row}`, productId: row ? `${id}-${row}` : id, channel: 'ETSY', marketplace: 'GLOBAL', channelMarket: 'ETSY_GLOBAL', region: 'GLOBAL',
      channelConnectionId: 'dot-ETSY', listingStatus: 'DRAFT', isPublished: false, price: 50, platformAttributes: { taxonomy_id: 900 } } as never })
    await reconcileFamilyReadiness(id)
    const rows = await stored(id, 'ETSY' as Channel, 'GLOBAL')
    const theme = (rows.find(row => row.productId === id)!.missing as unknown as MissingReadinessField[]).filter(entry => entry.field === 'variation_theme')
    expect(theme).toEqual([expect.objectContaining({ blocks: true, reason: etsyAxisUnchosen({ label: 'Color' }) })])
    expect(rows.find(row => row.productId === id)!.state).toBe('blocked')
  }), 60_000)
})

describe('rows of older rules are written again without a person', () => {
  it('marks every row that today\'s rules did not write, once; the drain writes it again', () => scoped(async () => {
    const { id } = await family()
    await reconcileFamilyReadiness(id)
    const of = { product: { OR: [{ id }, { parentId: id }] } }
    expect(await markStaleReadinessRules()).toBe(0)
    // As the release finds them: a red verdict of the old rules, no version, nothing pending.
    await prisma.readinessIndex.updateMany({ where: { ...of, channel: 'EBAY', market: 'DE' }, data: { rulesVersion: null, state: 'blocked', standing: null } })
    expect(await markStaleReadinessRules()).toBe(1)
    expect(await markStaleReadinessRules()).toBe(0)
    expect((await dot(id, 'EBAY', 'DE', 'de')).pendingSince).toBeTruthy()
    await familyReadinessSettled(id)
    await drainPendingReadiness({})
    const rows = await prisma.readinessIndex.findMany({ where: of })
    expect(rows.every(row => row.rulesVersion === READINESS_RULES_VERSION && !row.pendingSince)).toBe(true)
    expect((await dot(id, 'EBAY', 'DE', 'de')).state).toBe('absent')
  }), 60_000)

  it('the family a person opens does not wait for its turn: the read asks for its rebuild, and the next read has it', () => scoped(async () => {
    const { id } = await family()
    await reconcileFamilyReadiness(id)
    await prisma.readinessIndex.updateMany({ where: { product: { OR: [{ id }, { parentId: id }] } }, data: { rulesVersion: null, state: 'blocked' } })
    const first = await dot(id, 'EBAY', 'IT', 'it')
    // The old answer is never shown as current.
    expect(first).toMatchObject({ state: 'blocked', pendingSince: expect.any(String) })
    const second = await dot(id, 'EBAY', 'IT', 'it')
    expect(second.state).toBe('ready')
    expect(second.pendingSince).toBeUndefined()
  }), 60_000)
})
