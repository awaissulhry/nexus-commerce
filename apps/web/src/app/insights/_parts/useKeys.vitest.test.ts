import { describe, expect, it } from 'vitest'
import { isTheControls } from './useKeys'

/** An element that stands in `inside`, as `closest` sees it. */
const at = (inside: string) => ({ closest: (list: string) => (list.split(', ').includes(inside) ? ({} as Element) : null) }) as unknown as Element

describe('the keys of a page', () => {
  it('🔴 Enter on a button or a link belongs to that control: "Change" of a sale opened the sale, and on a phone Enter pressed nothing', () => {
    for (const control of ['button', 'a[href]', 'summary', '[role="tab"]']) expect([control, isTheControls('Enter', at(control))]).toEqual([control, true])
  })
  it('on a row, and for every other key, the page answers', () => {
    expect(isTheControls('Enter', at('[role="gridcell"]'))).toBe(false)
    expect(isTheControls('Enter', null)).toBe(false)
    expect(isTheControls('n', at('button'))).toBe(false)
  })
})
