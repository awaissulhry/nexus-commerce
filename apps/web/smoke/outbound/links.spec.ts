/**
 * Outbound v2 ov2/links-check (P3 U19, R5 §2, board O99Links) — every link on every Outbound page goes to a real, live
 * page. The crawl opens each Outbound page at 1440 and at 390, collects every link on it, and asks each address in this
 * app for its page: 200, and not the app's "Page not found". No `#` link and no canvas (claude.ai) URL anywhere. Then a
 * sample of the cross-page links (the ONE map, _lib/outboundLinks.ts) is clicked for real.
 *
 * Read only: the crawl only follows links. Every /api request that is not a GET is blocked and fails the test, so no
 * write button can run by mistake. Shipments is crawled last (its phone part is still being changed in another branch);
 * run it alone with `--grep "links: Shipments"`.
 */
import type { Page } from '@playwright/test'
import { DESKTOP, PHONE, expect, outbound, test } from './_fixtures/test'

/** Every Outbound page with an address of its own (the pack station and a draft need an id: they are reached by links). */
const PAGES = [
  '', '/pick-list', '/pack', '/end-of-day', '/tracking',
  '/fba', '/fba?view=proposals', '/fba?view=skus', '/fba?view=runs', '/fba?view=rules', '/fba?view=rules&rule=new',
  '/fba/labels', '/mcf', '/removals', '/analytics', '/rules', '/carriers', '/routing', '/routing?tab=log',
] as const
const LAST = ['/shipments'] as const

const NOT_FOUND = 'Page not found'

/**
 * A POST a page sends by itself on load to READ, never to write: the carrier rate quote (Shipments asks it for its rows).
 * It is blocked like every other non-GET (so no carrier is ever asked from this crawl), but it does not fail the test.
 */
const READ_POSTS = [/\/fulfillment\/shipments\/bulk-rates$/]

/**
 * Blocks every /api call that is not a GET and remembers it: a write fails the test. The aborted call logs one
 * "Failed to load resource" in the console; that line is allowed, the write list is the check.
 */
async function readOnly(page: Page, fences: { allowConsoleError: (pattern: RegExp) => void }) {
  const writes: string[] = []
  const quotes: string[] = []
  fences.allowConsoleError(/^Failed to load resource: net::ERR_FAILED$/)
  await page.route(/\/api\//, async (route) => {
    const request = route.request()
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.fallback()
    const path = new URL(request.url()).pathname
    ;(READ_POSTS.some((read) => read.test(path)) ? quotes : writes).push(`${request.method()} ${path}`)
    return route.abort()
  })
  return { writes, quotes }
}

interface Found { href: string; text: string; anchorOk: boolean }

/** Every link on the page once it has drawn: its raw href and its words. */
async function linksOn(page: Page, path: string): Promise<Found[]> {
  await page.goto(outbound(path))
  await expect(page.locator('h1').first()).toBeVisible()
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {})
  await expect(page.getByText(NOT_FOUND, { exact: true })).toHaveCount(0)
  return page.locator('a[href]').evaluateAll((els) => els.map((el) => {
    const href = el.getAttribute('href') ?? ''
    return {
      href,
      text: ((el.textContent || el.getAttribute('aria-label') || '').trim()).slice(0, 60),
      // An in-page link ("Skip to main content" → #main-content) is real only when its target is on the page.
      anchorOk: href.length > 1 && href.startsWith('#') && !!document.getElementById(decodeURIComponent(href.slice(1))),
    }
  }))
}

/** Each address in this app answers 200 with a real page. Addresses of the API, other hosts and mailto are left out. */
async function expectLive(page: Page, found: Found[], from: string, checked: Map<string, string>) {
  const origin = new URL(page.url()).origin
  const bad: string[] = []
  for (const { href, text, anchorOk } of found) {
    if (anchorOk) continue
    if (href === '' || href.startsWith('#') || /claude\.ai/.test(href) || /\.dc\.html/.test(href)) { bad.push(`${from}: "${text}" → ${href || '(empty)'}`); continue }
    if (/^(mailto|tel):/.test(href)) continue
    const url = new URL(href, page.url())
    if (url.origin !== origin || url.pathname.startsWith('/api/')) continue
    const key = url.pathname + url.search
    if (!checked.has(key)) {
      // Next answers an address no page.tsx serves with 404 (the app's "Page not found"); a redirect is followed.
      const res = await page.request.get(url.toString())
      checked.set(key, res.status() === 200 ? 'ok' : `status ${res.status()}`)
    }
    const result = checked.get(key)!
    if (result !== 'ok') bad.push(`${from}: "${text}" → ${key} (${result})`)
  }
  expect(bad, 'dead or # links').toEqual([])
}

