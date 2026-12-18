import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { barButtonBefore, type PlacedBar } from './focus'

/** N33: "Clear filters" in place of the rows sends the keyboard to the bar's "Filters" button above them, never to the page's body. */
const button = (name: string) => ({ name, focus: () => undefined }) as unknown as HTMLElement
// A bar at a place on the page (a number: its order), with its title-line toggle and its other buttons.
const bar = (at: number, toggle: HTMLElement | null, other: HTMLElement | null = button(`menu ${at}`)): PlacedBar => ({
  compareDocumentPosition: (other_: never) => ((other_ as unknown as { at: number }).at > at ? 4 : 2),
  querySelector: ((selectors: string) => (selectors === 'button[aria-expanded]' ? toggle : other)) as PlacedBar['querySelector'],
})
const box = (at: number) => ({ at }) as unknown as Element

describe('N33 — Clear filters in place of the rows', () => {
  it('goes to the "Filters" button of the bar just above the box', () => {
    const first = button('first')
    const second = button('second')
    const bars = [bar(1, first), bar(5, second)]
    expect(barButtonBefore(box(3), bars)).toBe(first)
    expect(barButtonBefore(box(9), bars)).toBe(second)
  })

  it('a bar with no toggle gives its first button; no bar before the box, or no box: nothing', () => {
    const only = button('only')
    expect(barButtonBefore(box(4), [bar(2, null, only)])).toBe(only)
    expect(barButtonBefore(box(1), [bar(2, button('after'))])).toBeNull()
    expect(barButtonBefore(null, [bar(1, button('x'))])).toBeNull()
  })

  it('the box finds the button BEFORE it clears the term, and gives it the keyboard after', () => {
    const view = readFileSync(new URL('./ListFilterBar.tsx', import.meta.url), 'utf8')
    expect(view).toMatch(/const back = barButtonBefore\(button\.current\)\n\s+onClear\(\)\n\s+back\?\.focus\(\)/)
    expect(view).toContain('<Button ref={button} size="sm" onClick={clear}>')
  })
})
