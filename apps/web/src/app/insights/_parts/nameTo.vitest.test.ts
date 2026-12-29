/** A name in Insights is a link only for a person who may open the page behind it. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const rights = vi.hoisted(() => ({ list: [] as string[] }))
vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ status: 'authed', has: (right: string) => rights.list.includes(right) }) }))
vi.mock('@/lib/workspaces/Link', () => ({ default: (props: object) => createElement('a', props) }))
import { NameTo, productHref } from './parts'

const drawn = (href: string | null) => renderToStaticMarkup(createElement(NameTo, { href, title: 'Boots', className: 'n', children: 'Boots' }))

it('Finance reads the name, and is not led to a closed page', () => {
  rights.list = ['pages.insights']
  expect(drawn(productHref('p1'))).toBe('<span class="n" title="Boots">Boots</span>')
  rights.list = ['pages.insights', 'pages.products']
  expect(drawn(productHref('p1'))).toBe('<a class="n" href="/products/p1/edit" title="Boots">Boots</a>')
  expect(drawn(null)).toMatch(/^<span/)
})