function crawl(title: string, paths: readonly string[]) {
  test.describe(`${title} @outbound`, () => {
    for (const [size, viewport] of [['1440', DESKTOP], ['390', PHONE]] as const) {
      test(`${size}: every link answers with a live page`, async ({ page, fences }) => {
        test.setTimeout(paths.length * 45_000)
        await page.setViewportSize(viewport)
        const { writes } = await readOnly(page, fences)
        // Positive control: an address no page serves answers 404, so a 200 below means a real page.
        expect((await page.request.get(outbound('/no-such-page'))).status()).toBe(404)
        const checked = new Map<string, string>()
        let total = 0
        for (const path of paths) {
          const found = await linksOn(page, path)
          total += found.length
          expect(writes, `a write was attempted on ${path || '/'}`).toEqual([])
          await expectLive(page, found, path || '/', checked)
        }
        expect(total).toBeGreaterThan(paths.length)
      })
    }
  })
}

crawl('links: Outbound pages', PAGES)

test.describe('links: the order popup @outbound', () => {
  test('1440: every link in the order popup answers with a live page; "Opens Orders in Nexus" opens the order', async ({ page, fences }) => {
    const { writes } = await readOnly(page, fences)
    await page.goto(outbound())
    const order = page.locator('a[href*="order="]').first()
    await expect(order).toBeVisible()
    const href = (await order.getAttribute('href'))!
    const found = await linksOn(page, href.replace(/^.*\/fulfillment\/outbound/, ''))
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectLive(page, found, 'order popup', new Map())

    // Since the order window rebuild (board O07), "Opens Orders in Nexus" lives in the window's ⋯ menu.
    await page.getByRole('dialog').getByRole('button', { name: 'More actions for this order' }).click()
    const toOrders = page.getByRole('menuitem', { name: /^Opens Orders in Nexus$/ }).or(page.getByRole('link', { name: /^Opens Orders in Nexus$/ })).first()
    await expect(toOrders).toBeVisible()
    await toOrders.click()
    await expect(page).toHaveURL(/\/w\/[^/]+\/orders\/[^/?]+$/)
    await expect(page.getByText(NOT_FOUND, { exact: true })).toHaveCount(0)
    expect(writes, 'a write was attempted').toEqual([])
  })
})

test.describe('links: cross-page clicks @outbound', () => {
  test('FBA SKU window: "FBA stock" and "Replenishment" open the Stock and Replenishment pages', async ({ page, fences }) => {
    const { writes } = await readOnly(page, fences)
    // The board (O25) carries no such links any more; the SKU window (F04) does.
    for (const [words, to] of [['FBA stock', /\/fulfillment\/stock\/fba-pan-eu/], ['Replenishment', /\/fulfillment\/replenishment/]] as const) {
      await page.goto(outbound('/fba?view=skus&sku=AIREON-VEST-YEL-L'))
      const link = page.getByRole('dialog').getByRole('link', { name: words }).first()
      await expect(link).toBeVisible()
      await link.click()
      await expect(page).toHaveURL(to)
      await expect(page.locator('h1').first()).toBeVisible()
      await expect(page.getByText(NOT_FOUND, { exact: true })).toHaveCount(0)
    }
    expect(writes, 'a write was attempted').toEqual([])
  })

  test('Carriers › every tab: "End of day" and "Analytics" open their Outbound pages (board O99)', async ({ page, fences }) => {
    const { writes } = await readOnly(page, fences)
    for (const [tab, words, to] of [
      ['pickups', 'End of day', /\/fulfillment\/outbound\/end-of-day$/], ['metrics', 'Analytics', /\/fulfillment\/outbound\/analytics$/],
      ['connect', 'Analytics', /\/fulfillment\/outbound\/analytics$/], ['prefs', 'End of day', /\/fulfillment\/outbound\/end-of-day$/],
    ] as const) {
      await page.goto(outbound(`/carriers?carrier=sendcloud&tab=${tab}`))
      const link = page.getByRole('dialog').getByRole('link', { name: words, exact: true })
      await expect(link).toBeVisible()
      await link.click()
      await expect(page).toHaveURL(to)
      await expect(page.locator('h1').first()).toBeVisible()
    }
    expect(writes, 'a write was attempted').toEqual([])
  })
})

crawl('links: Shipments', LAST)
