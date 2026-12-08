import { afterEach, describe, expect, it, vi } from 'vitest'

/** Glitch hunt gh-b-16 (B28): a portal tab names its page in the reader's own language, as its menu row names it for them. */

const state = vi.hoisted(() => ({ load: { kind: 'signed_out' } as unknown, cookie: undefined as string | undefined }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'factory_locale' && state.cookie !== undefined ? { name, value: state.cookie } : undefined) }),
  headers: async () => new Headers(),
}))
vi.mock('./server', () => ({ loadPortalSession: async () => state.load }))

const { portalTitle, portalTitleKey } = await import('./page-title')

const ORDERS = { SUPPLIER: 'portal:nav.purchaseOrders', other: 'portal:nav.orders' } as const
const signedIn = (locale: string, partnerKind: string) => ({ kind: 'signed_in', me: { user: { locale, partnerKind }, party: { kinds: [partnerKind] } }, branding: null })

afterEach(() => {
  state.load = { kind: 'signed_out' }
  state.cookie = undefined
})

describe('portalTitle — the reader\'s language and their own menu words', () => {
  it('the same address says what the reader\'s menu row says: a supplier\'s Purchase orders, a customer\'s Orders', async () => {
    expect(portalTitleKey(ORDERS, ['SUPPLIER'])).toBe('portal:nav.purchaseOrders')
    expect(portalTitleKey(ORDERS, ['CUSTOMER'])).toBe('portal:nav.orders')
    expect(portalTitleKey(ORDERS, [])).toBe('portal:nav.orders')
    expect(portalTitleKey('portal:nav.documents', ['SUPPLIER'])).toBe('portal:nav.documents')
    state.load = signedIn('en', 'SUPPLIER')
    expect(await portalTitle(ORDERS)()).toEqual({ title: 'Purchase orders · Nexus Factory' })
    state.load = signedIn('it', 'CUSTOMER')
    expect(await portalTitle(ORDERS)()).toEqual({ title: 'Ordini · Nexus Factory' })
  })

  it('the reader\'s language wins over the cookie; nobody signed in: the request\'s language', async () => {
    state.cookie = 'it'
    state.load = signedIn('en', 'CUSTOMER')
    expect(await portalTitle('portal:nav.documents')()).toEqual({ title: 'Documents · Nexus Factory' })
    state.load = { kind: 'signed_out' }
    expect(await portalTitle('portal:nav.documents')()).toEqual({ title: 'Documenti · Nexus Factory' })
    state.cookie = 'en'
    expect(await portalTitle('portal:nav.documents')()).toEqual({ title: 'Documents · Nexus Factory' })
  })
})
