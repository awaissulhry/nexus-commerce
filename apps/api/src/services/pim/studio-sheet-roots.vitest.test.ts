/**
 * Bulk Operations API-1 — the studio sheet read for ONE family must not change while it learns to read many.
 *
 * The fixtures in `__fixtures__/studio-sheet-roots/` were captured from `getStudioSheet` BEFORE the read was refactored to
 * take a list of families (Shared, eBay·IT and Amazon·IT, both invented families of `test-support/studio-sheet-families.ts`,
 * stock cells and mapping on). Every read below must deep-equal its fixture after a JSON round trip (the wire), with only
 * the timings (`meta.tookMs`, `meta.phases`) left out.
 *
 * Then the many-family read (`readStudioFamilies`, the same code path): two families read together come back each exactly as
 * read alone (no alias, link group or listing of one reaches the other), and its statement count does not grow with the
 * number of families (25 families ≤ one family + a constant).
 *
 * Re-capture (only on purpose, when the read's output is meant to change): STUDIO_ROOTS_CAPTURE=1 npx vitest run <this file>.
 * In-process PostgreSQL (PGlite). Run: cd apps/api && npx vitest run src/services/pim/studio-sheet-roots.vitest.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any, statements: 0 }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  // The socket bridge hands the database one frontend message at a time: count every statement (Parse 'P', simple Query 'Q').
  const raw = state.db.db.execProtocolRawStream.bind(state.db.db)
  state.db.db.execProtocolRawStream = (message: Uint8Array, options: unknown) => {
    if (message[0] === 0x50 || message[0] === 0x51) state.statements++
    return raw(message, options)
  }
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.stubGlobal('fetch', vi.fn(async (url: unknown) => { throw new Error(`network refused in a test: ${String(url)}`) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { SSR, seedStudioFamilies } from '../../test-support/studio-sheet-families.js'
import { getStudioSheet, readStudioFamilies } from './studio-sheet.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const FIXTURES = fileURLToPath(new URL('./__fixtures__/studio-sheet-roots/', import.meta.url))
const CAPTURE = process.env.STUDIO_ROOTS_CAPTURE === '1'

beforeAll(() => scoped(() => seedStudioFamilies(prisma)), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

type Scope = 'master' | 'EBAY' | 'AMAZON'
const SCOPES: Scope[] = ['master', 'EBAY', 'AMAZON']
const FAMILIES = { a: SSR.a.root, b: SSR.b.root } as const

/** The input the studio route builds for a person's sheet (`product-studio.routes.ts`): stock cells and mapping on. */
const studioInput = (productId: string, scope: Scope) => ({ productId, market: 'IT', locale: 'it', stockCells: true, canEditPrice: true,
  ...(scope === 'master' ? { scope: 'master' as const } : { scope: 'channel' as const, channel: scope, accountId: SSR.account[scope] }) })

/** What the wire carries, without the timings. */
function comparable(sheet: unknown): any {
  const wire = JSON.parse(JSON.stringify(sheet))
  delete wire.meta.tookMs
  delete wire.meta.phases
  return wire
}

describe('API-1 — one family reads exactly as before the refactor', () => {
  for (const [family, productId] of Object.entries(FAMILIES)) {
    for (const scope of SCOPES) {
      it(`family ${family} · ${scope === 'master' ? 'Shared' : `${scope} · IT`}`, async () => {
        const sheet = comparable(await scoped(() => getStudioSheet(studioInput(productId, scope))))
        const file = `${FIXTURES}${family}-${scope.toLowerCase()}.json`
        if (CAPTURE) {
          mkdirSync(FIXTURES, { recursive: true })
          writeFileSync(file, `${JSON.stringify(sheet)}\n`)
        }
        expect(existsSync(file), `missing fixture ${file}: capture it with STUDIO_ROOTS_CAPTURE=1`).toBe(true)
        expect(sheet).toEqual(JSON.parse(readFileSync(file, 'utf8')))
        // The fixture is a real sheet, not an empty one: every row of the family, with cells.
        expect(sheet.rows.length).toBeGreaterThan(1)
        expect(Object.keys(sheet.rows[0].values).length).toBeGreaterThan(5)
      })
    }
  }
})

