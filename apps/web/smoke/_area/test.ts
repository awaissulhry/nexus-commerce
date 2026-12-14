/**
 * ISR v2 harness — the `test` every @inbound / @stock / @replenishment spec imports (instead of @playwright/test's).
 *
 *   inbound(path) · stock(path) · replenishment(path)   the URL of a page in the seeded business
 *   noPermission      a page signed in as the no-permission member (products.view only), for the no-permission state
 *   theme(mode)       light or dark before the first navigation (localStorage 'nexus:theme'), checked on <html> after it
 *   DESKTOP / PHONE   the measured sizes: 1440×900 and 390×844; `test.use({ viewport: PHONE })` in a describe
 *   fences            every test fails on a console error and on any request to a host that is not this Mac (the stack
 *                     must never reach a marketplace or production)
 *   seedCount(page, key)  (from ./env) a count the page's seed wrote — never pin a number
 *
 * Specs live in apps/web/smoke/<page>/<unit>.spec.ts and carry @<page> in the title. Run (holds the page lock):
 *   zsh scripts/isr2/stack.sh e2e --tree <worktree> --page inbound -c smoke/inbound.config.ts [<file>]
 *   with ISR2_BASE_URL=http://localhost:<your lane port>
 */
import { test as base, expect, type Page } from '@playwright/test'
import { storageStatePath, WORKSPACE, type IsrPage } from './env'

export const DESKTOP = { width: 1440, height: 900 } as const
export const PHONE = { width: 390, height: 844 } as const
export type ThemeMode = 'light' | 'dark'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** URL path of a page in the seeded business: area('inbound', '/receive') → /w/nexus_legacy_workspace/fulfillment/inbound/receive. */
export function area(page: IsrPage, path = ''): string {
  const tail = path && !path.startsWith('/') && !path.startsWith('?') ? `/${path}` : path
  return `/w/${WORKSPACE}/fulfillment/${page}${tail}`
}
export const inbound = (path = '') => area('inbound', path)
export const stock = (path = '') => area('stock', path)
export const replenishment = (path = '') => area('replenishment', path)

/** Console errors and off-Mac requests of one page, read at the end of a test. */
function watch(page: Page) {
  const consoleErrors: string[] = []
  const offMac: string[] = []
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`))
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (['data:', 'blob:', 'about:'].includes(url.protocol)) return
    if (!LOOPBACK.has(url.hostname)) offMac.push(`${request.method()} ${url.origin}${url.pathname}`)
  })
  return { consoleErrors, offMac }
}

/** Sets the theme before the app boots; call it before the first goto. */
export async function theme(page: Page, mode: ThemeMode) {
  await page.addInitScript((value) => { window.localStorage.setItem('nexus:theme', value) }, mode)
}

/** After a goto: the theme class really landed (a light screenshot with a dark label is a defect). */
export async function expectTheme(page: Page, mode: ThemeMode) {
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(mode === 'dark')
}

type Fixtures = {
  fences: { consoleErrors: string[]; offMac: string[]; allowConsoleError: (pattern: RegExp) => void }
  noPermission: Page
}

export const test = base.extend<Fixtures>({
  fences: [async ({ page }, use) => {
    const seen = watch(page)
    const allowed: RegExp[] = []
    await use({ ...seen, allowConsoleError: (pattern) => { allowed.push(pattern) } })
    expect(seen.offMac, 'requests left this Mac').toEqual([])
    expect(seen.consoleErrors.filter((text) => !allowed.some((pattern) => pattern.test(text))), 'console errors').toEqual([])
  }, { auto: true }],

  noPermission: async ({ browser, viewport }, use) => {
    const context = await browser.newContext({ storageState: storageStatePath('no-permission'), viewport: viewport ?? DESKTOP })
    const page = await context.newPage()
    const seen = watch(page)
    await use(page)
    await context.close()
    expect(seen.offMac, 'requests left this Mac (no-permission page)').toEqual([])
  },
})

export { expect }
