/** What a cell of an order says to a person who only looks at the row. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/design-system/grid', () => ({ IdentityCell: ({ title, sub }: { title: unknown; sub?: unknown }) => createElement('div', null, title as never, sub as never) }))
import { holdAfter, stepVerbs } from '../_lib/words'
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

describe('the buttons of a row in Needs you', () => {
  const after = (...ids: string[]) => holdAfter(row({ need: { ...need, verbs: ids.map((id) => ({ id, label: id })) } })).map((verb) => verb.id)
  it('🔴 Hold (or Release) as the third one is never lost: two stand in the row, it comes after them', () => {
    expect(after('ship_part', 'write', 'hold')).toEqual(['hold'])
    expect(after('mcf', 'write', 'release')).toEqual(['release'])
    expect(after('write', 'hold')).toEqual([]) // it stands in the row already
    expect(after('change_size', 'reply', 'keep_size')).toEqual([]) // other third ones stand in the order, as before
  })
  it('🔴 the order window says Hold once: its bar has the button, so it does not stand beside the next step too', () => {
    const step = (...ids: string[]) => stepVerbs({ ...need, verbs: ids.map((id) => ({ id, label: id })) } as never).map((verb) => verb.id)
    expect(step('look_channel', 'hold')).toEqual(['look_channel'])
    expect(step('ship_part', 'write', 'release')).toEqual(['ship_part', 'write'])
    expect(step('release', 'write')).toEqual(['release', 'write']) // the next step itself
  })
})
