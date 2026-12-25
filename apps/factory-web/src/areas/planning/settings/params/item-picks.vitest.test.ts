import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ENTRIES } from './demo'
import { ItemPicks } from './view/ReorderView'

/**
 * ds-controls 2026-12-19 (PR-C; the Owner: "not aligning with the Nexus design system … make sure it is all fixed") — the New rule's
 * found items are DS RadioCard rows (they were DS Buttons given `role="radio"`: a Tab stop each, no arrow keys). The keys are the
 * browser's own radio group: every item a native radio of ONE `name`, at most one checked, no Tab stop of its own — Tab reaches the
 * group once, the arrows move and pick, Space picks. Made-up items (demo.ts).
 */

const ITEMS = ENTRIES.slice(0, 3)
const draw = (picked: string | null) => render(createElement(ItemPicks, { items: ITEMS, picked, label: 'Item', onPick: () => undefined }))

describe('Planning › Reorder rules › New rule — the found items are DS RadioCard rows in ONE radio group', () => {
  it('nothing picked: one row per item (the DS `row` RadioCard), native radios of one name, none checked, no Tab stop of their own', () => {
    const html = draw(null)
    expect(html).toContain('<div class="fw-pparam-picks" role="radiogroup" aria-label="Item">')
    expect(html.match(/<label class="nds-radiocard row">/g)).toHaveLength(3)
    const radios = html.match(/<input type="radio"[^>]*>/g) ?? []
    expect(radios).toHaveLength(3)
    for (const radio of radios) {
      expect(radio).toContain('name="fw-pp-rule-item"')
      expect(radio).not.toContain('tabindex')
      expect(radio).not.toContain('checked')
    }
    expect(html).not.toContain('role="radio"')
    expect(html).not.toContain('<button')
    // the code and the name, as the buttons said them
    expect(html).toContain(`<span class="rc-title"><span class="fw-pparam-code">${ITEMS[0]!.item.code}</span> ${ITEMS[0]!.item.name}</span>`)
  })

  it('one picked: its radio checked and its row the picked one (`on`)', () => {
    const html = draw(ITEMS[1]!.item.id)
    expect(html).toContain(`<label class="nds-radiocard row on"><input type="radio" name="fw-pp-rule-item" checked="" value="${ITEMS[1]!.item.id}"/>`)
    expect(html.match(/checked=""/g)).toHaveLength(1)
  })

  it('a pick (the radio\'s change: a click, Space or an arrow key) names that item', () => {
    const onPick = vi.fn()
    const group = ItemPicks({ items: ITEMS, picked: null, label: 'Item', onPick }) as ReactElement<{ children: ReactElement<{ onChange: () => void }>[] }>
    group.props.children[2]!.props.onChange()
    expect(onPick).toHaveBeenCalledWith(ITEMS[2]!.item.id)
  })

  it('the New rule dialog draws the group with at most 8 items; the rows stack (no wrapping buttons)', () => {
    const view = readFileSync(new URL('./view/ReorderView.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(view).toContain("<ItemPicks items={items.slice(0, 8)} picked={draft.itemId} label={t('pp.rule.item')} onPick={(itemId) => set({ itemId, colourId: null })} />")
    expect(view).not.toContain('role="radio"')
    const css = readFileSync(new URL('./params.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-pparam-picks \{\s*display: flex;\s*flex-direction: column;/)
  })
})
