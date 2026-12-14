/**
 * ISR v2 W0-2 — every fulfillment area's route table (lifted from Outbound v2's "live ⇔ page.tsx on disk"): a row is
 * live exactly when its page is on disk, ids and paths are unique, every row sits under the area root, a parent is a
 * row of the same table, and every group a row names exists. Every area table is found on its own: each
 * `fulfillment/<area>/_lib/*Routes.ts` that exports an `AreaDef` (`…_AREA`) is checked, so a new area needs no edit here.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AreaDef } from './areaRoutes'

const isArea = (value: unknown): value is AreaDef =>
  !!value && typeof value === 'object' && typeof (value as AreaDef).key === 'string'
  && typeof (value as AreaDef).root === 'string' && Array.isArray((value as AreaDef).routes)

const AREAS: AreaDef[] = Object.values(import.meta.glob('../*/_lib/*Routes.ts', { eager: true }))
  .flatMap(module => Object.values(module as Record<string, unknown>).filter(isArea))

it('finds the Outbound area table (the glob works)', () => {
  expect(AREAS.map(area => area.key)).toContain('outbound')
})

it('every area has its own key and root', () => {
  expect(new Set(AREAS.map(a => a.key)).size).toBe(AREAS.length)
  expect(new Set(AREAS.map(a => a.root)).size).toBe(AREAS.length)
})

/** apps/web/src/app — this file sits in app/fulfillment/_area. */
const APP = join(__dirname, '..', '..')
const pageOnDisk = (path: string) => existsSync(join(APP, ...path.split('/').filter(Boolean), 'page.tsx'))

describe.each(AREAS.map(area => [area.key, area] as const))('area %s — route table', (_key, area) => {
  it('a row is live exactly when its page is on disk', () => {
    for (const route of area.routes) expect([route.id, pageOnDisk(route.path)]).toEqual([route.id, route.live])
  })

  it('ids and paths are unique, every row sits under the area root', () => {
    expect(new Set(area.routes.map(r => r.id)).size).toBe(area.routes.length)
    expect(new Set(area.routes.map(r => r.path)).size).toBe(area.routes.length)
    for (const route of area.routes) expect([route.id, route.path === area.root || route.path.startsWith(`${area.root}/`)]).toEqual([route.id, true])
  })

  it('a parent is a row of the table; every group a row names exists', () => {
    const ids = new Set(area.routes.map(r => r.id))
    const groups = new Set(area.groups.map(g => g.id))
    for (const route of area.routes) {
      if (route.parent) expect([route.id, ids.has(route.parent)]).toEqual([route.id, true])
      expect([route.id, groups.has(route.group)]).toEqual([route.id, true])
    }
  })

  it('at most 4 phone tabs; outside links are app addresses', () => {
    expect(area.routes.filter(r => r.live && r.phoneTab).length).toBeLessThanOrEqual(4)
    for (const extra of area.menuExtras ?? []) {
      for (const href of [extra.card?.href, ...(extra.links ?? []).map(l => l.href)].filter(Boolean) as string[]) {
        expect([extra.id, href.startsWith('/') && !href.startsWith('//')]).toEqual([extra.id, true])
      }
    }
  })
})
