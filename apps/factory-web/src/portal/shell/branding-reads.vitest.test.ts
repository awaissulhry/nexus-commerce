import type { ReactElement } from 'react'
import type { PublicBranding } from '@nexus/factory-domain/branding/contracts'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { brandingKeeper } from './branding-keeper'

/**
 * PR-15 (the video copy's api.log, 2026-12-20: `GET /branding/public/:companyId` answered 429 — the customer portal read it 31 times
 * in one minute from one address). Every server render of a portal page read it: the frame's and every page's tab title, which
 * Next renders for each portal link it prefetches. Now the frame alone asks, and a company's branding is read once a minute for
 * everyone. The real frame (the `/p/<party>` layout) and tab titles, the API answered by a fake fetch that counts the reads.
 */

const PORTAL_COOKIE = '__Host-factory_portal'
const state = vi.hoisted(() => ({ companyId: '', accent: '#0b3d91', fail: false, brandingReads: [] as { url: string; cookie: string | null }[] }))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === '__Host-factory_portal' ? { name, value: 'portal-session' } : undefined) }),
  headers: async () => new Headers(),
}))

const companyIds = ['0191f3a0-0000-7000-8000-00000000c001', '0191f3a0-0000-7000-8000-00000000c002', '0191f3a0-0000-7000-8000-00000000c003', '0191f3a0-0000-7000-8000-00000000c004']
const legal = { name: 'Officina Demo S.r.l.', lines: [] }
const meOf = (companyId: string) => ({
  user: { id: 'u1', email: 'buyer@example.com', displayName: 'Buyer', locale: 'en', partnerKind: 'CUSTOMER', accessUntil: null },
  party: { id: '0191f3a0-0000-7000-8000-0000000000a1', name: 'Seed Racing', code: 'SEED', kinds: ['CUSTOMER'] },
  company: { id: companyId, code: 'OD', name: 'Officina Demo', legal: { it: legal, en: legal } },
  session: { id: 's1', createdAt: '2026-12-20T10:00:00.000Z', idleExpiresAt: '2026-12-20T12:00:00.000Z', absoluteExpiresAt: '2026-12-21T10:00:00.000Z', stepUpUntil: null },
  preview: false,
  terms: null,
  termsDue: false,
  permissions: [],
})
const brandingOf = (companyId: string, accentColour: string): PublicBranding => ({ companyId, name: 'Portale Demo', companyName: 'Officina Demo', logoPath: null, logoDarkPath: null, accentColour })

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fakeApi = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  const cookie = new Headers(init?.headers).get('cookie')
  if (url.endsWith('/portal/me')) return cookie?.includes(`${PORTAL_COOKIE}=`) ? json(200, meOf(state.companyId)) : json(401, { error: { code: 'unauthenticated', message: 'Sign in.' } })
  if (url.includes('/branding/public/')) {
    state.brandingReads.push({ url, cookie })
    if (state.fail) return json(429, { error: { code: 'rate_limited', message: 'Too many requests from this address in a minute.' } })
    return json(200, { branding: brandingOf(url.split('/').pop()!, state.accent) })
  }
  return json(404, { error: { code: 'not_found', message: url } })
})

const savedApiUrl = process.env.FACTORY_API_URL
beforeAll(() => {
  process.env.FACTORY_API_URL = 'http://127.0.0.1:65530'
  vi.stubGlobal('fetch', fakeApi)
})
afterAll(() => {
  vi.unstubAllGlobals()
  if (savedApiUrl === undefined) delete process.env.FACTORY_API_URL
  else process.env.FACTORY_API_URL = savedApiUrl
})
afterEach(() => {
  vi.useRealTimers()
  state.brandingReads = []
  state.accent = '#0b3d91'
  state.fail = false
})

const layoutModule = await import('../../app/(portal)/p/[party]/layout')
const { portalTitle } = await import('./page-title')

