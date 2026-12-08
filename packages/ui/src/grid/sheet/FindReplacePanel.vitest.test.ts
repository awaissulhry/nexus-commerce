import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ChangedWords, FindReplacePanel } from './FindReplacePanel'
import { replaceIn, DEFAULT_FIND_REPLACE_QUERY } from './findReplaceModel'

const panel = () => renderToStaticMarkup(createElement(FindReplacePanel, {
  targets: [{ id: 'title', label: 'Title · IT', colIds: ['name'] }, { id: 'all', label: 'All languages on screen', colIds: ['name', 'name@en'] }],
  rows: [{ id: 'ticked', label: 'Ticked rows · 44', words: '44 ticked rows' }, { id: 'all', label: 'This page · 25 products', words: 'this page' }],
  readCells: () => [],
  scope: 'master', onApply: vi.fn(), onClose: vi.fn(),
}))

describe('the find and replace panel (board "Find and replace in titles")', () => {
  const html = panel()
  it('is a named search region with the board\'s fields and choices', () => {
    expect(html).toContain('role="search" aria-label="Find and replace in titles"')
    for (const words of ['Find', 'Replace with', 'Match case', 'Whole word', 'Title · IT', 'All languages on screen', 'Ticked rows · 44', 'This page · 25 products']) expect(html).toContain(words)
    expect(html).toContain('aria-label="Close find and replace"')
  })
  it('Match case and Whole word start ticked', () => {
    expect(html.match(/<input[^>]*type="checkbox"[^>]*checked=""/g)?.length).toBe(2)
  })
  it('the Review button is held until there is something to find — never disabled', () => {
    expect(html).toMatch(/aria-disabled="true"[^>]*aria-description="Type what to find"[^>]*>Review 0 changes/)
  })
})

describe('the changed words', () => {
  it('marks what a replace takes out and puts in', () => {
    const r = replaceIn('Giacca moto nera', { ...DEFAULT_FIND_REPLACE_QUERY, find: 'Giacca', replace: 'Giubbotto' })!
    expect(renderToStaticMarkup(createElement(ChangedWords, { parts: r.beforeParts, kind: 'out' }))).toBe('<del class="nds-changed-out">Giacca</del> moto nera')
    expect(renderToStaticMarkup(createElement(ChangedWords, { parts: r.afterParts, kind: 'in' }))).toBe('<ins class="nds-changed-in">Giubbotto</ins> moto nera')
  })
})
