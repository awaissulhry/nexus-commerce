import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GridPager } from './GridPager'

/** 2026-12-10 — Outbound v2 tracking (board O23): the count right of the grow, before the page buttons ("5 uploads"). */

const noop = () => {}
const render = (count?: string) =>
  renderToStaticMarkup(createElement(GridPager, { page: 1, pageCount: 1, pageSize: 50, onPage: noop, onPageSize: noop, count }))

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
