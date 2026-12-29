/** Everybody opens their own account: who may not open Settings gets the page without a business around it, not "You cannot open this page". */
import { beforeEach, expect, it, vi } from 'vitest'

const page = { path: '/settings/my-account', address: '/settings/my-account?find=two-step' }
vi.mock('server-only', () => ({}))
vi.mock('@nexus/database', () => ({ prisma: {} }))
vi.mock('@nexus/database/workspace-adapter', () => ({ registerWorkspaceResolver: () => {} }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-nexus-page-workspace': 'business_one', 'x-nexus-page-path': page.path, 'x-nexus-page-address': page.address }),
  cookies: async () => ({ get: () => ({ value: 'session' }) }),
}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`to ${to}`) } }))
vi.mock('pg', () => ({ Pool: class {
  on() {}
  async query(sql: string) {
    return { rows: [sql.includes('"UserSession"') ? { id: 'person', email: 'person@example.test', mfaRequired: false, mfaSatisfied: false, twoFactorEnabledAt: null } : { id: 'member', roleKeys: ['FINANCE'], permissions: ['pages.dashboard'] }] }
  }
} }))
vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1')
beforeEach(() => vi.resetModules())
const open = async (path: string, address = path) => { Object.assign(page, { path, address }); await (await import('./server')).requireWebPage() }

it('leads a person without the right for Settings to their own page', async () => {
  await expect(open('/settings/my-account', '/settings/my-account?find=two-step')).rejects.toThrow('to /settings/profile?find=two-step')
  await expect(open('/settings/my-account')).rejects.toThrow(/^to \/settings\/profile$/)
  await expect(open('/settings')).rejects.toThrow(/^to \/settings\/profile$/)
})
it('keeps every other closed page closed', async () => {
  await expect(open('/settings/alerts')).rejects.toThrow('to /403?page=%2Fsettings%2Falerts&w=business_one')
})
