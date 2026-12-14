/** IN-8 (I27): the phone line card's keyboard-wedge listener — fast bursts scan, people and fields do not. */
import { describe, expect, it } from 'vitest'
import { createPhoneWedge, wedgeListens, type WedgeFocus } from './phoneWedge'

const PAGE: WedgeFocus = { tag: 'BODY' }

function type(text: string, gapMs: number, focus: WedgeFocus = PAGE, start = 1000) {
  const w = createPhoneWedge()
  const steps = [...text].map((ch, i) => w.key(ch, start + i * gapMs, focus))
  const end = w.key('Enter', start + text.length * gapMs, focus)
  return { steps, end }
}

describe('the phone wedge', () => {
  it('a fast burst (10 ms) ending in Enter is a scan of the whole code', () => {
    expect(type('GALE-JKT-BLK-L', 10).end).toEqual({ kind: 'scan', code: 'GALE-JKT-BLK-L' })
  })

  it('slow typing (150 ms) is a person: ignored', () => {
    expect(type('GALE-JKT-BLK-L', 150).end).toEqual({ kind: 'ignore' })
  })

  it('a text field, a select or a dialog with focus: ignored, and nothing buffered survives', () => {
    expect(type('GALE-JKT-BLK-L', 10, { tag: 'INPUT' }).end).toEqual({ kind: 'ignore' })
    expect(type('GALE-JKT-BLK-L', 10, { tag: 'SELECT' }).end).toEqual({ kind: 'ignore' })
    expect(type('GALE-JKT-BLK-L', 10, { tag: 'BUTTON', inDialog: true }).end).toEqual({ kind: 'ignore' })
    expect(wedgeListens({ tag: 'BUTTON' })).toBe(true)
    expect(wedgeListens({ tag: 'DIV', editable: true })).toBe(false)
  })

  it('Enter alone, or fewer than 4 characters: nothing', () => {
    const w = createPhoneWedge()
    expect(w.key('Enter', 0, PAGE)).toEqual({ kind: 'ignore' })
    expect(type('ABC', 10).end).toEqual({ kind: 'ignore' })
  })

  it('Shift for a capital neither counts nor breaks the burst', () => {
    const w = createPhoneWedge()
    let t = 0
    for (const ch of 'AB12') { w.key('Shift', t, PAGE); w.key(ch, t + 2, PAGE); t += 10 }
    expect(w.key('Enter', t, PAGE)).toEqual({ kind: 'scan', code: 'AB12' })
  })
})
