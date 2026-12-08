import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { GridPager } from '../toolbars/GridPager'
import { SheetFamilyPager } from './SheetFamilyPager'
import { createSheetSaveStatusStore } from './sheetSaveStatusStore'

const store = (saving: boolean) => createSheetSaveStatusStore(() => ({ pending: 0, saving, refused: 0, refusedRowIds: new Set<string>(), warned: 0, retryable: 0, offline: false }))
const pager = (saving: boolean, page = 1) => renderToStaticMarkup(createElement(SheetFamilyPager, {
  page, pageCount: 14, pageSize: 25, families: 340, onPage: vi.fn(), onPageSize: vi.fn(), saveStatus: store(saving),
}))

describe('the family pager (board "Edit in bulk")', () => {
  it('counts products and pages them by family', () => {
    const html = pager(false)
    expect(html).toContain('<span class="nds-cell-muted">1–25 of 340 products</span>')
    expect(html).toContain('Families per page:')
    expect(html).toContain('aria-label="Families per page"')
    expect(html).not.toContain('Rows per page')
    expect(html).not.toContain('aria-disabled')
  })
  it('is held — never disabled — while a save is on its way', () => {
    const html = pager(true, 2)
    const pages = html.match(/<button[^>]*class="nds-pgbtn[^"]*"[^>]*>/g) ?? []
    expect(pages.length).toBeGreaterThan(3)
    for (const button of pages) {
      expect(button).toContain('aria-disabled="true"')
      expect(button).toContain('aria-description="Wait for the save to finish"')
      expect(button).not.toContain('disabled=""')
    }
  })
})

describe('GridPager without the new props draws as before', () => {
  it('rows per page, nothing held', () => {
    const html = renderToStaticMarkup(createElement(GridPager, { page: 2, pageCount: 3, pageSize: 50, onPage: vi.fn(), onPageSize: vi.fn() }))
    expect(html).toContain('Rows per page:<div')
    expect(html).toContain('aria-label="Rows per page"')
    expect(html).not.toContain('aria-disabled')
    expect(html).not.toContain('<!-- -->')
  })
})
