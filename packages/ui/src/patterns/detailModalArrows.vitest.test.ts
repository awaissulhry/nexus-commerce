import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { ARROW_KEY_OWNERS, DETAIL_NAV_ARROWS, detailNavKey, type NavKeyEvent } from './detailModalModel'
import { recordNavKey } from './record-nav/recordNavModel'

/** 2026-12-14 (ISR v2, lane I, LEDGER need 12): ↑ / ↓ in the DetailModal do what K / J do, with the same guards. */
const key = (k: string, over: Partial<NavKeyEvent> = {}): NavKeyEvent => ({ key: k, altKey: false, ctrlKey: false, metaKey: false, ...over })
const DIALOG = { arrows: true } as const

describe('arrow keys in the dialog', () => {
  it('↑ = previous, ↓ = next, like K / J', () => {
    expect(DETAIL_NAV_ARROWS).toEqual({ prev: 'ArrowUp', next: 'ArrowDown' })
    expect(detailNavKey(key('ArrowUp'), 'other', DIALOG)).toBe('prev')
    expect(detailNavKey(key('ArrowDown'), 'other', DIALOG)).toBe('next')
    expect(detailNavKey(key('ArrowLeft'), 'other', DIALOG)).toBeNull()
    expect(detailNavKey(key('ArrowRight'), 'other', DIALOG)).toBeNull()
    // The letters still work next to them.
    expect(detailNavKey(key('j'), 'other', DIALOG)).toBe('next')
    expect(detailNavKey(key('k'), 'other', DIALOG)).toBe('prev')
  })

  it('the same guards as J / K: no text field, grid or list; no modifier; not while composing', () => {
    for (const kind of ['text', 'grid', 'list'] as const) expect(detailNavKey(key('ArrowDown'), kind, DIALOG)).toBeNull()
    expect(detailNavKey(key('ArrowDown', { ctrlKey: true }), 'other', DIALOG)).toBeNull()
    expect(detailNavKey(key('ArrowUp', { altKey: true }), 'other', DIALOG)).toBeNull()
    expect(detailNavKey(key('ArrowUp', { metaKey: true }), 'other', DIALOG)).toBeNull()
    expect(detailNavKey(key('ArrowDown', { isComposing: true }), 'other', DIALOG)).toBeNull()
  })

  it('a part that uses the arrows itself keeps them; J / K still move there', () => {
    expect(detailNavKey(key('ArrowDown'), 'other', { arrows: true, arrowsTaken: true })).toBeNull()
    expect(detailNavKey(key('ArrowUp'), 'other', { arrows: true, arrowsTaken: true })).toBeNull()
    expect(detailNavKey(key('j'), 'other', { arrows: true, arrowsTaken: true })).toBe('next')
  })

  it('the parts that own the arrows: grid, list, menu, tab row, radio group, slider, spin box, tree, toolbar', () => {
    for (const role of ['grid', 'treegrid', 'listbox', 'menu', 'menubar', 'tablist', 'radiogroup', 'slider', 'spinbutton', 'tree', 'toolbar'])
      expect(ARROW_KEY_OWNERS).toContain(`[role="${role}"]`)
    expect(ARROW_KEY_OWNERS).toContain('.ag-root-wrapper')
  })

  it('off by default: the page\'s record nav never takes the page\'s scroll keys', () => {
    expect(detailNavKey(key('ArrowDown'), 'other')).toBeNull()
    expect(detailNavKey(key('ArrowUp'), 'other')).toBeNull()
    expect(recordNavKey(key('ArrowDown'), 'other', false)).toBeNull()
    expect(recordNavKey(key('j'), 'other', false)).toBe('next')
  })

  it('the dialog turns them on, checks a popover inside, and names both keys in the hints', () => {
    const src = readFileSync(fileURLToPath(new URL('./DetailModal.tsx', import.meta.url)), 'utf8')
    expect(src).toContain('detailNavKey(event, keyTargetKind(target), { arrows: true, arrowsTaken: arrowsTakenAt(target, dialog) })')
    expect(src).toContain("nearestDialog !== dialog")
    expect(src).toContain('aria-keyshortcuts={`${key} ${DETAIL_NAV_ARROWS[dir]}`}')
    expect(src).toContain('`${label} (${key} / ${ARROW_GLYPH[dir]})`')
  })
})
