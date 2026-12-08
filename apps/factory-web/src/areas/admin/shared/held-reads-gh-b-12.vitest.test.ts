import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { ADMIN_READ_RIGHTS, adminReads, type AdminRead } from './model'

/**
 * gh-b-12 (glitch hunt 2026-12-07, wave 3, the page sweep re-check): a Planner or a Sales person who opened Admin › Companies & sites (and a
 * company), Connections & API, Devices & printers (and a device), Documents & numbering, Languages & formats or Roles & permissions by
 * its address saw the page's honest refusal, but each page still sent its read first, answered 403. Now the page decides from the
 * person's rights before reading: without the right its API manifest names, the same refusal at once and no read. The web tests run in
 * node (no DOM): the rule is run for real, each page's gate is pinned as source. Made-up rights.
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const API = '../../../../../factory-api/src/'

/** The permission a manifest names for one route. */
function permissionOf(manifest: string, route: string): string | null {
  const escaped = route.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  return new RegExp(`'${escaped}': \\{[^}]*permission: '([^']+)'`).exec(src(`${API}${manifest}`))?.[1] ?? null
}

describe('gh-b-12 — an Admin page asks nothing it may not read', () => {
  it('reads with the right, holds without it (each of the five reads)', () => {
    for (const read of Object.keys(ADMIN_READ_RIGHTS) as AdminRead[]) {
      expect(adminReads(new Set([ADMIN_READ_RIGHTS[read]]), read)).toBe('read')
      expect(adminReads(new Set(['users.view', 'parties.view']), read)).toBe('held')
      expect(adminReads(new Set(), read)).toBe('held')
    }
    // One right opens its own read only.
    expect(adminReads(new Set(['companies.view']), 'roles')).toBe('held')
    expect(adminReads(new Set(['roles.view']), 'companies')).toBe('held')
  })

  it('each right is the one the API manifest names for the read', () => {
    expect(ADMIN_READ_RIGHTS.companies).toBe(permissionOf('platform/admin/org/manifest.ts', 'GET /org/companies'))
    expect(ADMIN_READ_RIGHTS.companies).toBe(permissionOf('platform/admin/org/manifest.ts', 'GET /org/companies/:companyId'))
    expect(ADMIN_READ_RIGHTS.connections).toBe(permissionOf('platform/admin/connections/manifest.ts', 'GET /integrations/accounts'))
    expect(ADMIN_READ_RIGHTS.devices).toBe(permissionOf('platform/auth/floor/manifest.ts', 'GET /auth/floor/devices'))
    expect(ADMIN_READ_RIGHTS.numbering).toBe(permissionOf('platform/numbering/manifest.ts', 'GET /numbering/series'))
    expect(ADMIN_READ_RIGHTS.numbering).toBe(permissionOf('platform/numbering/manifest.ts', 'GET /numbering/series/:seriesId/allocations'))
    expect(ADMIN_READ_RIGHTS.roles).toBe(permissionOf('platform/auth/roles/manifest.ts', 'GET /auth/roles'))
    expect(ADMIN_READ_RIGHTS.roles).toBe(permissionOf('platform/auth/roles/manifest.ts', 'GET /auth/roles/templates'))
  })

  it('each page holds before it reads (the gate stands before the read)', () => {
    const before = (file: string, gate: string, read: string) => {
      const text = src(file)
      expect(text).toContain(gate)
      expect(text.indexOf(gate)).toBeLessThan(text.indexOf(read))
    }
    before('../companies/CompaniesPage.tsx', "if (adminReads(held, 'companies') === 'held') return setCompanies(failed('problem.forbidden'))", 'await listCompanies(api, true)')
    before('../companies/CompanyRecord.tsx', "if (adminReads(held, 'companies') === 'held') {\n      setProblem('problem.forbidden')\n      setSites(failed('problem.forbidden'))\n      return\n    }", 'await getCompany(api, companyId)')
    before('../connections/ConnectionsPage.tsx', "if (adminReads(held, 'connections') === 'held') setAccounts(failed('problem.forbidden'))\n    else {", 'await listAccounts(api)')
    before('../devices/DevicesPage.tsx', "adminReads(held, 'devices') === 'held' ? Promise.resolve(setDevices(failed('problem.forbidden'))) : listDevices(api).then(", 'listDevices(api).then(')
    before('../devices/DeviceRecord.tsx', "if (adminReads(held, 'devices') === 'held') return setProblem('problem.forbidden')", 'await listDevices(api)')
    before('../documents/DocumentsPage.tsx', "const mayListSeries = adminReads(held, 'numbering') === 'read'", "!mayListSeries ? Promise.resolve(failed<Series>('problem.forbidden')) : listSeries(api).then(")
    before('../documents/DocumentsPage.tsx', "if (!mayListSeries) {\n      setNumbers({ seriesId: numbersId, read: failed('problem.forbidden'), proof: null })\n      return\n    }", 'seriesAllocations(api, numbersId, 50)')
    before('../languages/LanguagesPage.tsx', "adminReads(held, 'companies') === 'held' ? Promise.resolve(setCompanies(failed('problem.forbidden'))) : listCompanies(api).then(", 'listCompanies(api).then(')
    before('../roles/RolesPage.tsx', "if (adminReads(held, 'roles') === 'held') return setRoles(failed('problem.forbidden'))", 'await listRoles(api)')
    before('../roles/RolesPage.tsx', "if (adminReads(held, 'roles') === 'held') return setRoles(failed('problem.forbidden'))", 'roleCatalogue(api)')
  })

  it('the refusal shown is the existing words, in English and Italian', () => {
    expect(CATALOGUE.en.admin!['problem.forbidden']).toBe('You may not do this here. Ask an administrator for the right.')
    expect(CATALOGUE.it.admin!['problem.forbidden']).toBeTruthy()
  })
})
