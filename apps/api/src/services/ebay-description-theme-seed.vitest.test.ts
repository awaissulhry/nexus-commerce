/**
 * The first open of "Description themes" after a new business starts: the page reads the themes twice at the same time,
 * both reads see no theme, and one of them answered 500 (the unique name). In-process PostgreSQL, the real schema.
 */
import { afterAll, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { BUILT_IN_THEMES } from './ebay-description-render.js'
import { ensureBuiltInThemes, listThemes } from './ebay-description-theme.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
afterAll(async () => { await state.db?.close?.() })

it('a second first read, which still sees no theme, does not fail and doubles nothing', async () => {
  await scoped(() => ensureBuiltInThemes(prisma as never))
  // The other request read the empty table before the first one wrote.
  const late = { ebayDescriptionTheme: { findMany: async () => [], createMany: (args: never) => prisma.ebayDescriptionTheme.createMany(args), update: () => { throw new Error('nothing to update') } } }
  await expect(scoped(() => ensureBuiltInThemes(late as never))).resolves.toBeUndefined()
  expect((await scoped(() => listThemes(prisma as never))).map((t) => t.name).sort()).toEqual(BUILT_IN_THEMES.map((t) => t.name).sort())
})
