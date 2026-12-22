import type { ReactElement } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { titleKeeper } from './title-keeper'

/**
 * PR-21 (PR-15's find, #3338): every server render of a portal page's tab title (generateMetadata → portalTitle) read
 * `GET /portal/me`, and Next renders a page's metadata for each portal link in view when it prefetches it (a request with the head
 * only: no layout, no page, as there is no loading boundary). One page load read it about 22 times, each against the person's 300
 * a minute. Now a title takes the person's language and kinds from their session's last read, at most TITLE_FACTS_MAX_AGE_MS old
 * (title-keeper.ts), and the frame still reads the session in every real render. The real frame and tab titles; the API is a fake
 * fetch that counts the session reads and names the session cookie each one carried.
 */

const state = vi.hoisted(() => ({ cookie: undefined as string | undefined, refused: new Set<string>(), unavailable: new Set<string>(), meReads: [] as (string | null)[] }))

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === '__Host-factory_portal' && state.cookie !== undefined ? { name, value: state.cookie } : undefined) }),
  headers: async () => new Headers(),
}))

interface Person {
  readonly locale: 'en' | 'it'
  readonly kind: 'CUSTOMER' | 'SUPPLIER'
  readonly party: string
  readonly companyId: string
}
const people = new Map<string, Person>()
/** A signed-in person: their session cookie's value. */
const signIn = (cookie: string, person: Person): string => {
  people.set(cookie, person)
  state.cookie = cookie
  return cookie
}
const BRAND_1 = '0191f3a0-0000-7000-8000-00000000c101'
const BRAND_2 = '0191f3a0-0000-7000-8000-00000000c102'
const legal = { name: 'Officina Demo S.r.l.', lines: [] }
const meOf = (person: Person) => ({
  user: { id: `u-${person.party}`, email: 'buyer@example.com', displayName: 'Buyer', locale: person.locale, partnerKind: person.kind, accessUntil: null },
  party: { id: '0191f3a0-0000-7000-8000-0000000000a1', name: person.party, code: person.party, kinds: [person.kind] },
  company: { id: person.companyId, code: 'OD', name: 'Officina Demo', legal: { it: legal, en: legal } },
  session: { id: 's1', createdAt: '2026-12-21T10:00:00.000Z', idleExpiresAt: '2026-12-21T12:00:00.000Z', absoluteExpiresAt: '2026-12-22T10:00:00.000Z', stepUpUntil: null },
  preview: false,
  terms: null,
  termsDue: false,
  permissions: [],
})

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fakeApi = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  if (url.endsWith('/portal/me')) {
    const session = new Headers(init?.headers).get('cookie')?.match(/__Host-factory_portal=([^;]+)/)?.[1] ?? null
    state.meReads.push(session)
    if (session !== null && state.unavailable.has(session)) return json(503, { error: { code: 'unavailable', message: 'Try again.' } })
    const person = session === null || state.refused.has(session) ? undefined : people.get(session)
    return person ? json(200, meOf(person)) : json(401, { error: { code: 'unauthenticated', message: 'Sign in.' } })
  }
  if (url.includes('/branding/public/')) {
    return json(200, { branding: { companyId: url.split('/').pop(), name: 'Portale Demo', companyName: 'Officina Demo', logoPath: null, logoDarkPath: null, accentColour: null } })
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
  state.cookie = undefined
  state.meReads = []
})

const layoutModule = await import('../../app/(portal)/p/[party]/layout')
const { portalTitle } = await import('./page-title')
const { TITLE_FACTS_MAX_AGE_MS } = await import('./server')

const ORDERS = { SUPPLIER: 'portal:nav.purchaseOrders', other: 'portal:nav.orders' } as const

/** One real render of the frame (a page load, a refresh): the person's shell, or the gate (sign in first / another address). */
async function frame(party: string): Promise<string> {
  const element = (await layoutModule.default({ children: null, params: Promise.resolve({ party }) })) as ReactElement<{ children: ReactElement<{ me?: unknown; kind?: string }> }>
  const inner = element.props.children.props
  return inner.me ? 'shell' : `gate:${inner.kind}`
}
/** The tab title Next renders for one portal link it prefetches (a request with the head only). */
const title = async (keys: Parameters<typeof portalTitle>[0] = ORDERS) => (await portalTitle(keys)()).title

