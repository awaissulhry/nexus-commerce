/**
 * Bulk Operations API-1 — the studio sheet read for ONE family must not change while it learns to read many.
 *
 * The fixtures in `__fixtures__/studio-sheet-roots/` were captured from `getStudioSheet` BEFORE the read was refactored to
 * take a list of families (Shared, eBay·IT and Amazon·IT, both invented families of `test-support/studio-sheet-families.ts`,
 * stock cells and mapping on). Every read below must deep-equal its fixture after a JSON round trip (the wire), with only
 * the timings (`meta.tookMs`, `meta.phases`) left out.
 *
 * Re-capture (only on purpose, when the read's output is meant to change): STUDIO_ROOTS_CAPTURE=1 npx vitest run <this file>.
 * In-process PostgreSQL (PGlite). Run: cd apps/api && npx vitest run src/services/pim/studio-sheet-roots.vitest.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.stubGlobal('fetch', vi.fn(async (url: unknown) => { throw new Error(`network refused in a test: ${String(url)}`) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { SSR, seedStudioFamilies } from '../../test-support/studio-sheet-families.js'
import { getStudioSheet } from './studio-sheet.service.js'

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
