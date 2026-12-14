/** ISR v2 W0-3 — the window host draws its window only while the address names a row, with its tab and with keys. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const address = vi.hoisted(() => ({ pathname: '/w/business_a/fulfillment/outbound', query: '' }))
vi.mock('next/navigation', () => ({
  usePathname: () => address.pathname,
  useSearchParams: () => new URLSearchParams(address.query),
}))
vi.mock('@/lib/workspaces/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }))

const { WindowHost } = await import('./WindowHost')
const SPEC = { key: 'order', with: ['parcel'], tabKey: 'section', legacy: [{ key: 'drawer', resolve: 'rename' as const }] }

function render(query: string) {
  address.query = query
  return renderToStaticMarkup(createElement(WindowHost, {
    spec: SPEC,
    render: ({ id, extras, tab }) => createElement('dialog', null, `${id}|${extras.parcel ?? '-'}|${tab ?? '-'}`),
  }))
}

describe('WindowHost', () => {
  it('draws nothing while closed, and nothing for an old key before it is replaced', () => {
    expect(render('tab=held')).toBe('')
    expect(render('drawer=o9')).toBe('')
  })
  it('draws the window on the row, with its with keys and its tab', () => {
    expect(render('tab=held&order=o1&parcel=p1&section=customs')).toBe('<dialog>o1|p1|customs</dialog>')
    expect(render('order=o2')).toBe('<dialog>o2|-|-</dialog>')
  })
})
