import { afterEach, describe, expect, it, vi } from 'vitest'
import { isRefusal, REFUSED, sessionStep } from './session-step'

const out = { state: 'out' as const, id: null }, signedIn = (id: string) => ({ state: 'in' as const, id })

describe('a sign-in that ends while a person works', () => {
  it('puts the layer over the page of that person, and gives the same page back to them', () => {
    expect(sessionStep(null, signedIn('ann'), false)).toBe('in')
    expect(sessionStep('ann', out, false)).toBe('ended')
    expect(sessionStep('ann', signedIn('ann'), false)).toBe('same')
  })
  it('never shows the page of one person to another', () => expect(sessionStep('ann', signedIn('ben'), false)).toBe('other'))
  it('a server that does not answer says nothing about the sign-in', () => {
    expect(sessionStep('ann', { state: 'none', id: null }, false)).toBe('stay')
    expect(sessionStep(null, { state: 'none', id: null }, false)).toBe('stay')
  })
  it('nobody was here: the sign-in page; on a page that needs no sign-in there is no layer', () => {
    expect(sessionStep(null, out, false)).toBe('anon')
    expect(sessionStep('ann', out, true)).toBe('anon')
    expect(sessionStep('ann', signedIn('ben'), true)).toBe('in')
  })
  it('a wrong password is no doubt about the page behind it', () => {
    expect(isRefusal('/backend/api/orders', 401)).toBe(true)
    expect(isRefusal('/backend/api/auth/login', 401)).toBe(false)
    expect(isRefusal('/backend/api/orders', 403)).toBe(false)
  })
})

describe('how the page hears of it', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
  it('🔴 any call that is refused is a doubt; the sign-in itself and another site are not', async () => {
    vi.resetModules()
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://127.0.0.1:8130')
    const heard: string[] = []
    vi.stubGlobal('window', { fetch: async () => new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } }), location: { href: 'http://127.0.0.1:3130/orders', pathname: '/orders' }, dispatchEvent: (event: Event) => heard.push(event.type) })
    const { installAuthFetch } = await import('./install-fetch')
    installAuthFetch()
    for (const url of ['http://127.0.0.1:8130/api/auth/login', 'https://shop.example.test/api/x', 'http://127.0.0.1:8130/api/orders/needs-you']) await window.fetch(url)
    await new Promise((done) => setTimeout(done, 0))
    expect(heard).toEqual([REFUSED])
  })
})
