import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GridPager } from './GridPager'

/** 2026-12-10 — Outbound v2 tracking (board O23): the count right of the grow, before the page buttons ("5 uploads"). */

const noop = () => {}
const render = (count?: string, hidePageSize?: boolean) =>
  renderToStaticMarkup(createElement(GridPager, { page: 1, pageCount: 1, pageSize: 50, onPage: noop, onPageSize: noop, count, hidePageSize }))

describe('GridPager count', () => {
  it('sits between the grow and the page buttons, in muted words', () => {
    const html = render('5 uploads')
    const grow = html.indexOf('nds-grid-pager-grow')
    const count = html.indexOf('<span class="nds-grid-pager-count">5 uploads</span>')
    const pager = html.indexOf('class="nds-pager"')
    expect(grow).toBeGreaterThan(-1)
    expect(count).toBeGreaterThan(grow)
    expect(pager).toBeGreaterThan(count)
  })

  it('left out, nothing is drawn there', () => {
    expect(render()).not.toContain('nds-grid-pager-count')
  })
})

describe('GridPager hidePageSize (board O11: the page buttons alone)', () => {
  it('leaves out "Rows per page"; by default it is there', () => {
    expect(render()).toContain('Rows per page:')
    const html = render(undefined, true)
    expect(html).not.toContain('nds-grid-pager-rpp')
    expect(html).not.toContain('Rows per page')
    expect(html).toContain('class="nds-pager"')
  })
})

describe('GridPager touch', () => {
  it('touch marks the pager (44 px page buttons); left out, nothing changes', () => {
    const props = { page: 1, pageCount: 3, pageSize: 50, onPage: noop, onPageSize: noop, hidePageSize: true }
    expect(renderToStaticMarkup(createElement(GridPager, { ...props, touch: true }))).toContain('class="nds-grid-pager touch"')
    expect(renderToStaticMarkup(createElement(GridPager, props))).toContain('class="nds-grid-pager"')
  })
})