describe('PR-21: a portal tab title does not read the session for every link Next prefetches', () => {
  it('a page load and the tab titles of the 20 portal links in view: one session read (on main 22)', async () => {
    const session = signIn('session-load', { locale: 'en', kind: 'SUPPLIER', party: 'SEED', companyId: BRAND_1 })
    expect(await frame('SEED')).toBe('shell')
    await layoutModule.generateMetadata()
    const titles: string[] = []
    for (let link = 0; link < 20; link++) titles.push(String(await title(link % 2 === 0 ? ORDERS : 'portal:nav.documents')))
    expect(state.meReads).toEqual([session])
    // Still the person's own language and menu words.
    expect(new Set(titles)).toEqual(new Set(['Purchase orders · Nexus Factory', 'Documents · Nexus Factory']))
  })

  it('links prefetched without a page load (after a move in the portal the frame does not render) share one read', async () => {
    const session = signIn('session-move', { locale: 'it', kind: 'CUSTOMER', party: 'SEED', companyId: BRAND_1 })
    const titles = await Promise.all(Array.from({ length: 20 }, () => title()))
    expect(titles).toEqual(Array(20).fill('Ordini · Nexus Factory'))
    expect(state.meReads).toEqual([session])
  })

  it('another person’s cookie never gets the first person’s language or menu words, nor theirs a brand’s', async () => {
    const supplier = signIn('session-brand-1', { locale: 'en', kind: 'SUPPLIER', party: 'SEED', companyId: BRAND_1 })
    expect(await frame('SEED')).toBe('shell')
    expect(await title()).toBe('Purchase orders · Nexus Factory')
    const customer = signIn('session-brand-2', { locale: 'it', kind: 'CUSTOMER', party: 'OTHR', companyId: BRAND_2 })
    expect(await title()).toBe('Ordini · Nexus Factory')
    // The second person's own page load: their frame, and the first person's address is not theirs.
    expect(await frame('OTHR')).toBe('shell')
    expect(await frame('SEED')).toBe('gate:other')
    state.cookie = supplier
    expect(await title()).toBe('Purchase orders · Nexus Factory')
    // Every read carried the session it was made for; the first person's titles needed no second read.
    expect(state.meReads).toEqual([supplier, customer, customer, customer])
  })

  it('a session ended by the office: the next real render is refused at once, and the titles stop with it; signed out: no read', async () => {
    const session = signIn('session-revoked', { locale: 'en', kind: 'SUPPLIER', party: 'SEED', companyId: BRAND_1 })
    expect(await frame('SEED')).toBe('shell')
    expect(await title()).toBe('Purchase orders · Nexus Factory')
    // Revoked by the office: the browser still sends its cookie. The frame reads the session in every real render: refused now,
    // well inside the titles' few seconds.
    state.refused.add(session)
    expect(await frame('SEED')).toBe('gate:sign-in')
    // The refusal took the person's facts away: a title reads again, is refused too, and speaks the request's language.
    expect(await title()).toBe('Ordini · Nexus Factory')
    expect(state.meReads).toEqual([session, session, session])
    // Signed out: the browser holds no portal cookie. The frame still asks (and is refused); a title needs no read at all.
    state.cookie = undefined
    expect(await frame('SEED')).toBe('gate:sign-in')
    expect(await title()).toBe('Ordini · Nexus Factory')
    expect(state.meReads).toEqual([session, session, session, null])
  })

  it('the bound: a title uses a read at most 5 seconds old; a refused or failed read is never kept', async () => {
    expect(TITLE_FACTS_MAX_AGE_MS).toBe(5_000)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-21T09:00:00.000Z'))
    const session = signIn('session-bound', { locale: 'en', kind: 'SUPPLIER', party: 'SEED', companyId: BRAND_1 })
    expect(await frame('SEED')).toBe('shell')
    // Revoked with no frame render since: a title may still say the person's words for what is left of the 5 seconds…
    state.refused.add(session)
    vi.setSystemTime(new Date('2026-12-21T09:00:04.999Z'))
    expect(await title()).toBe('Purchase orders · Nexus Factory')
    expect(state.meReads).toEqual([session])
    // …and not after.
    vi.setSystemTime(new Date('2026-12-21T09:00:05.000Z'))
    expect(await title()).toBe('Ordini · Nexus Factory')
    expect(await title()).toBe('Ordini · Nexus Factory')
    expect(state.meReads).toEqual([session, session, session])
    // An API that did not answer as it should: nothing kept, the next title asks again.
    const other = signIn('session-unavailable', { locale: 'en', kind: 'SUPPLIER', party: 'SEED', companyId: BRAND_1 })
    state.unavailable.add(other)
    expect(await title()).toBe('Ordini · Nexus Factory')
    state.unavailable.delete(other)
    expect(await title()).toBe('Purchase orders · Nexus Factory')
    expect(state.meReads.slice(3)).toEqual([other, other])
  })
})

describe('titleKeeper', () => {
  it('keeps at most maxSessions sessions, the oldest goes first; a read that fails is not kept and is the caller’s error', async () => {
    let reads = 0
    const keeper = titleKeeper<string>({ maxAgeMs: 5_000, now: () => 0, maxSessions: 2 })
    const read = (value: string) => () => {
      reads++
      return Promise.resolve(value)
    }
    for (const key of ['a', 'b', 'c']) await keeper.get(key, read(key))
    expect(reads).toBe(3)
    expect(await keeper.get('c', read('x'))).toBe('c')
    expect(await keeper.get('b', read('x'))).toBe('b')
    expect(reads).toBe(3)
    expect(await keeper.get('a', read('a'))).toBe('a')
    expect(reads).toBe(4)
    await expect(keeper.get('d', () => Promise.reject(new TypeError('no API address')))).rejects.toThrow('no API address')
    expect(await keeper.get('d', read('d'))).toBe('d')
    expect(reads).toBe(5)
  })
})
