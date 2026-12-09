import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The legacy /outbound page (a broken copy of this listing push queue) is gone (Outbound redesign U-A, 2026-12-09).
 * Its address is a config redirect, so the rail entry and old bookmarks land here; inside a business it keeps the business.
 */
const WEB_ROOT = join(__dirname, '..', '..', '..', '..')
const APP = join(WEB_ROOT, 'src', 'app')

interface NextRedirect { source: string; destination: string; permanent?: boolean }
const loadRedirects = async (): Promise<NextRedirect[]> => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const cfg = require(join(WEB_ROOT, 'next.config.js')) as { redirects: () => Promise<NextRedirect[]> }
  return cfg.redirects()
}

describe('legacy /outbound page', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('redirects to the listing push queue, also inside a business', async () => {
    vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1')
    const redirects = await loadRedirects()
    expect(redirects.find((r) => r.source === '/outbound')).toMatchObject({ destination: '/sync-logs/outbound-queue', permanent: true })
    expect(redirects.find((r) => r.source === '/w/:workspaceId/outbound')?.destination).toBe('/w/:workspaceId/sync-logs/outbound-queue')
    expect(existsSync(join(APP, 'outbound', 'page.tsx'))).toBe(false)
    expect(existsSync(join(APP, 'sync-logs', 'outbound-queue', 'page.tsx'))).toBe(true)
  })
})
