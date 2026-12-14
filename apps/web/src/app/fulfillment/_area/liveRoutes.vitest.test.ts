/**
 * ISR v2 W0-2 — every fulfillment area's route table (lifted from Outbound v2's "live ⇔ page.tsx on disk"): a row is
 * live exactly when its page is on disk, ids and paths are unique, every row sits under the area root, a parent is a
 * row of the same table, and every group a row names exists. Each area adds its table to AREAS (owner: lane S; NEED).
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OUTBOUND_AREA } from '../outbound/_lib/outboundRoutes'
import type { AreaDef } from './areaRoutes'

const AREAS: AreaDef[] = [OUTBOUND_AREA]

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
})
