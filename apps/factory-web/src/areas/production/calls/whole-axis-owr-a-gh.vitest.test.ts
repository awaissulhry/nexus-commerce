import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { chartAxes, wholeAxis } from './model'

/**
 * owr-a-gh-prod-calls-board (glitch hunt, S2's visual review V11-P05 and V11-P13): the calls chart counts whole calls with its top one
 * step above the highest value; "Who is called" keeps a long type name in its own column; the line board's head wraps at phone width.
 */

describe('owr-a-gh-prod-calls-board — whole calls on the chart', () => {
  it('steps of 1 up to 4, else a quarter of the top rounded up; the top one step above the highest value', () => {
    expect(wholeAxis(0)).toEqual({ domain: [0, 1], ticks: [0, 1] })
    expect(wholeAxis(1)).toEqual({ domain: [0, 2], ticks: [0, 1, 2] })
    expect(wholeAxis(4)).toEqual({ domain: [0, 5], ticks: [0, 1, 2, 3, 4, 5] })
    expect(wholeAxis(5)).toEqual({ domain: [0, 6], ticks: [0, 2, 4, 6] })
    expect(wholeAxis(17)).toEqual({ domain: [0, 20], ticks: [0, 5, 10, 15, 20] })
    for (const max of [0, 1, 3, 7, 12, 40]) for (const tick of wholeAxis(max).ticks) expect(Number.isInteger(tick)).toBe(true)
    expect(wholeAxis(Number.NaN)).toEqual({ domain: [0, 1], ticks: [0, 1] })
  })

  it('the busiest hour (its parts stacked) on the left, the calls so far on the right', () => {
    const rows = [{ hour: '08:00', sofar: 1, a: 1, b: 0 }, { hour: '09:00', sofar: 4, a: 2, b: 1 }]
    const axes = chartAxes(rows, [{ key: 'a' }, { key: 'b' }] as never)
    expect(axes.left).toEqual(wholeAxis(3))
    expect(axes.right).toEqual(wholeAxis(4))
  })

  it('the view passes both axes; the routing table gives the type its wider column; the line board head wraps (source)', () => {
    const view = readFileSync(new URL('./view/CallsView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("shape: 'bar', stack, ...axes.left }}")
    expect(view).toContain("axis: 'right', ...axes.right }}")
    expect(view).toContain("widths={['45%', undefined, '7rem']}")
    const css = readFileSync(new URL('./calls.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.fw-prodcall-type \{\s*max-inline-size: 100%;/)
    const board = readFileSync(new URL('../../../lib/line-board/line-board.css', import.meta.url), 'utf8')
    expect(board).toMatch(/\.fw-lboard-head \{\s*flex-wrap: wrap;/)
  })
})
