import { describe, expect, it } from 'vitest'
import { systemTemplateOf } from '@nexus/factory-domain/auth/roles/templates'
import { contentFor, isOutdated, templateContent } from './system-roles'

/**
 * S5 (the Owner's answer of 2026-12-17): the production manager enters a Start for and a Done for for a person (production.scan.behalf).
 * Each company's production manager role is a SYSTEM role: the next sync after the deploy (worker start, the daily cron, or an
 * administrator's POST /auth/roles/sync-templates) finds it outdated and adds the right, with one audit row. A system role is never
 * edited by hand (roles.ts); a custom role copied from it before keeps what it had: the sync never touches custom roles.
 */
describe('the production manager gets production.scan.behalf from the sync', () => {
  const template = systemTemplateOf('production_manager')!

  it('the template holds it; a role as it was before this change is outdated, and the sync writes the template', () => {
    const now = templateContent(template)
    expect(now.permissions).toContain('production.scan.behalf')
    const before = { key: 'production_manager', ...now, permissions: now.permissions.filter((permission) => permission !== 'production.scan.behalf') }
    expect(isOutdated(before)).toBe(true)
    expect(contentFor(template, before).permissions).toContain('production.scan.behalf')
  })

  it('a role that has it already is not changed again; a raise of two-factor stays', () => {
    const now = templateContent(template)
    expect(isOutdated({ key: 'production_manager', ...now })).toBe(false)
    expect(contentFor(template, { requireMfa: true }).requireMfa).toBe(true)
  })
})
