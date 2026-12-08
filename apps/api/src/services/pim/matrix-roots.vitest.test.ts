/**
 * Bulk Operations API-3 — the Matrix read for ONE family must not change while it learns to read many (its tables once).
 *
 * The fixtures in `__fixtures__/matrix-roots/` were captured from `getMatrixRead` BEFORE it learned to take its tables
 * from a many-family read (the invented families of `test-support/studio-sheet-families.ts`). Every read must deep-equal
 * its fixture after a JSON round trip, `meta` (timings, statement count) and `generatedAt` left out.
 *
 * Re-capture (only on purpose, when the read's output is meant to change): MATRIX_ROOTS_CAPTURE=1 npx vitest run <this file>.
 * In-process PostgreSQL (PGlite). Run: cd apps/api && npx vitest run src/services/pim/matrix-roots.vitest.test.ts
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
import { getMatrixRead } from './matrix.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const FIXTURES = fileURLToPath(new URL('./__fixtures__/matrix-roots/', import.meta.url))
const CAPTURE = process.env.MATRIX_ROOTS_CAPTURE === '1'

beforeAll(() => scoped(() => seedStudioFamilies(prisma)), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

/** The Matrix answer without its timings, statement count and the time it was made. */
function comparable(read: unknown): any {
  const wire = JSON.parse(JSON.stringify(read))
  delete wire.meta
  delete wire.generatedAt
  return wire
}

const CASES = [
  ['a-amazon', SSR.a.root, SSR.account.AMAZON],
  ['a-ebay', SSR.a.root, SSR.account.EBAY],
  ['b-ebay', SSR.b.root, SSR.account.EBAY],
] as const

describe('API-3 — one family\'s Matrix read is exactly as before', () => {
  for (const [name, productId, accountId] of CASES) {
    it(name, async () => {
      const read = comparable(await scoped(() => getMatrixRead({ productId, accountId, canEditPrice: true })))
      const file = `${FIXTURES}${name}.json`
      if (CAPTURE) { mkdirSync(FIXTURES, { recursive: true }); writeFileSync(file, `${JSON.stringify(read)}\n`) }
      expect(existsSync(file), `missing fixture ${file}: capture it with MATRIX_ROOTS_CAPTURE=1`).toBe(true)
      expect(read).toEqual(JSON.parse(readFileSync(file, 'utf8')))
      expect(read.rows.length).toBeGreaterThan(1)
    })
  }
})
