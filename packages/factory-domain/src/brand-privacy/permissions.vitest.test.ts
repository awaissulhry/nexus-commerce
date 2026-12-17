import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '../auth/permissions/catalogue'
import { PARTNER_ROLE_TEMPLATES, ROLE_TEMPLATES } from '../auth/roles/templates'
import { BRAND_PRIVACY_PERMISSIONS, PORTAL_DESIGNER_SHARES_MANAGE, PORTAL_PRIVATE_DETAILS_VIEW, PRIVATE_DETAILS_TEMPLATES } from './permissions'

/** N22 (owner round 2026-12-17, session 6): who shares with the designers, and who reads private details without a share. */
const partnerHolders = (name: string) => PARTNER_ROLE_TEMPLATES.filter((entry) => (entry.permissions as readonly string[]).includes(name)).map((entry) => entry.key).sort()

describe('N22 — the two rights of the designers\' privacy', () => {
  it('are partner rights of the portal: one write, one read', () => {
    expect(BRAND_PRIVACY_PERMISSIONS.map((name) => [name, FACTORY_PERMISSIONS.get(name)?.area, FACTORY_PERMISSIONS.get(name)?.risk, FACTORY_PERMISSIONS.get(name)?.partner])).toEqual([
      ['portal.designerShares.manage', 'portal', 'write', true],
      ['portal.privateDetails.view', 'portal', 'read', true],
    ])
  })

  it('only the customer Admin shares: never the brand\'s designer with itself, never an office or floor role', () => {
    expect(partnerHolders(PORTAL_DESIGNER_SHARES_MANAGE)).toEqual(['customer-admin'])
    for (const name of BRAND_PRIVACY_PERMISSIONS) expect(ROLE_TEMPLATES.filter((entry) => (entry.permissions as readonly string[]).includes(name)).map((entry) => entry.key), name).toEqual([])
  })

  it('every customer role but the Designer reads private details; the Admin follows; no supplier, workshop or guest', () => {
    expect(partnerHolders(PORTAL_PRIVATE_DETAILS_VIEW)).toEqual(['customer-admin', ...PRIVATE_DETAILS_TEMPLATES].sort())
    const customers = PARTNER_ROLE_TEMPLATES.filter((entry) => entry.kind === 'CUSTOMER').map((entry) => entry.key)
    expect(customers.filter((key) => !partnerHolders(PORTAL_PRIVATE_DETAILS_VIEW).includes(key))).toEqual(['customer-designer'])
  })
})
