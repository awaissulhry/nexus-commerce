import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { PUBLIC_PREFIXES } from './lib/auth/public-paths'

let proxy: typeof import('./proxy').proxy
beforeAll(async () => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1'); vi.resetModules(); proxy = (await import('./proxy')).proxy })
afterAll(() => vi.unstubAllEnvs())

const at = (path: string) => proxy(new NextRequest(`https://web.example.test${path}`))

it('sends a business page with no profile in its URL to the profile picker (the control: a redirect is visible)', () => {
  const response = at('/settings/channels')
  expect(response.status).toBe(307)
  expect(new URL(response.headers.get('location')!).pathname).toBe('/profiles')
})

// 2026-09-29 — on Railway, `next start` sees its own address (https://localhost:3000) as request.url, while the browser
// is on the public host. A link without a profile then lost the referring profile and landed on the picker.
const behindProxy = (path: string, referer: string) => proxy(new NextRequest(`https://localhost:3000${path}`, { headers: { host: 'web.example.test', referer } }))

it('keeps the referring profile for a link without one when the server only knows its own address', () => {
  const response = behindProxy('/products/p1/edit/studio', 'https://web.example.test/w/ws_test123/products')
  expect(response.status).toBe(307)
  expect(new URL(response.headers.get('location')!, 'https://localhost:3000').pathname).toBe('/w/ws_test123/products/p1/edit/studio')
})

it('never takes a profile from another site’s page', () => {
  const response = behindProxy('/products/p1/edit/studio', 'https://other.example.test/w/ws_test123/products')
  expect(new URL(response.headers.get('location')!, 'https://localhost:3000').pathname).toBe('/profiles')
})

// 2026-09-16 — eBay returns the seller here with `code` + `state`. With profiles on, the proxy sent it
// to the profile picker, the code was dropped, and no eBay account could be connected.
it('lets eBay’s return page through with its code and state', () => {
  const response = at('/settings/channels/ebay-callback?code=c&state=s')
  expect(response.headers.get('location')).toBeNull()
  expect(response.headers.get('x-middleware-next')).toBe('1')
})

it('never sends a page reachable without a session to the profile picker', () => {
  expect(PUBLIC_PREFIXES.length).toBeGreaterThan(0)
  for (const prefix of PUBLIC_PREFIXES) {
    const path = prefix.endsWith('/') ? `${prefix}probe` : prefix
    expect(at(path).headers.get('location'), path).toBeNull()
  }
})

// 2026-09-30 — sign-in lands on a page with no profile through a client-side navigation, which Next sends as a React
// Server Component request carrying `_rsc`. That marker went into `next`, and the address bar showed it.
it('keeps Next’s `_rsc` out of the picker’s `next`, and keeps the page’s own query', () => {
  const rsc = proxy(new NextRequest('https://web.example.test/dashboard/overview?_rsc=TvnZkL2Whu58I-dd', { headers: { rsc: '1' } }))
  expect(rsc.status).toBe(307)
  const location = new URL(rsc.headers.get('location')!)
  expect(location.pathname).toBe('/profiles')
  expect(location.search).toBe('?next=%2Fdashboard%2Foverview')
  const withQuery = new URL(at('/products?search=SKU&_rsc=abc').headers.get('location')!)
  expect(withQuery.searchParams.get('next')).toBe('/products?search=SKU')
  // The control: a page's own query was always kept.
  expect(new URL(at('/products?search=SKU').headers.get('location')!).searchParams.get('next')).toBe('/products?search=SKU')
})

// 2026-12-11 — Outbound's old root addresses redirect here, before any page renders (a redirect() thrown from the
// page left a discarded render whose dev timing React replayed: "'OutboundPage' cannot have a negative time stamp").
it('sends Outbound’s old root addresses to today’s address, keeping the business and dropping Next’s _rsc', () => {
  const drawer = at('/w/ws_test123/fulfillment/outbound?drawer=o1&_rsc=abc')
  expect(drawer.status).toBe(307)
  const to = new URL(drawer.headers.get('location')!)
  expect(to.pathname + to.search).toBe('/w/ws_test123/fulfillment/outbound?order=o1')
  const tab = new URL(at('/w/ws_test123/fulfillment/outbound?tab=shipments&search=1Z9').headers.get('location')!)
  expect(tab.pathname + tab.search).toBe('/w/ws_test123/fulfillment/outbound/shipments?search=1Z9')
})

it('leaves today’s Outbound addresses and a write alone (the control)', () => {
  expect(at('/w/ws_test123/fulfillment/outbound?order=o1').headers.get('x-middleware-rewrite')).toContain('/fulfillment/outbound?order=o1')
  expect(at('/w/ws_test123/fulfillment/outbound/shipments?drawer=o1').headers.get('location')).toBeNull()
  const post = proxy(new NextRequest('https://web.example.test/w/ws_test123/fulfillment/outbound?drawer=o1', { method: 'POST' }))
  expect(post.headers.get('location')).toBeNull()
})

// 2026-12-25 — a signed-out person who opened a link of a mail came to "Choose a business" and then to the bare page: the sign-in
// knew neither the business nor the query.
it('tells the page the whole address the browser shows, so that the sign-in comes back to it; nobody else can set it', () => {
  const response = proxy(new NextRequest('https://web.example.test/w/ws_test123/messages?chat=c1&_rsc=abc', { headers: { 'x-nexus-page-address': '//other.example.test' } }))
  expect(response.headers.get('x-middleware-request-x-nexus-page-address')).toBe('/w/ws_test123/messages?chat=c1')
})

it('a link cut in the middle of a letter opens a page that can say so, not an error of the server', () => {
  const response = at('/r/%E0%A4%A/positive')
  expect(response.status).toBe(307)
  const to = new URL(response.headers.get('location')!)
  expect(to.pathname).toBe('/r/%25E0%25A4%25A/positive')
  // The way on is the usual one: no second redirect.
  expect(at(to.pathname).headers.get('location')).toBeNull()
})
