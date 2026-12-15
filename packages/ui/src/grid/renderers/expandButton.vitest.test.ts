import { readFileSync } from 'node:fs'
import { createElement, type MouseEvent, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ExpandButton, fromExpandButton } from './cells'

const markup = (expanded: boolean) => renderToStaticMarkup(createElement(ExpandButton, { expanded, onToggle: () => {}, labels: ['Show', 'Hide'] }))

describe('ExpandButton', () => {
  it('says closed and open, as before', () => {
    expect(markup(false)).toContain('aria-label="Show" aria-expanded="false"')
    expect(markup(true)).toContain('aria-label="Hide" aria-expanded="true"')
    expect(markup(false)).toContain('type="button"')
  })
  it('one press toggles once and stops', () => {
    const onToggle = vi.fn()
    const stopPropagation = vi.fn()
    const inner = (ExpandButton as unknown as { type: (p: object) => ReactElement<{ onClick: (e: MouseEvent) => void }> }).type
    inner({ expanded: false, onToggle }).props.onClick({ stopPropagation } as unknown as MouseEvent)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(stopPropagation).toHaveBeenCalledTimes(1)
  })
  it('a click on the chevron is told from a click on the row', () => {
    expect(fromExpandButton({ target: { closest: (q: string) => (q === '.nds-cell-expand' ? {} : null) } })).toBe(true)
    expect(fromExpandButton({ target: { closest: () => null } })).toBe(false)
    expect(fromExpandButton(null)).toBe(false)
    expect(fromExpandButton({ target: {} })).toBe(false)
  })
  it('the icon, swapped during the click, is never its target', () => {
    const css = readFileSync(new URL('../theme/grid.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.nds-cell-expand > svg \{ pointer-events: none; \}/)
  })
})
