import { beforeAll, afterAll, expect, it, vi } from 'vitest'
let paths: typeof import('./paths')
beforeAll(async () => { vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1'); vi.resetModules(); paths = await import('./paths') })
afterAll(() => vi.unstubAllEnvs())

it('keeps business context in copied links but personal and public routes independent', () => {
  expect(paths.workspaceHref('business_a', '/products?search=SKU')).toBe('/w/business_a/products?search=SKU')
  for (const path of ['/settings/profile', '/settings/security', '/settings/profiles', '/profiles', '/accept-workspace-invite?token=abc', '/backend/api/products', 'https://example.test/', '//example.test/']) expect(paths.workspaceHref('business_a', path)).toBe(path)
  expect(paths.workspaceHref('business_a', '/w/business_b/products')).toBe('/w/business_b/products')
  expect(paths.workspaceFromPath('/w/business_b/products')).toBe('business_b')
  // Today is the first page: `/w/<business>`, without a slash at the end (Next would redirect once more).
  expect(paths.workspaceHref('business_a', paths.HOME)).toBe('/w/business_a')
})
it('switches sections without carrying another business’s record ID or account filter', () => {
  expect(paths.workspaceSwitchPath('/w/business_a/products/foreign-id/edit?accountId=foreign')).toBe('/products')
  expect(paths.workspaceSwitchPath('/w/business_a/channels?account=foreign&part=connection')).toBe('/channels')
  expect(paths.workspaceSwitchPath('/w/business_a/channels/activity?product=foreign')).toBe('/channels/activity')
  expect(paths.workspaceSwitchPath('/settings/profile')).toBe('/')
  expect(paths.workspaceSwitchPath('/w/business_a/messages?chat=foreign')).toBe('/messages')
  expect(paths.workspaceSwitchPath('/w/business_a/marketing/calendar?day=2026-12-25')).toBe('/marketing/calendar')
  expect(paths.workspaceSwitchPath('/w/business_a/marketing/content/aplus?doc=foreign')).toBe('/marketing/content')
  // Reviews: a rule or a product of the other business is left behind; the Reviews area stays.
  expect(paths.workspaceSwitchPath('/w/business_a/marketing/reviews/requests/rules/foreign-rule')).toBe('/marketing/reviews')
  expect(paths.workspaceSwitchPath('/w/business_a/marketing/reviews?period=7d')).toBe('/marketing/reviews')
  expect(paths.workspaceSwitchPath('/w/business_a/marketing/reviewsx')).toBe('/')
  // Advertising is a platform of its own: another business opens there too, on its first page.
  expect(paths.workspaceSwitchPath('/w/business_a/marketing/ads/campaigns/foreign-campaign?chs=ebay')).toBe('/marketing/ads')
  expect(paths.workspaceSwitchPath('/w/business_a/marketing/ads')).toBe('/marketing/ads')
  // Bulk operations (SHELL-2): a page of the area stays the area; a job of the other business is left behind.
  expect(paths.workspaceSwitchPath('/w/business_a/bulk-operations?scope=master&page=2')).toBe('/bulk-operations')
  expect(paths.workspaceSwitchPath('/w/business_a/bulk-operations/history?jobId=foreign-job')).toBe('/bulk-operations')
  expect(paths.workspaceSwitchPath('/w/business_a/bulk-operationsx')).toBe('/')
  // ISR v2 (RE-1 §1.1): Replenishment stays Replenishment; the other business's SKU window is left behind.
  expect(paths.workspaceSwitchPath('/w/business_a/fulfillment/replenishment?sku=FOREIGN-SKU')).toBe('/fulfillment/replenishment')
  expect(paths.workspaceSwitchPath('/w/business_a/fulfillment/replenishment/rules')).toBe('/fulfillment/replenishment')
})

// 2026-09-30 — after every sign-in the address read `/profiles?next=%2Fdashboard%2Foverview%3F_rsc%3D…`: the proxy built
// `next` from a client-side navigation, and Next adds `_rsc` to each of those requests.
it('drops Next’s internal `_rsc` from a destination and keeps everything else exactly as written', () => {
  expect(paths.withoutNextInternals('/dashboard/overview?_rsc=TvnZkL2Whu58I-dd')).toBe('/dashboard/overview')
  expect(paths.withoutNextInternals('/products?search=SKU%201&_rsc=abc&sort=price')).toBe('/products?search=SKU%201&sort=price')
  expect(paths.withoutNextInternals('/products?_rsc=abc&tab=a+b#top')).toBe('/products?tab=a+b#top')
  expect(paths.withoutNextInternals('/products?%5Frsc=abc')).toBe('/products')
  // Nothing internal: the very same string, spelling and all.
  for (const href of ['/products', '/products?', '/products?search=a%2Bb&search=c', '/products?rsc=1&x_rsc=2#_rsc', '/products?bad=%E0%A4%A']) {
    expect(paths.withoutNextInternals(href)).toBe(href)
  }
})

it('signs in to a same-site `next` without `_rsc`, and to Today otherwise', () => {
  expect(paths.afterSignInPath('/dashboard/overview?_rsc=TvnZkL2Whu58I-dd')).toBe('/dashboard/overview')
  expect(paths.afterSignInPath('/oauth/authorize?client_id=c&state=s')).toBe('/oauth/authorize?client_id=c&state=s')
  // A browser leaves out a tab and a line end while it reads an address: `/<tab>/example.test` is another site.
  for (const unsafe of [null, undefined, '', 'https://example.test/', '//example.test/', '/\\example.test', '/\t/example.test', '/\n/example.test', '\t//example.test', 'dashboard']) {
    expect(paths.afterSignInPath(unsafe)).toBe('/')
    expect(paths.profileEntryHref('business_a', unsafe)).toBe('/w/business_a')
  }
})

it('the sign-in comes back to exactly the page that was asked for: business, page and query', () => {
  const wanted = '/w/business_a/messages?chat=c1&view=answer'
  const login = new URL(paths.signInHref(`${wanted}&_rsc=abc`), 'https://nexus.test')
  expect(login.pathname).toBe('/login')
  expect(paths.afterSignInPath(login.searchParams.get('next'))).toBe(wanted)
  // A page without a business: first the sign-in, then the choice, then the page.
  const chooser = new URL(paths.afterSignInPath(new URL(paths.signInHref('/profiles?next=%2Fproducts%3Fsearch%3Da'), 'https://nexus.test').searchParams.get('next')), 'https://nexus.test')
  expect(paths.profileEntryHref('business_a', chooser.searchParams.get('next'))).toBe('/w/business_a/products?search=a')
})

it('a link into another business is a new page, so that no page keeps the rows of the last one in memory', () => {
  expect(paths.leavesBusiness('/w/business_b/orders?x=1', 'business_a')).toBe(true)
  for (const href of ['/w/business_a/orders', '/orders', '/profiles', '#top']) expect(paths.leavesBusiness(href, 'business_a')).toBe(false)
  expect(paths.leavesBusiness('/w/business_b/orders', null)).toBe(false)
})
