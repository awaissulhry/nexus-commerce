import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { permissionCheck } from '../../lib/session/session'
import { rolePermissions } from '../design-data'
import { firstOfficePage, navAddresses, OFFICE_NAV, officeEntryOf, officeNavFor } from './office-nav'
import { findAreaNavPlace } from '@nexus/ui/patterns/shell/index'
import { areaDoorsOf, litRowOf, OWN_WORK, ownWorkOf, railRowsOf, secondDoorsOf, workFirst } from './own-work'

/** What a person does every day stands first: their areas in the rail, and the page each area's icon opens the first time. */
const canOf = (role: string) => permissionCheck([...(role === 'none' ? [] : rolePermissions(role as never))])
const railOf = (role: string) => {
  const can = canOf(role)
  const nav = workFirst(officeNavFor(can), can)
  return nav.areas.map((area) => firstOfficePage(nav, { areaId: area.id, doors: areaDoorsOf(can) }))
}

describe('the first icons of the rail open what somebody does every day', () => {
  it('for every role: Today, then their own work', () => {
    const first = (role: string, count = 4) => railOf(role).slice(0, count)
    expect(first('buyer')).toEqual(['/home/today', '/purchasing/requests', '/warehouse/stock', '/finance/payables'])
    expect(first('finance', 2)).toEqual(['/home/today', '/finance/invoices'])
    expect(first('warehouse', 3)).toEqual(['/home/today', '/warehouse/stock', '/warehouse/ready-to-ship'])
    expect(first('planner', 3)).toEqual(['/home/today', '/planning/mrp', '/sales/orders'])
    expect(first('production_manager')).toEqual(['/home/today', '/production/now', '/quality/ncr', '/products/styles'])
    expect(first('quality_inspector', 3)).toEqual(['/home/today', '/quality/check', '/compliance/status'])
    expect(first('floor_supervisor')).toEqual(['/home/today', '/production/now', '/people/attendance', '/plant/requests'])
    expect(first('maintenance', 2)).toEqual(['/home/today', '/plant/requests'])
    expect(first('hr', 3)).toEqual(['/home/today', '/people/employees', '/plant/health'])
    expect(first('safety_officer', 2)).toEqual(['/home/today', '/plant/incidents'])
    expect(first('company_doctor', 2)).toEqual(['/home/today', '/plant/health'])
    expect(first('admin', 3)).toEqual(['/home/today', '/admin', '/people/employees'])
  })

  it('who writes orders does something of everything, and who only looks works on nothing: they keep the approved order', () => {
    for (const role of ['owner', 'sales', 'read_only', 'designer']) {
      const can = canOf(role)
      const nav = officeNavFor(can)
      expect(workFirst(nav, can).areas.map((area) => area.id), role).toEqual(nav.areas.map((area) => area.id))
    }
    // The Owner's icons open the work too: what to buy and the invoices, never a list to look at.
    const owner = railOf('owner')
    expect(owner).toEqual(expect.arrayContaining(['/purchasing/requests', '/finance/invoices', '/production/now', '/quality/check']))
    expect(owner).not.toContain('/purchasing/suppliers')
  })

  it('no area and no row is lost or given, for any role', () => {
    for (const role of ROLE_TEMPLATES) {
      const can = permissionCheck([...(role.permissions as readonly string[])])
      const nav = officeNavFor(can)
      expect(new Set(workFirst(nav, can).areas), role.key).toEqual(new Set(nav.areas))
      for (const area of nav.areas) {
        const entry = officeEntryOf(nav, { areaId: area.id, doors: areaDoorsOf(can) })
        expect(entry.refused, `${role.key} ${area.id}`).toBeNull()
        expect(navAddresses(nav).has(entry.href), `${role.key} ${entry.href}`).toBe(true)
      }
    }
  })

  it('who buys nothing asks: the icon of Purchasing opens what they asked for', () => {
    const can = canOf('quality_inspector')
    expect(firstOfficePage(officeNavFor(can), { areaId: 'purchasing', doors: areaDoorsOf(can) })).toBe('/purchasing/requests')
    expect(ownWorkOf(can)).not.toContain('/purchasing/requests')
  })

  it('each entry is a page of the menu and a declared right; the frame uses the list', () => {
    for (const { href, right } of OWN_WORK) {
      expect(navAddresses(OFFICE_NAV).has(href), href).toBe(true)
      expect(FACTORY_PERMISSIONS.isDeclared(right), right).toBe(true)
    }
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(source('../office/OfficeShell.tsx')).toContain('workFirst(officeNavFor(permissionCheck(session.permissions)), permissionCheck(session.permissions))')
    expect(source('../office/office-entry.ts')).toContain('doors: areaDoorsOf(can)')
    // The button of the area's pages says the area's name beside its sign.
    expect(source('../office/view/OfficeShellView.tsx')).toContain("'--fw-area-name': JSON.stringify(headArea.label)")
    expect(source('../office/office-shell.css')).toContain("content: var(--fw-area-name) / ''")
  })

  it('who matches the bank has two icons of Finance: the invoices and, under it, the bank; nobody else has a second one', () => {
    const can = canOf('finance')
    const nav = workFirst(officeNavFor(can), can)
    const seconds = secondDoorsOf(can)
    const rows = (door: string) => railRowsOf(nav, seconds, (area) => (area.id === 'finance' ? door : area.href)).map((row) => [row.areaId, row.href])
    expect(rows('/finance/invoices').slice(0, 3)).toEqual([['home', '/home'], ['finance', '/finance/invoices'], ['finance', '/finance/bank']])
    // The bank was the last page they used: its own icon opens it, and the area's opens the area. Two icons never open one page.
    expect(rows('/finance/bank').slice(1, 3)).toEqual([['finance', '/finance'], ['finance', '/finance/bank']])
    // One icon is lit: the bank's on the bank, the area's on every other page of it.
    const litOn = (path: string) => {
      const place = findAreaNavPlace(nav, path)!
      return litRowOf(place.area, place.item, seconds)
    }
    expect([litOn('/finance/bank'), litOn('/finance/invoices'), litOn('/finance/payables')]).toEqual(['/finance/bank', '/finance', '/finance'])
    for (const role of ROLE_TEMPLATES) {
      const theirs = permissionCheck([...(role.permissions as readonly string[])])
      if (role.key !== 'finance') expect(secondDoorsOf(theirs), role.key).toEqual([])
    }
  })
})
