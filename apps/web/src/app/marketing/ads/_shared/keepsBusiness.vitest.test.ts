/**
 * Links of the ads pages keep the business. Without `/w/<id>` in the address the server reads the business from the page
 * the person came from; "Open" on a campaign row opens a new tab that does not say where it came from, so it landed on
 * the business picker. Here the address itself carries the business. The rule for every file: scripts/check-workspace-links.mjs.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const BUSINESS = 'business_a'
const redirect = vi.fn()
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => `/w/${BUSINESS}/marketing/ads/campaigns`,
  redirect: (to: string) => redirect(to),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-nexus-page-workspace': BUSINESS }) }))
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _p, ...rest }: { href: string; children?: unknown; prefetch?: boolean }) => createElement('a', { href, ...rest }, children as never),
}))

let cells: typeof import('./CampaignRowCells')
let rules: typeof import('./RuleColumnCells')
let inBusiness: typeof import('./inBusiness').inBusiness
beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_WORKSPACES_ENABLED', '1')
  vi.resetModules()
  cells = await import('./CampaignRowCells')
  rules = await import('./RuleColumnCells')
  ;({ inBusiness } = await import('./inBusiness'))
  // The cells bring the whole table with them: on a busy machine that alone takes longer than the usual 10 seconds.
}, 60_000)
afterAll(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('a link that opens a new tab without a referrer', () => {
  it('"Open" on a campaign row names the business', () => {
    const html = renderToStaticMarkup(createElement(cells.CampaignNameCell, { id: 'c1', name: 'Jacket Exact', status: 'ENABLED' }))
    const link = html.match(/<a [^>]*>/)?.[0] ?? ''
    expect(link).toContain(`href="/w/${BUSINESS}/marketing/ads/campaigns/c1"`)
    expect(link).toContain('target="_blank"')
    expect(link).toContain('rel="noreferrer"')
  })

  it('so does a budget rule in the same table', () => {
    const html = renderToStaticMarkup(createElement(rules.BudgetRuleCell, {
      assigned: [{ id: 'r1', name: 'Winners' }], ruleHref: (id: string) => `/marketing/ads/rules-automation/builder/budget?ruleId=${id}`,
    }))
    expect(html).toContain(`href="/w/${BUSINESS}/marketing/ads/rules-automation/builder/budget?ruleId=r1"`)
  })
})

describe('inBusiness — an address for a menu item', () => {
  it('puts the business of this tab in front, once, and only on our own pages', () => {
    vi.stubGlobal('window', { location: { pathname: `/w/${BUSINESS}/marketing/ads/dashboard` } })
    expect(inBusiness('/marketing/ads/campaigns/c1?tab=search-terms')).toBe(`/w/${BUSINESS}/marketing/ads/campaigns/c1?tab=search-terms`)
    expect(inBusiness(`/w/${BUSINESS}/marketing/ads`)).toBe(`/w/${BUSINESS}/marketing/ads`)
    expect(inBusiness('https://example.test/x')).toBe('https://example.test/x')
    vi.stubGlobal('window', { location: { pathname: '/marketing/ads/dashboard' } })
    expect(inBusiness('/marketing/ads/campaigns/c1')).toBe('/marketing/ads/campaigns/c1')
  })
})

describe('the addresses that only send you on', () => {
  it.each([
    ['/marketing/ads/dashboard', () => import('../dashboard/page'), '/marketing/ads'],
    ['/marketing/ads/account-overview', () => import('../account-overview/page'), '/marketing/ads'],
    ['/marketing/ads/ebay', () => import('../ebay/page'), '/marketing/ads?chs=ebay'],
    ['/marketing/analytics', () => import('../../analytics/page'), '/marketing/ads'],
    ['/marketing/ads/recommendations', () => import('../recommendations/page'), '/marketing/ads/suggestions?view=recommendations'],
  ])('%s keeps the business', async (_from, page, to) => {
    redirect.mockClear()
    await ((await page()).default as (p: { searchParams: Promise<object> }) => Promise<unknown>)({ searchParams: Promise.resolve({}) })
    expect(redirect).toHaveBeenCalledWith(`/w/${BUSINESS}${to}`)
  })
  it.each([
    ['/marketing/ads/account-settings', () => import('../account-settings/page'), '/marketing/ads/settings'],
    ['/marketing/ads/trust', () => import('../trust/page'), '/marketing/ads/settings?tab=trust'],
    ['/marketing/ads/reporting/pipeline', () => import('../reporting/pipeline/page'), '/marketing/ads/settings?tab=trust'],
    ['/settings/advertising', () => import('../../../settings/advertising/page'), '/marketing/ads/settings?tab=connections'],
  ])('%s is a part of Ads settings, and keeps the business', async (_from, page, to) => {
    redirect.mockClear()
    await (await page()).default({ searchParams: Promise.resolve({}) })
    expect(redirect).toHaveBeenCalledWith(`/w/${BUSINESS}${to}`)
  })
})
