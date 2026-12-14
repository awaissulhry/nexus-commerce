/**
 * Outbound › Shipping rules — server markup of the list's cells (Node, no DOM): the chips, the On switch (live and held)
 * and the row menu's items. Closed menus draw no portal.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { keyHintWords } from '@/design-system/grid/toolbars'

const { Chips, Matched, OnCell, RuleCell, ActionCell, rowMenuItems } = await import('./rulesColumns')
const { RULES_KEY_HINTS, RULES_WRITE_HELD, ruleRows } = await import('./rulesModel')

const RULES = [
  { id: 'r1', name: 'Orders over €500', description: 'A person checks big orders', priority: 10, isActive: true, conditions: { orderTotalCentsMin: 50000 }, actions: { holdForReview: true }, triggerCount: 14, lastFiredAt: null },
  { id: 'r7', name: 'Heavy parcels (over 2 kg)', description: null, priority: 20, isActive: false, conditions: { weightGramsMin: 2000 }, actions: { requireSignature: true }, triggerCount: 0, lastFiredAt: null },
]
const rows = ruleRows(RULES, { showPaused: true, q: '', now: new Date('2026-12-09T15:00:00') })
const ctx = (held: string | null) => ({ edit: () => {}, toggle: () => {}, move: () => {}, duplicate: () => {}, test: () => {}, askDelete: () => {}, held, editHeld: held })
const cell = (row: (typeof rows)[number], held: string | null) => ({ data: row, context: { ref: { current: ctx(held) } } }) as never

describe('cells', () => {
  it('chips are DS tags in their tone, the SKU list as a title', () => {
    const out = renderToStaticMarkup(createElement(Chips, { chips: [{ w: 'Amazon', tone: 'info' }, { w: 'Any of 2 SKUs', tone: 'neutral', title: 'A, B' }] }))
    expect(out).toBe('<span class="nds-tag info">Amazon</span><span class="nds-tag neutral" title="A, B">Any of 2 SKUs</span>')
  })

  it('visual pass (board O30): a glyph and the short words; the full words for a screen reader and the title', () => {
    const out = renderToStaticMarkup(createElement(Chips, { chips: [{ w: 'Total ≥ €500', short: '≥ €500', icon: 'money', tone: 'neutral' }] }))
    expect(out).toContain('title="Total ≥ €500"')
    expect(out).toMatch(/<svg[^>]*aria-hidden="true"/)
    expect(out).toContain('<span aria-hidden="true">≥ €500</span><span class="nds-vh">Total ≥ €500</span>')
  })

  it('Matched: the heat dot and the count; the words say what the dot means', () => {
    const out = renderToStaticMarkup(createElement(Matched, { row: rows[0]! }))
    expect(out).toContain('data-heat="')
    expect(out).toMatch(/<span class="nds-vh"> · (matched in the last 7 days|no match in the last 7 days|never matched) · /)
  })

  it('On: a DS switch named after the rule; held = aria-disabled with the reason, never plain disabled', () => {
    const live = renderToStaticMarkup(createElement(OnCell, cell(rows[0]!, null)))
    expect(live).toContain('role="switch"')
    expect(live).toContain('aria-checked="true"')
    expect(live).toContain('aria-label="Orders over €500 on"')
    const held = renderToStaticMarkup(createElement(OnCell, cell(rows[1]!, RULES_WRITE_HELD)))
    expect(held).toContain('aria-checked="false"')
    expect(held).toContain('aria-disabled="true"')
    expect(held).toContain(`aria-description="${RULES_WRITE_HELD}"`)
    expect(held).not.toMatch(/\sdisabled=""/)
  })
})

describe('Edit without Adjust inventory', () => {
  it('the name and Edit are held with the reason (the editor has no read-only state)', () => {
    const name = renderToStaticMarkup(createElement(RuleCell, cell(rows[0]!, RULES_WRITE_HELD)))
    const action = renderToStaticMarkup(createElement(ActionCell, cell(rows[0]!, RULES_WRITE_HELD)))
    for (const out of [name, action]) {
      expect(out).toContain('aria-disabled="true"')
      expect(out).toContain(`aria-description="${RULES_WRITE_HELD}"`)
    }
    expect(renderToStaticMarkup(createElement(RuleCell, cell(rows[0]!, null)))).not.toContain('aria-disabled')
  })
})

describe('row menu', () => {
  it('Move up · Move down · Duplicate (starts paused) · Test with an order · — · Delete…', () => {
    const items = rowMenuItems(rows[0]!, ctx(null))
    expect(items.map((i) => (i.separator ? '—' : i.label))).toEqual(['Move up', 'Move down', 'Duplicate (starts paused)', 'Test with an order', '—', 'Delete…'])
    expect(items.find((i) => i.id === 'del')!.tone).toBe('danger')
  })
  it('the ends say why they cannot move; no permission holds every write with the reason', () => {
    const first = rowMenuItems(rows[0]!, ctx(null))
    expect(first.find((i) => i.id === 'up')).toMatchObject({ disabled: true, description: 'Already the first rule' })
    expect(first.find((i) => i.id === 'down')!.disabled).toBeUndefined()
    expect(rowMenuItems(rows[1]!, ctx(null)).find((i) => i.id === 'down')).toMatchObject({ disabled: true, description: 'Already the last rule' })
    const held = rowMenuItems(rows[0]!, ctx(RULES_WRITE_HELD)).filter((i) => !i.separator)
    expect(held.every((i) => i.disabled === true && i.description === RULES_WRITE_HELD)).toBe(true)
  })
})

it('the ONE key hint says the board words', () => {
  expect(keyHintWords(RULES_KEY_HINTS)).toBe('Keys: / Search · j Next row · k Previous row · Enter Edit · Alt+↑ Move up · Alt+↓ Move down · Space Switch on or off')
})
