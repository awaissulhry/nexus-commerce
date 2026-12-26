/**
 * A report shared with a link opens for somebody without an account, and nothing else does: one address, one read, no search engine. The API's
 * half of it stands in apps/api/src/routes/reporting-money.vitest.test.ts.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { metadata } from '../../app/shared/report/layout'
import { isIdentityPath } from '../workspaces/paths'
import { isPublicPath } from './public-paths'

let proxy: typeof import('../../proxy').proxy
beforeAll(async () => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1'); vi.resetModules(); proxy = (await import('../../proxy')).proxy })
afterAll(() => vi.unstubAllEnvs())
const goes = (address: string) => { const r = proxy(new NextRequest(`https://web.example.test${address}`)); return [r.status, r.headers.get('location')] }
const text = (file: string) => readFileSync(path.join(__dirname, '../..', file), 'utf8')

describe('a shared report', () => {
  it('🔴 opens without a login and without a business profile', () => {
    expect([isPublicPath('/shared/report/abc'), isIdentityPath('/shared/report/abc')]).toEqual([true, true])
    expect(goes('/shared/report/w.business-a.abc')).toEqual([200, null])
  })
  it.each(['/shared', '/shared/report', '/shared/reports/abc', '/shared/other/abc', '/marketing/ads/reporting', '/marketing/ads/reporting/campaign', '/w/business-a/shared/report/abc'])('%s still asks for a login', (address) => expect(isPublicPath(address)).toBe(false))
  it('🔴 no search engine keeps it, and no other site is told its address', () => expect(metadata).toMatchObject({ robots: { index: false, follow: false }, referrer: 'no-referrer' }))
  it('the page asks one thing, and has no way into the console', () => {
    const page = text('app/shared/report/[token]/page.tsx'), from = [...page.matchAll(/from '([^']+)'/g)].map((m) => m[1])
    expect(from).toEqual(['react', 'react', 'lucide-react', '@/app/marketing/ads/reporting/shares-api'])
    expect(page.match(/\bfetch\w*\(/g)).toEqual(['fetchSharedReport(']); expect(page).not.toMatch(/href=|useRouter|localStorage/)
  })
  it('and the frame of the console is not drawn around it', () => expect(text('components/layout/AppShell.tsx')).toMatch(/NO_CHROME_PREFIXES = \[[^\]]*'\/shared'/))
})
