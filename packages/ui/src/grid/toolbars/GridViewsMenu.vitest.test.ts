import { createElement } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { GridViewsMenu } from './GridViewsMenu'
import type { GridStateApi } from '../hooks/useGridState'
it('retains a Views trigger without requiring a toast provider or fetching data', () => {
 const save = vi.fn()
 const views = { views: [], activeId: null, save } as unknown as GridStateApi<unknown>
 const html = render(createElement(GridViewsMenu, { views }))
 expect(html).toContain('nds-grid-views'); expect(html).toContain('aria-haspopup="menu"'); expect(html).toContain('Views')
 expect(save).not.toHaveBeenCalled()
})

it('holds every writing verb with the reason and leaves the views and other items as they are (heldReason)', async () => {
 const { heldViewVerbs } = await import('./GridViewsMenu')
 const apply = vi.fn()
 const items = [
  { id: 'v1', label: 'Due today, Amazon', onSelect: apply },
  { id: 'sep-1', separator: true },
  { id: 'save-new', label: 'Save as view…', onSelect: vi.fn() },
  { id: 'delete', label: 'Delete…', onSelect: vi.fn() },
  { id: 'tabs', label: 'Show my views as tabs', disabled: true, description: 'Coming later' },
 ]
 expect(heldViewVerbs(items, null)).toEqual(items)
 const held = heldViewVerbs(items, "You need 'Edit products' to save views.")
 expect(held[0]).toBe(items[0])
 expect(held[2]).toMatchObject({ id: 'save-new', disabled: true, description: "You need 'Edit products' to save views.", onSelect: undefined })
 expect(held[3]).toMatchObject({ id: 'delete', disabled: true, onSelect: undefined })
 expect(held[4]).toBe(items[4])
})
