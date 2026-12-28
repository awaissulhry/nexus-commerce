/**
 * Channels and Settings — who may delete for good, stop or start sending, and push to a channel.
 *
 * 🔴 WHAT THIS GUARDS. "Delete for good" hung on the right to EDIT: whoever could change an order, make a purchase order or
 * receive goods could also remove its row for ever, and `/api/outbound-queue/purge-failed` removed the proof of failed sends
 * with the right to send again. The safety switch of a channel and the drift panel's Resync (it queues a price or a stock
 * number for a channel) hung on `reports.run`, which the read-only Finance role holds.
 */
import { describe, expect, it } from 'vitest'
import { SYSTEM_ROLES } from '@nexus/shared/permissions'
import { permissionForRoute } from './permissions-manifest.js'

const right = (method: string, path: string) => permissionForRoute(method, path)

describe('deleting for good has a right of its own', () => {
  it.each([
    '/api/products/bulk-hard-delete', '/api/orders/bulk-hard-delete', '/api/fulfillment/inbound/bulk-hard-delete',
    '/api/fulfillment/shipments/bulk-hard-delete', '/api/fulfillment/purchase-orders/bulk-hard-delete',
    '/api/admin/recycle-bin/purge', '/api/outbound-queue/purge-failed', '/api/deleted/for-good', '/api/content/library/bin/delete-for-good',
  ])('%s', (path) => expect(right('POST', path)).toBe('admin.purge'))

  it('only owners and admins hold it; moving to the bin and back stays with the people of the page', () => {
    for (const role of ['OPS_MANAGER', 'FULFILLMENT', 'FINANCE', 'VIEWER'] as const) expect(SYSTEM_ROLES[role].permissions).not.toContain('admin.purge')
    expect(right('POST', '/api/orders/bulk-soft-delete')).toBe('orders.edit')
    expect(right('POST', '/api/orders/bulk-restore')).toBe('orders.edit')
    expect(right('POST', '/api/products/bulk-restore')).toBe('products.edit')
    expect(right('POST', '/api/content/library/bin/restore')).toBe('assets.manage')
  })
})

describe('what a channel gets', () => {
  it('the safety switch and the Resync need the right to work on sending, not the right to run a report', () => {
    expect(right('POST', '/api/dashboard/circuit-breakers/:channel/reset')).toBe('sync.manage')
    expect(right('POST', '/api/dashboard/stock-drift/:id/resync')).toBe('sync.manage')
    expect(SYSTEM_ROLES.FINANCE.permissions).not.toContain('sync.manage')
    expect(right('GET', '/api/dashboard/stock-drift')).toBe('analytics.view')
  })
})

describe('Today', () => {
  it('🔴 what the business sells needs the right of Insights: who packs parcels has the page, not the turnover', () => {
    for (const path of ['/api/today/sales', '/api/today/channels']) expect(right('GET', path), path).toBe('insights.view')
    for (const path of ['/api/today', '/api/today/layout']) expect(right('GET', path), path).toBe('pages.dashboard')
    expect(SYSTEM_ROLES.FULFILLMENT.permissions).toContain('pages.dashboard')
    expect(SYSTEM_ROLES.FULFILLMENT.permissions).not.toContain('insights.view')
  })
})

describe('the Channels area', () => {
  it('everybody with the page reads it; a press needs the right of what it does', () => {
    expect(right('GET', '/api/channel-desk/accounts')).toBe('pages.syncLogs')
    expect(right('GET', '/api/channel-desk/activity')).toBe('pages.syncLogs')
    expect(right('POST', '/api/channel-desk/problems/state')).toBe('sync.manage')
    expect(right('POST', '/api/channel-desk/problems/fix')).toBe('listings.edit')
    expect(right('POST', '/api/channel-desk/problems/fix/look')).toBe('pages.syncLogs')
  })
  it('the history of changes needs its own right; an Undo is checked again in the service for the thing it changes', () => {
    expect(right('GET', '/api/change-history')).toBe('audit.view')
    expect(right('GET', '/api/change-history/export')).toBe('audit.view')
    expect(right('POST', '/api/change-history/:id/undo')).toBe('audit.view')
  })
})

describe('my own account', () => {
  // 🔴 "Where you are signed in" and "Sign out" needed the right to manage security: a packer could not sign out a phone they lost.
  // The routes read and change the signed-in person's own rows only (`profile.routes.ts`).
  it('everybody sees and ends their own sign-ins, and changes their own photo', () => {
    for (const [method, path] of [['GET', '/api/settings/sessions'], ['POST', '/api/settings/sessions/:id/revoke'], ['POST', '/api/settings/sessions/revoke-all'], ['GET', '/api/settings/login-history'], ['POST', '/api/settings/profile/avatar']] as const) expect([path, right(method, path)]).toEqual([path, 'pages.dashboard'])
  })
  it('the business stays behind its own rights', () => {
    expect([right('PATCH', '/api/settings/company'), right('GET', '/api/settings/api-keys'), right('POST', '/api/settings/profile')]).toEqual(['settings.workspace.edit', 'settings.apikeys.manage', 'settings.workspace.edit'])
  })
})
