/**
 * The Reviews crumbs are the design system's `Breadcrumbs` with this app's workspace `Link` (Bulk operations SHELL-1,
 * 2026-12-08). The markup below was captured from the hand-made crumbs this file replaced: the same nav, the same spans,
 * the same separators, the same links and the same `aria-current`, plus the part's own class on the nav (it pins the
 * link colour the page already drew). Rendered in Node with a stand-in Link that says it was used.
 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/Link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) =>
    createElement('a', { ...rest, href: `/w/business_a${href}`, 'data-workspace-link': '' }, children),
}))

const { reviewsCrumbs } = await import('./reviews-crumbs')
const html = (pathname: string) => renderToStaticMarkup(createElement('div', null, reviewsCrumbs(pathname)))

const link = (href: string, label: string, current = false) =>
  `<a${current ? ' aria-current="page"' : ''} href="/w/business_a${href}" data-workspace-link="">${label}</a>`
const sep = '<span aria-hidden="true"> › </span>'
const nav = (...crumbs: string[]) =>
  `<div><nav aria-label="Breadcrumb" class="nds-breadcrumbs">${crumbs.map((c, i) => `<span>${i > 0 ? sep : ''}${c}</span>`).join('')}</nav></div>`

describe('reviews crumbs — the DS Breadcrumbs, unchanged on screen', () => {
  it('the overview: Marketing › Reviews, Reviews current', () => {
    expect(html('/w/business_a/marketing/reviews')).toBe(nav(link('/marketing', 'Marketing'), link('/marketing/reviews', 'Reviews', true)))
  })

  it('a page in a group: Marketing › Reviews › Requests › Rules, the page current', () => {
    expect(html('/w/business_a/marketing/reviews/requests/rules')).toBe(nav(
      link('/marketing', 'Marketing'),
      link('/marketing/reviews', 'Reviews'),
      link('/marketing/reviews/requests', 'Requests'),
      link('/marketing/reviews/requests/rules', 'Rules', true),
    ))
  })

  it('a record under a page ends on that page as a link, nothing current', () => {
    expect(html('/w/business_a/marketing/reviews/requests/rules/r1')).toBe(nav(
      link('/marketing', 'Marketing'),
      link('/marketing/reviews', 'Reviews'),
      link('/marketing/reviews/requests', 'Requests'),
      link('/marketing/reviews/requests/rules', 'Rules'),
    ))
  })

  it('a channel market page: … › Amazon › Italy, the market current', () => {
    expect(html('/w/business_a/marketing/reviews/amazon/it')).toBe(nav(
      link('/marketing', 'Marketing'),
      link('/marketing/reviews', 'Reviews'),
      link('/marketing/reviews/amazon', 'Amazon'),
      link('/marketing/reviews/amazon/it', 'Italy', true),
    ))
  })
})
