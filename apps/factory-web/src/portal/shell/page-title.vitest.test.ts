import { afterEach, describe, expect, it, vi } from 'vitest'

/** Glitch hunt gh-b-16 (B28): a portal tab names its page in the reader's own language, as its menu row names it for them. */

const state = vi.hoisted(() => ({ facts: null as unknown, cookie: undefined as string | undefined }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'factory_locale' && state.cookie !== undefined ? { name, value: state.cookie } : undefined) }),
  headers: async () => new Headers(),
}))
// PR-21: the person's language and kinds (server.ts loadPortalTitleFacts; null: nobody signed in).
vi.mock('./server', () => ({ loadPortalTitleFacts: async () => state.facts }))

const { portalTitle, portalTitleKey } = await import('./page-title')

const ORDERS = { SUPPLIER: 'portal:nav.purchaseOrders', other: 'portal:nav.orders' } as const
const signedIn = (locale: 'en' | 'it', partnerKind: string) => ({ locale, kinds: [partnerKind] })

afterEach(() => {
  state.facts = null
  state.cookie = undefined
})

describe('portalTitle — the reader\'s language and their own menu words', () => {
  it('the same address says what the reader\'s menu row says: a supplier\'s Purchase orders, a customer\'s Orders', async () => {
    expect(portalTitleKey(ORDERS, ['SUPPLIER'])).toBe('portal:nav.purchaseOrders')
    expect(portalTitleKey(ORDERS, ['CUSTOMER'])).toBe('portal:nav.orders')
    expect(portalTitleKey(ORDERS, [])).toBe('portal:nav.orders')
    expect(portalTitleKey('portal:nav.documents', ['SUPPLIER'])).toBe('portal:nav.documents')
    state.facts = signedIn('en', 'SUPPLIER')
    expect(await portalTitle(ORDERS)()).toEqual({ title: 'Purchase orders · Nexus Factory' })
    state.facts = signedIn('it', 'CUSTOMER')
    expect(await portalTitle(ORDERS)()).toEqual({ title: 'Ordini · Nexus Factory' })
  })

  it('the reader\'s language wins over the cookie; nobody signed in: the request\'s language', async () => {
    state.cookie = 'it'
    state.facts = signedIn('en', 'CUSTOMER')
    expect(await portalTitle('portal:nav.documents')()).toEqual({ title: 'Documents · Nexus Factory' })
    state.facts = null
    expect(await portalTitle('portal:nav.documents')()).toEqual({ title: 'Documenti · Nexus Factory' })
    state.cookie = 'en'
    expect(await portalTitle('portal:nav.documents')()).toEqual({ title: 'Documents · Nexus Factory' })
  })
})
