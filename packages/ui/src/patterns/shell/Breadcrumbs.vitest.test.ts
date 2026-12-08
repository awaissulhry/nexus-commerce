/**
 * The trail above a page's title: the model picks the separators and the ONE current crumb; the part draws the markup
 * the two hand copies drew (Reviews, Listings), through the app's link. Rendered to markup in Node (no DOM).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Breadcrumbs, type BreadcrumbLinkProps, type BreadcrumbsProps } from './Breadcrumbs'
import { breadcrumbParts, type BreadcrumbItem } from './breadcrumbsModel'
import * as shell from './index'

const TRAIL: BreadcrumbItem[] = [
  { label: 'Products', href: '/products' },
  { label: 'Bulk operations', href: '/bulk-operations' },
  { label: 'History', href: '/bulk-operations/history', current: true },
]

/** The app's link stand-in: marks its anchors and adds a prefix, as a workspace link does. */
function TestLink({ href, children, ...rest }: BreadcrumbLinkProps) {
  return createElement('a', { ...rest, href: `/w/acme${href}`, 'data-app-link': '' }, children)
}

const render = (props: BreadcrumbsProps) => renderToStaticMarkup(createElement(Breadcrumbs, props))

describe('breadcrumbParts — the model', () => {
  it('keeps the order, puts a separator before every crumb but the first, keys each crumb uniquely', () => {
    const parts = breadcrumbParts(TRAIL)
    expect(parts.map(p => p.label)).toEqual(['Products', 'Bulk operations', 'History'])
    expect(parts.map(p => p.separator)).toEqual([false, true, true])
    expect(new Set(parts.map(p => p.key)).size).toBe(3)
    expect(breadcrumbParts([{ label: 'Same', href: '/a' }, { label: 'Same', href: '/b' }]).map(p => p.key)).toEqual(['0:Same', '1:Same'])
  })

  it('marks at most one crumb current: the deepest one the host marks', () => {
    expect(breadcrumbParts(TRAIL).map(p => p.current)).toEqual([false, false, true])
    const two = breadcrumbParts([{ label: 'A', href: '/a', current: true }, { label: 'B', href: '/b', current: true }])
    expect(two.map(p => p.current)).toEqual([false, true])
  })

  it('a record under a page: nothing current, every crumb a way back', () => {
    const parts = breadcrumbParts(TRAIL.map(c => ({ ...c, current: false })))
    expect(parts.some(p => p.current)).toBe(false)
  })

  it('no crumbs: no parts', () => {
    expect(breadcrumbParts([])).toEqual([])
  })
})

describe('Breadcrumbs — the part', () => {
  it('draws the hand copies\' markup through the app\'s link', () => {
    expect(render({ items: TRAIL, LinkComponent: TestLink })).toBe(
      '<nav aria-label="Breadcrumb" class="nds-breadcrumbs">'
      + '<span><a href="/w/acme/products" data-app-link="">Products</a></span>'
      + '<span><span aria-hidden="true"> › </span><a href="/w/acme/bulk-operations" data-app-link="">Bulk operations</a></span>'
      + '<span><span aria-hidden="true"> › </span><a aria-current="page" href="/w/acme/bulk-operations/history" data-app-link="">History</a></span>'
      + '</nav>',
    )
  })

  it('without a link of the app, plain anchors', () => {
    const html = render({ items: TRAIL })
    expect(html).toContain('<a href="/products">Products</a>')
    expect(html).toContain('<a aria-current="page" href="/bulk-operations/history">History</a>')
    expect(html).not.toContain('data-app-link')
  })

  it('takes its landmark name in the person\'s language; a word left out stays English', () => {
    expect(render({ items: TRAIL, labels: { navigation: 'Percorso' } })).toContain('<nav aria-label="Percorso"')
    expect(render({ items: TRAIL, labels: {} })).toContain('<nav aria-label="Breadcrumb"')
  })

  it('no crumbs: nothing at all, not an empty landmark', () => {
    expect(render({ items: [] })).toBe('')
  })

  it('is exported from the shell barrel, and knows no router', () => {
    expect(shell.Breadcrumbs).toBe(Breadcrumbs)
    expect(shell.breadcrumbParts).toBe(breadcrumbParts)
    expect(shell.BREADCRUMBS_LABELS.navigation).toBe('Breadcrumb')
    const dir = fileURLToPath(new URL('.', import.meta.url))
    for (const file of ['Breadcrumbs.tsx', 'breadcrumbsModel.ts', 'BreadcrumbsLabels.ts']) {
      expect(readFileSync(join(dir, file), 'utf8')).not.toMatch(/from ['"](next\/|@\/)/)
    }
  })
})
