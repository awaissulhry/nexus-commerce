import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Every page of the portal and of the links is really loaded: its own file and every file it needs. A test that reads a page as text passes on a page that
 * no browser can open (a name that stands twice after two changes met, an import of a file that is gone); this one is red at once.
 */
const APP = fileURLToPath(new URL('../app/', import.meta.url))

const pagesIn = (dir: string): string[] =>
  readdirSync(join(APP, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /^(?:page|layout)\.tsx$/.test(entry.name))
    .map((entry) => relative(APP, join(entry.parentPath, entry.name)))
    .sort()

describe('every page loads', () => {
  const pages = [...pagesIn('(portal)'), ...pagesIn('(links)'), ...pagesIn('(auth)')]

  it('there are pages to load, the two pages of an order among them', () => {
    expect(pages.length).toBeGreaterThan(50)
    expect(pages).toEqual(expect.arrayContaining(['(portal)/p/[party]/orders/[id]/page.tsx', '(portal)/p/[party]/orders/requests/[id]/page.tsx']))
  })

  it.each(pages)('%s', async (page) => {
    const loaded = (await import(/* @vite-ignore */ join(APP, page))) as { readonly default?: unknown }
    expect(typeof loaded.default, page).toBe('function')
  })

  it('the order’s two big pages, by their own names', async () => {
    const [order, request] = await Promise.all([import('./customer/orders/OrderPage'), import('./customer/orders/RequestOrderPage')])
    expect([typeof order.CustomerOrderPage, typeof request.CustomerRequestRoute]).toEqual(['function', 'function'])
  })
})
