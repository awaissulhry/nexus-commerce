/**
 * Bulk Operations API-2 (contract C4) — saved views accept the Bulk Operations sheet's surfaces with the product sheet's
 * own rules: `bulk-operations:views:<scope>` holds named views, `bulk-operations:layout:<scope>` the working layout, the
 * payload is checked the same way, and a named view's working layout must be of the SAME sheet and scope. A surface of
 * another sheet is refused as a companion, and an unknown `…:layout:` family never becomes a working layout.
 *
 * In-process PostgreSQL (PGlite). Run: cd apps/api && npx vitest run src/services/saved-views/persistence-surfaces.vitest.test.ts
 */
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { listSavedViews, validateSavedViewPayload, writeSavedView } from './persistence.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
afterAll(async () => { await state.db?.close() }, 60_000)

/** A minimal valid sheet layout (schema 3); the working layout also carries its pick. */
const columns = (keys: string[], extra: Record<string, unknown> = {}) => ({
  v: 3, kind: 'columns', columns: keys, columnOrder: keys, lockedColumns: [], groupOrder: ['sheet:offer-identity'], groupOverrides: {}, ...extra,
})
const working = (surface: string, keys: string[]) => ({ surface, filters: columns(keys, { picked: { kind: 'custom' } }) })

describe('saved views on the Bulk Operations sheet (C4)', () => {
  it('a named view and its working layout on the Shared scope are saved and listed', async () => {
    const saved = await scoped(() => writeSavedView('bo-user', null, {
      name: 'Prices', surface: 'bulk-operations:views:master', filters: columns(['name', 'basePrice']),
      workingLayout: working('bulk-operations:layout:master', ['name', 'basePrice']),
    }))
    expect(saved).toMatchObject({ surface: 'bulk-operations:views:master', name: 'Prices' })
    const listed = await scoped(() => listSavedViews('bo-user', 'bulk-operations:views:master'))
    expect(listed.map((v: { name: string }) => v.name)).toContain('Prices')
    const layouts = await scoped(() => listSavedViews('bo-user', 'bulk-operations:layout:master'))
    expect(layouts.map((v: { name: string }) => v.name)).toEqual(['Current layout'])
  })

  it('a channel view takes its own channel\'s working layout', async () => {
    const saved = await scoped(() => writeSavedView('bo-user', null, {
      name: 'eBay titles', surface: 'bulk-operations:views:EBAY', filters: columns(['name']),
      workingLayout: working('bulk-operations:layout:EBAY', ['name']),
    }))
    expect(saved).toMatchObject({ surface: 'bulk-operations:views:EBAY' })
  })

  it('refuses a companion of another sheet or scope, and an unknown layout family', async () => {
    await expect(scoped(() => writeSavedView('bo-user', null, { name: 'Mixed', surface: 'bulk-operations:views:master', filters: columns(['name']),
      workingLayout: working('product-edit:layout:master', ['name']) }))).rejects.toThrow(/same grid scope/)
    await expect(scoped(() => writeSavedView('bo-user', null, { name: 'Mixed 2', surface: 'bulk-operations:views:master', filters: columns(['name']),
      workingLayout: working('bulk-operations:layout:EBAY', ['name']) }))).rejects.toThrow(/same grid scope/)
    await expect(scoped(() => writeSavedView('bo-user', null, { name: 'Foreign', surface: 'bulk-operations:views:master', filters: columns(['name']),
      workingLayout: working('other-sheet:layout:master', ['name']) }))).rejects.toThrow(/supported layout surface|same grid scope/)
  })

  it('checks the payload as on the studio sheet', () => {
    expect(() => validateSavedViewPayload('bulk-operations:views:master', { v: 3, kind: 'columns', columns: 'name' })).toThrow()
    expect(() => validateSavedViewPayload('product-edit:views:master', { v: 3, kind: 'columns', columns: 'name' })).toThrow()
    expect(() => validateSavedViewPayload('bulk-operations:views:master', columns(['name']))).not.toThrow()
  })
})
