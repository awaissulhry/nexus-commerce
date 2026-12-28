import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { declarePageKeys } from '@/lib/page-keys'
import { PageShortcuts } from './PageShortcuts'

/** The "?" window shows the keys of the page on the screen, whatever its address looks like. */
describe('the page\'s keys in the "?" window', () => {
  const PRODUCTS = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'F', label: 'Open or close the filters' }, { keyLabel: 'r', label: 'Refresh' }]
  const at = (pathname: string) => vi.stubGlobal('window', { location: { pathname } })
  const lines = () => [...render(h(PageShortcuts)).matchAll(/<span>([^<]+)<\/span><kbd[^>]*>([^<]+)</g)].map((line) => `${line[2]} ${line[1]}`)
  const open: Array<() => void> = []
  const page = (keys: Parameters<typeof declarePageKeys>[0]) => { const close = declarePageKeys(keys); open.push(close); return close }
  afterEach(() => { open.splice(0).forEach((close) => close()); vi.unstubAllGlobals() })

  it('stand there on /w/<business>/products, and they are the keys that work', () => {
    at('/w/nexus/products')
    page(PRODUCTS)
    expect(lines()).toEqual(['/ Search', 'F Open or close the filters', 'r Refresh'])
  })
  it('go with the page', () => {
    at('/products')
    page(PRODUCTS)()
    expect(render(h(PageShortcuts))).toBe('')
  })
  it('two lists on one page stand together, a key named twice once, a held key not at all', () => {
    at('/w/nexus/fulfillment/stock')
    page([{ keyLabel: '/', label: 'Search' }, { keyLabel: 'x', label: 'Tick', disabled: true }])
    page([{ keyLabel: '/', label: 'Search' }, { keyLabel: 'j', label: 'Next row' }])
    expect(lines()).toEqual(['/ Search', 'j Next row'])
  })
})