/** One server render of the frame (what a page load, a refresh or a navigation's frame renders): the branding it hands the shell. */
async function frame(): Promise<PublicBranding | null> {
  const element = (await layoutModule.default({ children: null, params: Promise.resolve({ party: 'SEED' }) })) as ReactElement<{ children: ReactElement<{ branding: PublicBranding | null }> }>
  return element.props.children.props.branding
}

describe('PR-15: the portal reads its company’s branding once, not in every render', () => {
  it('a page load and the tab titles of the 20 portal links Next prefetches: one read (on main 22)', async () => {
    state.companyId = companyIds[0]!
    expect(await frame()).toMatchObject({ companyId: companyIds[0], accentColour: '#0b3d91' })
    await layoutModule.generateMetadata()
    for (let link = 0; link < 20; link++) await portalTitle('portal:nav.documents')()
    expect(state.brandingReads).toHaveLength(1)
    // A public read: no cookie travels with it (the session read keeps the portal cookie).
    expect(state.brandingReads[0]!.cookie).toBeNull()
  })

  it('31 page loads in one minute from one office read it once; a minute later the next load reads again and shows a saved change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-20T22:00:00.000Z'))
    state.companyId = companyIds[1]!
    for (let load = 0; load < 31; load++) expect((await frame())?.accentColour).toBe('#0b3d91')
    expect(state.brandingReads).toHaveLength(1)
    state.accent = '#a01010'
    vi.setSystemTime(new Date('2026-12-20T22:00:59.000Z'))
    expect((await frame())?.accentColour).toBe('#0b3d91')
    vi.setSystemTime(new Date('2026-12-20T22:01:00.000Z'))
    expect((await frame())?.accentColour).toBe('#a01010')
    expect(state.brandingReads).toHaveLength(2)
  })

  it('page loads that arrive together share one read', async () => {
    state.companyId = companyIds[2]!
    const frames = await Promise.all(Array.from({ length: 5 }, () => frame()))
    expect(frames.map((branding) => branding?.companyId)).toEqual(Array(5).fill(companyIds[2]))
    expect(state.brandingReads).toHaveLength(1)
  })

  it('a refused read keeps the last good branding; with none the frame draws the name (null) and the next load asks again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-20T23:00:00.000Z'))
    state.companyId = companyIds[3]!
    state.fail = true
    expect(await frame()).toBeNull()
    expect(await frame()).toBeNull()
    expect(state.brandingReads).toHaveLength(2)
    state.fail = false
    expect((await frame())?.accentColour).toBe('#0b3d91')
    vi.setSystemTime(new Date('2026-12-20T23:05:00.000Z'))
    state.fail = true
    expect((await frame())?.accentColour).toBe('#0b3d91')
    expect(state.brandingReads).toHaveLength(4)
  })
})

describe('brandingKeeper', () => {
  it('keeps at most maxCompanies companies; the oldest goes first', async () => {
    let reads = 0
    const keeper = brandingKeeper({ maxAgeMs: 60_000, now: () => 0, maxCompanies: 2 })
    const read = (id: string) => () => {
      reads++
      return Promise.resolve(brandingOf(id, '#0b3d91'))
    }
    for (const id of companyIds.slice(0, 3)) await keeper.get(id, read(id))
    expect(reads).toBe(3)
    await keeper.get(companyIds[2]!, read(companyIds[2]!))
    await keeper.get(companyIds[1]!, read(companyIds[1]!))
    expect(reads).toBe(3)
    await keeper.get(companyIds[0]!, read(companyIds[0]!))
    expect(reads).toBe(4)
  })

  it('a read that throws at once is a failed read, never a thrown one', async () => {
    const keeper = brandingKeeper({ maxAgeMs: 60_000 })
    await expect(
      keeper.get(companyIds[0]!, () => {
        throw new TypeError('no API address')
      }),
    ).resolves.toBeNull()
  })
})
