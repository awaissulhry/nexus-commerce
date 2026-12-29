/** DetailHeader `tabs` (2026-12-24): the area's pages in the band's own row, and nothing else changes without them. */
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { DetailHeader } from './DetailHeader'

const strip = h('nav', { 'aria-label': 'Orders pages' }, 'Needs you')

describe('DetailHeader tabs', () => {
  it('stand between the title and the actions of a dense header', () => {
    const html = renderToStaticMarkup(h(DetailHeader, { dense: true, title: 'Orders', tabs: strip, actions: 'Print' }))
    expect(html).toContain('nds-detailhdr dense has-tabs')
    const [title, tabs, actions] = ['nds-detailhdr-title', 'nds-detailhdr-tabs', 'nds-pagehdr-actions'].map(name => html.indexOf(name))
    expect(title).toBeGreaterThan(-1)
    expect(tabs).toBeGreaterThan(title)
    expect(actions).toBeGreaterThan(tabs)
  })

  it('leave a dense header without them as it was', () => {
    const html = renderToStaticMarkup(h(DetailHeader, { dense: true, title: 'Orders' }))
    expect(html).not.toContain('has-tabs')
    expect(html).not.toContain('nds-detailhdr-tabs')
  })

  it('are ignored by the two-row form', () => {
    expect(renderToStaticMarkup(h(DetailHeader, { title: 'Orders', tabs: strip }))).not.toContain('Orders pages')
  })
})
