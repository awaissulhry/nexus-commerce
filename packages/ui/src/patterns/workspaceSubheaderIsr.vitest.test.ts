/**
 * ISR v2 (Stock S00, S00P; Replenishment R00): the menu's sub-line under a row, a block under a group's rows (the link
 * card), the note under the last group, and the phone bottom bar whose More opens the area menu. Markup in Node; the
 * drawer's focus and the fixed bar are checked in a browser.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Layers, LayoutList, Repeat } from 'lucide-react'
import { BottomBar, type BottomBarLinkProps } from '../components/BottomBar/BottomBar'
import { bottomBarLayout } from '../components/BottomBar/bottomBarModel'
import type { AreaNav } from './shell/area-nav'
import { SecondaryNavCard, SecondaryNavRow, WorkspaceSubheader, type WorkspaceNavGroup } from './WorkspaceSubheader'

const noop = () => {}

describe('menu sub-line, group block, footer', () => {
  it('a row with a description draws the line inside its link (heard with the label)', () => {
    const html = renderToStaticMarkup(createElement(SecondaryNavRow, {
      item: { id: 'fba', label: 'Amazon FBA', href: '/fulfillment/stock/fba-pan-eu', description: 'Read only' },
      listId: 'l', open: false, onToggle: noop, onNavigate: noop,
    }))
    expect(html).toContain('<a href="/fulfillment/stock/fba-pan-eu" class="nds-secondary-nav-link">')
    expect(html).toContain('<span class="nds-secondary-nav-label">Amazon FBA<span class="nds-secondary-nav-sub">Read only</span></span>')
  })

  it('a row without one is drawn exactly as before', () => {
    const html = renderToStaticMarkup(createElement(SecondaryNavRow, {
      item: { id: 'v', label: 'Valuation', href: '/fulfillment/stock/analytics' }, listId: 'l', open: false, onToggle: noop, onNavigate: noop,
    }))
    expect(html).toContain('<span class="nds-secondary-nav-label">Valuation</span>')
    expect(html).not.toContain('nds-secondary-nav-sub')
  })

  it('draws a group that has only a block, the block under the rows, and the footer last', () => {
    const groups: WorkspaceNavGroup[] = [
      { id: 'work', label: 'Work', hideLabel: true, items: [{ id: 's', label: 'Suggestions', href: '/r' }] },
      { id: 'amazon', label: 'Amazon', items: [], content: createElement(SecondaryNavCard, { title: 'Send to FBA', action: createElement('a', { href: '/fulfillment/outbound/fba' }, 'Open Outbound › FBA') }, 'What to send lives in Outbound.') },
      { id: 'empty', label: 'Empty', items: [] },
    ]
    // Pinned draws the column on the server (wide), so the navigation is in the markup.
    const html = renderToStaticMarkup(createElement(WorkspaceSubheader, {
      navigationLabel: 'Replenishment navigation', groups, pinned: true, footer: 'Old pages now live here',
    }))
    expect(html).toContain('>Amazon</div>')
    expect(html).not.toContain('>Empty<')
    expect(html).toContain('<div class="nds-secondary-nav-content"><div class="nds-secondary-nav-card"><div class="nds-secondary-nav-card-t">Send to FBA</div><div class="nds-secondary-nav-card-b">What to send lives in Outbound.</div><div class="nds-secondary-nav-card-a"><a href="/fulfillment/outbound/fba">Open Outbound › FBA</a></div></div></div>')
    expect(html.indexOf('nds-secondary-nav-footer')).toBeGreaterThan(html.indexOf('Send to FBA'))
    expect(html).toContain('<div class="nds-secondary-nav-footer">Old pages now live here</div></nav>')
  })
})

const STOCK: AreaNav = {
  view: 'office',
  areas: [{
    id: 'area-stock', label: 'Stock', href: '/stock', icon: LayoutList,
    sections: [{
      id: 'tabs', label: 'Stock', hideLabel: true, items: [
        { id: 'overview', label: 'Stock', href: '/stock', exact: true, icon: LayoutList, phone: 'tab' },
        { id: 'transfers', label: 'Transfers', href: '/stock/transfers', icon: Repeat, phone: 'tab', badge: 'transfers' },
        { id: 'lots', label: 'Lots', href: '/stock/lots', icon: Layers, phone: 'tab' },
      ],
    }],
  }],
}
const A = ({ children, ...props }: BottomBarLinkProps) => createElement('a', props, children)

describe('phone bottom bar whose More opens the area menu (onMore)', () => {
  it('keepMore: a one-entry More never turns into a fifth tab', () => {
    expect(bottomBarLayout(STOCK, '/stock').tabs.map(t => t.id)).toEqual(['area-stock', 'overview', 'transfers', 'lots'])
    expect(bottomBarLayout(STOCK, '/stock', { keepMore: true }).tabs.map(t => t.id)).toEqual(['overview', 'transfers', 'lots'])
  })

  it('draws the tabs and More, no sheet; the current tab, else More', () => {
    const bar = (path: string) => renderToStaticMarkup(createElement(BottomBar, {
      nav: STOCK, pathname: path, LinkComponent: A, onMore: noop, count: k => (k === 'transfers' ? 2 : undefined),
      labels: { navigation: 'Stock pages' },
    }))
    const home = bar('/stock')
    expect(home).toContain('aria-label="Stock pages"')
    expect([...home.matchAll(/nds-bottombar-lbl">([^<]+)</g)].map(m => m[1])).toEqual(['Stock', 'Transfers', 'Lots', 'More'])
    expect(home).toContain('aria-current="page" aria-label="Stock"')
    expect(home).toContain('aria-label="Transfers, 2 waiting"')
    expect(home).not.toContain('aria-expanded')
    expect(home).not.toContain('nds-moresheet')
    expect(bar('/stock/transfers/t1')).toContain('aria-current="page" aria-label="Transfers, 2 waiting"')
    // A page that is no tab: More is the current slot.
    const other = bar('/stock/movements')
    expect(other).not.toContain('aria-current="page"')
    expect(other).toContain('class="nds-bottombar-tab on" aria-haspopup="dialog" aria-label="More, current page is here"')
  })
})
