/** What a cell of an order says to a person who only looks at the row. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/design-system/grid', () => ({ IdentityCell: ({ title, sub }: { title: unknown; sub?: unknown }) => createElement('div', null, title as never, sub as never) }))
import { StateCell, WaitWords } from './cells'

const need = { kind: 'WANTS_SIZE', chip: 'size', turn: 'YOU', tone: 'warning', title: 'The buyer wants size M, not S', short: 'Do not ship it yet', verbs: [], by: null }
const row = (over: object) => ({ state: 'TO_SHIP', stateWords: 'To ship', stateTone: 'info', prime: false, payment: null, need: null, ...over }) as never
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('the state of an order', () => {
  it('🔴 "To ship" says what it waits for: beside it stood a grey "Print label" and no reason (27 December 2026)', () => {
    const html = renderToStaticMarkup(createElement(StateCell, { row: row({ need }) }))
    expect(words(html)).toBe('To ship Another size')
    expect(html).toContain('title="The buyer wants size M, not S. Do not ship it yet"')
    expect(words(renderToStaticMarkup(createElement(WaitWords, { row: row({ need }), whole: true })))).toBe('The buyer wants size M, not S')
  })
  it('an order that waits for nothing, or that has left, says only its state', () => {
    expect(words(renderToStaticMarkup(createElement(StateCell, { row: row({}) })))).toBe('To ship')
    expect(words(renderToStaticMarkup(createElement(StateCell, { row: row({ state: 'SHIPPED', stateWords: 'Shipped', need }) })))).toBe('Shipped')
    expect(words(renderToStaticMarkup(createElement(StateCell, { row: row({ need, prime: true }) })))).toBe('To ship Another size Prime')
  })
})
