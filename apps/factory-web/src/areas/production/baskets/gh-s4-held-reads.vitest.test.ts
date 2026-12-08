import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { rolePermissions } from '../../../shell/design-data'
import { readsTeamAsks } from './parts/team-asks/model'

/**
 * gh-s4 (glitch hunt SW-4, 2026-12-07, BASE's page re-check): on /production/teams a planner and Sales saw no "Asked by a team leader"
 * line, as meant, but the page's part first sent GET /production/baskets/team-asks, answered 403 (a console error). The read asks
 * production.calls.view (factory-api production/baskets/manifest.ts): without it the part is not mounted, so nothing is asked and nothing
 * is drawn, as before; a production manager's line reads as before. Shipped role templates.
 */

const part = readFileSync(new URL('./parts/TeamAsksPart.tsx', import.meta.url), 'utf8')

describe('gh-s4 (glitch hunt SW-4) — "Asked by a team leader" asks nothing of a person without production.calls.view', () => {
  it('a planner and Sales: no read; a production manager: read', () => {
    expect(readsTeamAsks(rolePermissions('planner'))).toBe(false)
    expect(readsTeamAsks(rolePermissions('sales'))).toBe(false)
    expect(readsTeamAsks(rolePermissions('production_manager'))).toBe(true)
  })

  it('the part draws nothing — and its reading part is never mounted — without the right', () => {
    expect(part).toMatch(/const office = useOfficeOrNull\(\)\s*\/\/[^\n]*\s*if \(!office \|\| !readsTeamAsks\(office\.session\.permissions\)\) return null\s*return \(\s*<WithMessages namespaces=\{BASKETS_NAMESPACES\}>\s*<Part \{\.\.\.props\} \/>/)
    // The one read stays inside Part (mounted only past the check above).
    expect(part.indexOf('readTeamAsks(api, siteId)')).toBeGreaterThan(part.indexOf('function Part('))
  })
})