const manyInput = (rootIds: string[], scope: Scope, stockCells = true) => {
  const { productId: _one, ...rest } = studioInput(rootIds[0], scope)
  return { ...rest, rootIds, stockCells }
}

describe('API-1 — many families in one read: each family exactly as read alone', () => {
  for (const scope of SCOPES) {
    it(`A + B · ${scope === 'master' ? 'Shared' : `${scope} · IT`}: blocks equal the one-family reads; one column set; counts add up`, async () => {
      const [a, b, both] = await Promise.all([
        scoped(() => getStudioSheet(studioInput(SSR.a.root, scope))),
        scoped(() => getStudioSheet(studioInput(SSR.b.root, scope))),
        scoped(() => readStudioFamilies(manyInput([SSR.a.root, SSR.b.root], scope))),
      ]).then((sheets) => sheets.map(comparable))
      expect(both.families.map((f: any) => f.family.id)).toEqual([SSR.a.root, SSR.b.root])
      expect(both.missingRootIds).toEqual([])
      // Same product type and axes: the two families build the same columns, so every cell must match its one-family read.
      expect(both.columns).toEqual(a.columns)
      expect(both.groups).toEqual(a.groups)
      expect(both.scope).toEqual(a.scope)
      for (const [block, alone] of [[both.families[0], a], [both.families[1], b]]) {
        expect(block.family).toEqual(alone.family)
        expect(block.aliases).toEqual(alone.aliases)
        expect(block.rows).toEqual(alone.rows)
      }
      for (const key of ['total', 'filled', 'empty', 'notWritable', 'pinned'] as const) expect(both.counts[key]).toBe(a.counts[key] + b.counts[key])
    })
  }

  it('no leak: each family keeps its own aliases and link groups (eBay · IT)', async () => {
    const both = comparable(await scoped(() => readStudioFamilies(manyInput([SSR.a.root, SSR.b.root], 'EBAY'))))
    const [a, b] = both.families
    expect(a.aliases.map((g: any) => g.id)).toEqual([null, SSR.a.alias])
    expect(b.aliases.map((g: any) => g.id)).toEqual([null, SSR.b.alias])
    expect(new Set(a.rows.map((r: any) => r.aliasId))).toEqual(new Set([null, SSR.a.alias]))
    expect(new Set(b.rows.map((r: any) => r.aliasId))).toEqual(new Set([null, SSR.b.alias]))
    const linkIds = (rows: any[]) => new Set(rows.flatMap((r) => Object.values(r.values).map((c: any) => c.linkGroupId).filter(Boolean)))
    expect(linkIds(a.rows)).toEqual(new Set([SSR.a.link]))
    expect(linkIds(b.rows)).toEqual(new Set([SSR.b.link]))
    // A's title link does not reach B's title; B's description link does not reach A's description.
    const parent = (rows: any[], id: string) => rows.find((r) => r.id === id && r.aliasId === null)
    expect(parent(a.rows, SSR.a.root).values.name.layer).toBe('linked')
    expect(parent(b.rows, SSR.b.root).values.name.layer).not.toBe('linked')
    expect(parent(b.rows, SSR.b.root).values.description.layer).toBe('linked')
    expect(parent(a.rows, SSR.a.root).values.description.layer).not.toBe('linked')
    // Every row's listing is its own product's.
    for (const row of [...a.rows, ...b.rows]) if (row.listing) expect(row.listing.id.startsWith(`ssr-l-ebay-${row.id}`)).toBe(true)
  })

  it('families come back in the asked order; an unknown id is named, not dropped silently', async () => {
    const sheet = await scoped(() => readStudioFamilies(manyInput([SSR.b.root, 'ssr-missing', SSR.a.root], 'master')))
    expect(sheet.families.map((f) => f.family.id)).toEqual([SSR.b.root, SSR.a.root])
    expect(sheet.missingRootIds).toEqual(['ssr-missing'])
    expect(sheet.families[0].rows.map((r) => r.id)).toEqual([SSR.b.root, SSR.b.m])
    expect(sheet.families[1].rows.map((r) => r.id)).toEqual([SSR.a.root, SSR.a.l, SSR.a.m])
  })

  it('no family asked: no rows, and the columns still come', async () => {
    const sheet = await scoped(() => readStudioFamilies(manyInput([], 'master')))
    expect(sheet.families).toEqual([])
    expect(sheet.columns.length).toBeGreaterThan(5)
  })
})

