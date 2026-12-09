/**
 * BO-AUTO AUTO-2 (ADD only): `OrderedList.holdEnds` — the first Move up and the last Move down stay focusable and HELD
 * with their reason, never greyed out. Absent: every list is exactly as before.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OrderedList, type OrderedListProps } from './OrderedList'

const draw = (props: Partial<OrderedListProps>) => renderToStaticMarkup(createElement(OrderedList, { label: 'Then', items: ['a', 'b', 'c'], onChange: () => {}, ...props }))
const button = (html: string, name: string) => html.match(new RegExp(`<button[^>]*aria-label="${name}"[^>]*>`))?.[0] ?? ''

describe('OrderedList holdEnds (AUTO-2)', () => {
  it('absent, the list is exactly as before', () => {
    expect(draw({ holdEnds: false })).toBe(draw({}))
    expect(button(draw({}), 'Move a up')).toContain('disabled')
  })

  it('present, the ends are held with their reason and the middle moves both ways', () => {
    const html = draw({ holdEnds: true })
    for (const [name, reason] of [['Move a up', 'It is first already'], ['Move c down', 'It is last already']]) {
      const b = button(html, name)
      expect(b, name).toContain('aria-disabled="true"')
      expect(b, name).toContain(`aria-description="${reason}"`)
      expect(b, name).not.toMatch(/\sdisabled=""/)
    }
    for (const name of ['Move b up', 'Move b down', 'Move a down', 'Move c up']) expect(button(html, name), name).not.toContain('aria-disabled')
  })

  it('a disabled list stays disabled, held or not', () => {
    expect(button(draw({ holdEnds: true, disabled: true }), 'Move a up')).toMatch(/\sdisabled=""/)
  })
})
