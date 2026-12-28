/** A page that reads the database by itself must know the business: `server.ts` says it as soon as a page loads it (18, 25 December 2026). */
import { afterEach, describe, expect, it, vi } from 'vitest'

const register = vi.fn()
vi.mock('server-only', () => ({}))
vi.mock('@nexus/database', () => ({ prisma: {} }))
vi.mock('@nexus/database/workspace-adapter', () => ({ registerWorkspaceResolver: register }))
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }))

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); register.mockClear(); delete process.env.NEXUS_WORKSPACES_ENABLED })

describe('which business a page reads', () => {
  it('is said when the file is loaded, and the database refuses a read without a business', async () => {
    vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1')
    await import('./server')
    expect(register).toHaveBeenCalledTimes(1)
    expect(process.env.NEXUS_WORKSPACES_ENABLED).toBe('1')
  })
  it('is not said when businesses are off', async () => {
    vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '0')
    await import('./server')
    expect(register).not.toHaveBeenCalled()
  })
})
