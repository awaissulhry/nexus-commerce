/**
 * 2026-12-25 — a paper or an export that the browser opens by itself (a link, a new tab) names the business.
 *
 * Such a request carries no header, and the API answered a person with two businesses {"error":"Select a business profile."}
 * instead of the invoice, the pack slip, the order to a supplier or the withdrawal form. This workspace's vitest has no DOM: the
 * page, its links and window.open are small fakes; the rule is the real one.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const WEB = 'https://shop.example.test'
const API = `${WEB}/backend`

class FakeElement {
  constructor(public href: string | null, private parent: FakeElement | null = null) {}
  closest(): FakeElement | null { return this.href !== null ? this : this.parent?.closest() ?? null }
  getAttribute() { return this.href }
  setAttribute(_name: string, value: string) { this.href = value }
}
let listeners: Record<string, Array<(event: unknown) => void>>
let opened: unknown[][]
let place: { href: string; origin: string; pathname: string }

async function install(path: string) {
  listeners = {}; opened = []
  place = { href: `${WEB}${path}`, origin: WEB, pathname: path }
  vi.stubGlobal('window', { fetch: vi.fn(), location: place, open: (...args: unknown[]) => { opened.push(args); return 'the new tab' } })
  vi.stubGlobal('document', { cookie: '', addEventListener: (kind: string, run: (event: unknown) => void) => { (listeners[kind] ??= []).push(run) } })
  vi.stubGlobal('Element', FakeElement)
  const { installAuthFetch } = await import('./install-fetch')
  installAuthFetch()
}
/** Presses the link, or a thing inside it, and says where the browser goes. */
const press = (link: FakeElement, kind = 'click', on = link) => { for (const run of listeners[kind] ?? []) run({ target: on }); return link.href }

beforeEach(() => { vi.resetModules(); vi.stubEnv('NEXT_PUBLIC_API_URL', API); vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1') })
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('🔴 a link to a paper names the business: by the mouse, the middle button, the menu, and on the icon inside it', async () => {
  await install('/w/business_one/orders/1')
  for (const kind of ['click', 'auxclick', 'contextmenu']) {
    expect(press(new FakeElement(`${API}/api/orders/1/invoice.html`), kind)).toBe(`${API}/api/orders/1/invoice.html?workspaceId=business_one`)
  }
  const link = new FakeElement(`${API}/api/returns/export.csv?ids=a,b&q=x%20y`)
  expect(press(link, 'click', new FakeElement(null, link))).toBe(`${API}/api/returns/export.csv?ids=a,b&q=x%20y&workspaceId=business_one`)
})

it('🔴 a new tab that a button opens names it too, and gives back the tab', async () => {
  await install('/w/business_one/fulfillment/outbound/pack/1')
  expect(window.open(`${API}/api/fulfillment/shipments/1/pack-slip.html`, '_blank', 'noopener')).toBe('the new tab')
  window.open()
  expect(opened).toEqual([[`${API}/api/fulfillment/shipments/1/pack-slip.html?workspaceId=business_one`, '_blank', 'noopener'], [undefined]])
})

it('🔴 the business never leaves our own API: not to another site, not to one that looks like ours, not to our own pages', async () => {
  await install('/w/business_one/orders')
  for (const href of ['https://carrier.example.test/api/label.pdf', '//carrier.example.test/backend/api/a.pdf', `${API}.example.test/api/a.pdf`, 'https://shop.example.test.other.test/backend/api/a.pdf', 'https://shop.example.test@other.test/backend/api/a.pdf',
    `http://shop.example.test/backend/api/a.pdf`, `${WEB}/backendapi/a.pdf`, `${WEB}/backend`, '/w/business_one/orders/1', 'mailto:a@example.test', 'blob:https://shop.example.test/1', '#top']) {
    expect(press(new FakeElement(href))).toBe(href)
    window.open(href)
    expect(opened.at(-1)).toEqual([href])
  }
})

it('an address that names its business already keeps it; a page without a business adds none', async () => {
  await install('/w/business_one/orders')
  const named = `${API}/api/a.pdf?workspaceId=business_two`
  expect(press(new FakeElement(named))).toBe(named)
  vi.resetModules()
  await install('/profiles')
  expect(press(new FakeElement(`${API}/api/a.pdf`))).toBe(`${API}/api/a.pdf`)
})

it('only what the browser opens to read (GET): presses on links and new tabs, never a form', async () => {
  await install('/w/business_one/orders')
  expect(Object.keys(listeners).sort()).toEqual(['auxclick', 'click', 'contextmenu'])
  const button = new FakeElement(null)
  expect(press(button)).toBeNull()
})

it('after a change of the business the same link names the new one', async () => {
  await install('/w/business_one/orders')
  const link = new FakeElement(`${API}/api/a.pdf`)
  press(link)
  place.pathname = '/w/business_two/orders'; place.href = `${WEB}${place.pathname}`
  expect(press(link)).toBe(`${API}/api/a.pdf?workspaceId=business_two`)
  expect(press(link)).toBe(`${API}/api/a.pdf?workspaceId=business_two`)
})