describe('API-1 — the statement count is flat in the number of families', () => {
  const EXTRA = Array.from({ length: 23 }, (_, i) => `ssr-q-${String(i + 1).padStart(2, '0')}`)
  beforeAll(() => scoped(async () => {
    for (const root of EXTRA) {
      for (const [id, size] of [[root, null], [`${root}-m`, 'M'], [`${root}-l`, 'L']] as const) {
        await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: `Roots ${id}`, basePrice: 30, isParent: size === null, parentId: size ? root : null,
          productType: 'OUTERWEAR', variationAxes: ['Size'], brand: 'RootsBrand', ...(size ? { variantAttributes: { Size: size } } : {}) } as never })
        await prisma.channelListing.create({ data: { id: `ssr-l-ebay-${id}`, productId: id, channel: 'EBAY', marketplace: 'IT', channelMarket: 'EBAY_IT', region: 'EU',
          channelConnectionId: SSR.account.EBAY, listingStatus: 'ACTIVE', isPublished: true, price: 39.9, quantity: 3 } as never })
      }
    }
  }), 120_000)

  const count = async (work: () => Promise<unknown>) => { const before = state.statements; await scoped(work as () => Promise<never>); return state.statements - before }
  const FAMILIES_25 = [SSR.a.root, SSR.b.root, ...EXTRA]
  // A constant for the per-read set-up (e.g. eBay's one account read once a family has no item yet); never a number that
  // grows with the families. A listing ALIAS adds its own mapping resolve, as on its own sheet, so the base read holds
  // the two seed families (both have one) and the 23 more families have none.
  const K = 5

  for (const scope of ['master', 'EBAY'] as const) {
    it(`${scope === 'master' ? 'Shared' : 'eBay · IT'}: 23 more families add ≤ ${K} statements (stock cells off)`, async () => {
      await scoped(() => readStudioFamilies(manyInput(FAMILIES_25, scope, false))) // warm the column and schema caches
      const two = await count(() => readStudioFamilies(manyInput([SSR.a.root, SSR.b.root], scope, false)))
      const many = await count(() => readStudioFamilies(manyInput(FAMILIES_25, scope, false)))
      const sheet = await scoped(() => readStudioFamilies(manyInput(FAMILIES_25, scope, false)))
      expect(sheet.families).toHaveLength(25)
      expect(sheet.families.reduce((n, f) => n + f.rows.length, 0)).toBeGreaterThan(70)
      expect(many, `two families: ${two} statements, 25 families: ${many}`).toBeLessThanOrEqual(two + K)
    })
  }

  for (const scope of ['EBAY', 'AMAZON'] as const) {
    it(`${scope} · IT with stock cells: 23 more families add ≤ ${K} statements (the Matrix tables are read once, API-3)`, async () => {
      await scoped(() => readStudioFamilies(manyInput(FAMILIES_25, scope, true))) // warm
      const two = await count(() => readStudioFamilies(manyInput([SSR.a.root, SSR.b.root], scope, true)))
      const many = await count(() => readStudioFamilies(manyInput(FAMILIES_25, scope, true)))
      expect(many, `two families: ${two} statements, 25 families: ${many}`).toBeLessThanOrEqual(two + K)
    })
  }

  it(`Shared: 25 families ≤ one family + ${K} statements`, async () => {
    const one = await count(() => readStudioFamilies(manyInput([SSR.a.root], 'master', false)))
    const many = await count(() => readStudioFamilies(manyInput(FAMILIES_25, 'master', false)))
    expect(many, `one family: ${one} statements, 25 families: ${many}`).toBeLessThanOrEqual(one + K)
  })
})
