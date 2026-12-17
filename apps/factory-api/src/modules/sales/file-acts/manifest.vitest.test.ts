import { describe, expect, it } from 'vitest'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { SALES_RETURNS_INSPECT } from '@nexus/factory-domain/sales/returns/permissions'
import { SIGNED_IN } from '../../../core/manifest'
import { manifest } from './manifest'

/**
 * s4 (N30): the office's Remove and Put back of a return's photo go by sales.returns.inspect (acts.ts officeFamilyFile), and the
 * office's photo list offers them by that right (returns/photo-list.ts). The route's gate must let every such role through, or the
 * button answers "You may not do this." (the warehouse and the quality inspector hold no files.delete).
 */
describe('the gate of the office’s Remove and Put back', () => {
  const inspectors = ROLE_TEMPLATES.filter((role) => role.audience === 'office' && role.permissions.includes(SALES_RETURNS_INSPECT))

  it('lets every office role that changes a return’s photos through; the handler checks the place’s own right', () => {
    expect(inspectors.map((role) => role.key)).toEqual(expect.arrayContaining(['warehouse', 'quality_inspector']))
    for (const route of ['POST /files/:fileId/remove', 'POST /files/:fileId/put-back'] as const) {
      const entry = manifest[route]
      expect(entry).toMatchObject({ audiences: ['office'], scope: 'record' })
      for (const role of inspectors) expect(entry.permission === SIGNED_IN || role.permissions.includes(entry.permission), `${route} · ${role.key}`).toBe(true)
    }
  })
})
