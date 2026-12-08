/**
 * The Bulk operations area's ONE nav source (contract C6): the panel the heading button opens and the crumbs of every
 * page. Business addresses on, as in production: the panel's links keep the `/w/<id>` prefix.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { WorkspaceNavItem } from '@/design-system/patterns/WorkspaceSubheader'

let nav: typeof import('./bulk-operations-navigation')
let model: typeof import('./bulk-operations-nav')
let perms: typeof import('@/lib/auth/nav-permissions')
beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1')
  vi.resetModules()
  nav = await import('./bulk-operations-navigation')
  model = await import('./bulk-operations-nav')
  perms = await import('@/lib/auth/nav-permissions')
})
afterAll(() => vi.unstubAllEnvs())

const W = '/w/business_a'
const rows = (path: string, has?: (p: string) => boolean): WorkspaceNavItem[] =>
  nav.buildBulkOperationsNavigation(path, has).flatMap(group => group.items)
const active = (path: string) => rows(path).filter(item => item.active).map(item => item.label)

describe('bulk operations navigation — the panel', () => {
  it('draws the board\'s rows in order: the pages, then "Elsewhere"', () => {
    const groups = nav.buildBulkOperationsNavigation(`${W}/bulk-operations`)
    expect(groups.map(g => [g.id, g.label, !!g.hideLabel])).toEqual([['pages', 'Bulk operations', true], ['elsewhere', 'Elsewhere', false]])
    expect(groups.map(g => g.items.map(i => i.label))).toEqual([['Edit in bulk', 'History', 'Exports', 'Automation'], ['Import a file', 'Products list']])
    expect(groups.flatMap(g => g.items).every(i => i.icon != null)).toBe(true)
  })

  it('keeps the business in native links', () => {
    const r = rows(`${W}/bulk-operations/history`)
    expect(r.find(i => i.label === 'Edit in bulk')?.href).toBe(`${W}/bulk-operations`)
    expect(r.find(i => i.label === 'History')?.href).toBe(`${W}/bulk-operations/history`)
    expect(r.find(i => i.label === 'Import a file')?.href).toBe(`${W}/products/catalog-transfer?tab=sources`)
    expect(r.find(i => i.label === 'Products list')?.href).toBe(`${W}/products`)
  })

  it('marks exactly one row as the page; Edit in bulk only on its own address', () => {
    expect(active(`${W}/bulk-operations`)).toEqual(['Edit in bulk'])
    expect(active(`${W}/bulk-operations?scope=master&page=2`)).toEqual(['Edit in bulk'])
    expect(active(`${W}/bulk-operations/history`)).toEqual(['History'])
    expect(active(`${W}/bulk-operations/history?jobId=j1`)).toEqual(['History'])
    expect(active(`${W}/bulk-operations/exports`)).toEqual(['Exports'])
    expect(active(`${W}/bulk-operations/automation/rule-1`)).toEqual(['Automation'])
    // Redirects and a look-alike address claim no row.
    expect(active(`${W}/bulk-operations/schedules`)).toEqual([])
    expect(active(`${W}/bulk-operationsx`)).toEqual([])
  })

  it('a link out of the area is never the current page', () => {
    expect(model.findBulkOperationsNavItem('/products')).toBeUndefined()
    expect(model.findBulkOperationsNavItem('/products/catalog-transfer')).toBeUndefined()
  })

  it('hides Exports without products.export, and a row out of the area without its page permission', () => {
    const all = (p: string) => p !== 'products.export'
    expect(rows(`${W}/bulk-operations`, all).map(i => i.label)).toEqual(['Edit in bulk', 'History', 'Automation', 'Import a file', 'Products list'])
    const productsPage = perms.navPagePermission('/products')
    expect(productsPage).not.toBeNull()
    const noProducts = (p: string) => p !== productsPage
    expect(rows(`${W}/bulk-operations`, noProducts).map(i => i.label)).not.toContain('Products list')
    // No permission at all for the outside pages: the "Elsewhere" group goes with its rows.
    const areaOnly = (p: string) => p === 'pages.bulkOperations' || p === 'products.export'
    expect(nav.buildBulkOperationsNavigation(`${W}/bulk-operations`, areaOnly).map(g => g.id)).toEqual(['pages'])
  })
})

describe('bulk operations crumbs', () => {
  it('the sheet: Products › Bulk operations, the area current', () => {
    expect(model.bulkOperationsCrumbTrail('/bulk-operations')).toEqual([
      { label: 'Products', href: '/products', current: false },
      { label: 'Bulk operations', href: '/bulk-operations', current: true },
    ])
    expect(model.bulkOperationsCrumbTrail('/bulk-operations/?scope=master').at(-1)).toMatchObject({ label: 'Bulk operations', current: true })
  })

  it('a page: Products › Bulk operations › History, the page current', () => {
    expect(model.bulkOperationsCrumbTrail('/bulk-operations/history?jobId=j1')).toEqual([
      { label: 'Products', href: '/products', current: false },
      { label: 'Bulk operations', href: '/bulk-operations', current: false },
      { label: 'History', href: '/bulk-operations/history', current: true },
    ])
  })

  it('a record under a page ends on that page as a link; an address of no row stops at the area', () => {
    expect(model.bulkOperationsCrumbTrail('/bulk-operations/automation/rule-1').at(-1)).toEqual({ label: 'Automation', href: '/bulk-operations/automation', current: false })
    expect(model.bulkOperationsCrumbTrail('/bulk-operations/schedules').map(c => c.label)).toEqual(['Products', 'Bulk operations'])
    expect(model.bulkOperationsCrumbTrail('/bulk-operations/schedules').some(c => c.current)).toBe(false)
  })

  it('a page with no title of its own (loading) takes its row\'s label', () => {
    expect(model.bulkOperationsTitle('/bulk-operations')).toBe('Bulk operations')
    expect(model.bulkOperationsTitle('/bulk-operations/exports')).toBe('Exports')
    expect(model.bulkOperationsTitle('/bulk-operations/schedules')).toBe('Bulk operations')
  })
})
