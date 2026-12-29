import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tabOn, type TabFacts } from './one-stop'

const facts = (over: Partial<TabFacts> = {}): TabFacts => ({ shift: false, typing: false, form: false, on: 'cell', controls: 0, index: -1, ...over })

describe('a list is one stop of the Tab key, also when its cells can be edited', () => {
  it('Tab leaves it, from a cell and from a head, forward and back', () => {
    expect(tabOn(facts())).toEqual({ do: 'leave', back: false })
    expect(tabOn(facts({ shift: true }))).toEqual({ do: 'leave', back: true })
    expect(tabOn(facts({ on: 'header' }))).toEqual({ do: 'leave', back: false })
    expect(tabOn(facts({ on: 'other' }))).toEqual({ do: 'leave', back: false })
  })

  it('inside a cell with several buttons Tab goes from one to the next, and then on', () => {
    expect(tabOn(facts({ on: 'control', controls: 3, index: 0 }))).toEqual({ do: 'control', to: 1 })
    expect(tabOn(facts({ on: 'control', controls: 3, index: 2 }))).toEqual({ do: 'leave', back: false })
    expect(tabOn(facts({ on: 'control', controls: 3, index: 1, shift: true }))).toEqual({ do: 'control', to: 0 })
    expect(tabOn(facts({ on: 'control', controls: 3, index: 0, shift: true }))).toEqual({ do: 'cell' })
  })

  it('while a person types in a cell Tab is the sheet\'s: it saves and goes to the next cell', () => {
    expect(tabOn(facts({ typing: true }))).toBeNull()
    expect(tabOn(facts({ typing: true, shift: true }))).toBeNull()
    // A grid whose cells hold fields is a form: Tab walks its fields.
    expect(tabOn(facts({ form: true }))).toBeNull()
  })

  it('every list and the three sheets ask for it, and their keys say so', () => {
    const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    // Every list of ours is a FitGrid; three sheets draw the design system's grid themselves.
    expect(read('../grid-fit/FitGrid.tsx')).toContain('oneStop(wrap, editing)')
    expect(read('../../list-frame/ListFrame.tsx')).toContain('<FitGrid')
    for (const path of ['../orders-sheet/view/OrdersSheet.tsx', '../prices-sheet/view/PricesSheet.tsx', '../../areas/people/shifts/view/RosterSheet.tsx']) expect(read(path), path).toMatch(/useOneStop\((?:ref|sheetRef), \(\) =>/)
    expect(read('../../list-frame/model.ts')).toContain("{ keys: ['Tab'], does: 'keys.leave' }")
  })
})
