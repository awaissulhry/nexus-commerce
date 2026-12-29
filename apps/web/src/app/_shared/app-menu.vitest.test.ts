/** The main menu of 26 December 2026: each page has one row, the numbers are those of the pages, and nobody sees a row that is closed for them. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES } from '@nexus/shared/permissions'
import { buildAppNav, type SidebarCounts } from './app-nav'
import { rowsFor } from './railRights'
import { resolveActiveNav } from './app-rail-active'

const menu = (counts: SidebarCounts = {}) => buildAppNav(counts, { amazon: true, ebay: true })
const row = (label: string, rows = menu()) => rows.find((r) => r.label === label)
const lines = (label: string, rows = menu()) => row(label, rows)?.children?.map((c) => c.label)
const flat = () => menu().flatMap((r) => [r.href, ...(r.children ?? []).flatMap((c) => [c.href, ...(c.children ?? []).map((m) => m.href)])])

describe('the main menu', () => {
  it('Channels and Settings are the two last rows, with their lines', () => {
    expect(menu().slice(-2).map((r) => r.label)).toEqual(['Channels', 'Settings'])
    expect(lines('Channels')).toEqual(['Activity', 'Field mapping', 'Reconciliation'])
    expect(lines('Settings')).toEqual(['Change history', 'Deleted'])
    expect(lines('Products')).toEqual(['Categories', 'Bulk Operations'])
    expect(row('Returns')!.children).toBeUndefined()
  })
  it('each page has one row', () => {
    // The groups of the Agent Fleet and the row Advertising open with their own first line (left as they are).
    const pages = flat().filter((h) => !h.startsWith('/fleet') && !h.startsWith('/marketing/ads'))
    expect(new Set(pages).size).toBe(pages.length)
    for (const old of ['/inbox', '/sync-logs', '/dashboard/health', '/sync-logs/outbound-queue', '/settings/channels', '/audit-log', '/admin/recycle-bin', '/products/drafts', '/fulfillment/returns/policies']) expect(pages).not.toContain(old)
  })
  it.each(['/channels', '/channels/activity', '/channels/mapping', '/reconciliation', '/settings/history'])('%s is a page', (path) => {
    expect(existsSync(join(__dirname, '..', path, 'page.tsx'))).toBe(true)
  })
  it('the numbers are those of the pages; nothing to do and "not read" show none', () => {
    const full = menu({ channels: { toSolve: 3 }, returns: { toDo: 6 } })
    expect(row('Channels', full)).toMatchObject({ badge: 3, indicator: 'action' })
    expect(row('Returns', full)).toMatchObject({ badge: 6, indicator: 'action' })
    for (const none of [menu(), menu({ channels: { toSolve: null }, returns: { toDo: null } }), menu({ channels: { toSolve: 0 }, returns: { toDo: 0 } })]) {
      for (const label of ['Channels', 'Returns']) expect([row(label, none)!.badge, row(label, none)!.indicator]).toEqual([undefined, undefined])
    }
  })
  it('the right row lights', () => {
    expect(resolveActiveNav(menu(), '/channels')).toEqual({ href: '/channels', depth: 1 })
    expect(resolveActiveNav(menu(), '/channels/mapping/impact/x')).toEqual({ href: '/channels/mapping', depth: 2 })
    expect(resolveActiveNav(menu(), '/settings/team')).toEqual({ href: '/settings', depth: 1 })
    expect(resolveActiveNav(menu(), '/settings/history')).toEqual({ href: '/settings/history', depth: 2 })
  })
})

describe('who sees which row', () => {
  const seen = (...rights: string[]) => rowsFor(menu(), (r) => rights.includes(r))
  it('🔴 somebody with the change history and without the settings: "Settings" leads to the change history, never to a closed page', () => {
    const rows = seen('audit.view')
    expect(row('Settings', rows)).toMatchObject({ href: '/settings/history' })
    expect(lines('Settings', rows)).toEqual(['Change history', 'Deleted'])
    expect(row('Channels', rows)).toBeUndefined()
  })
  it('Agent Fleet: only pages that do something; no row of a page that is only a plan', () => {
    const fleet = menu().find((row) => row.label === 'Agent Fleet')!
    const pages = fleet.children!.flatMap((group) => group.children!.map((page) => page.href))
    expect(pages).toEqual(['/fleet', '/fleet/approvals', '/fleet/activity', '/fleet/map', '/fleet/workers', '/fleet/workflows', '/fleet/assignments', '/fleet/controls'])
    // A group opens its own first page.
    for (const group of fleet.children!) expect(group.href).toBe(group.children![0].href)
  })
  it('the settings without the change history: the row, and no line under it', () => {
    expect(row('Settings', seen('pages.settings'))).toMatchObject({ href: '/settings', children: [] })
  })
  it('Channels: Activity with the right of the page, Reconciliation with that of the listings', () => {
    expect(lines('Channels', seen('pages.syncLogs'))).toEqual(['Activity'])
    expect(row('Channels', seen('pages.listings'))).toMatchObject({ href: '/reconciliation' })
    expect(row('Channels', seen('pages.syncLogs', 'pages.listings', 'pages.settings'))).toMatchObject({ href: '/channels' })
  })
  it('🔴 an Operations Manager opens Field mapping; the roles without the right to the catalog do not', () => {
    const can = (role: keyof typeof SYSTEM_ROLES) => { const all = SYSTEM_ROLES[role].permissions as readonly string[]; return (right: string) => all.includes(right) }
    const mapping = (role: keyof typeof SYSTEM_ROLES) => lines('Channels', rowsFor(menu(), can(role)))!.includes('Field mapping')
    expect(mapping('OPS_MANAGER')).toBe(true)
    for (const role of ['FULFILLMENT', 'FINANCE', 'VIEWER'] as const) expect([role, mapping(role)]).toEqual([role, false])
  })
})
