import { describe, expect, it } from 'vitest'
import { BAND_ROWS, bandMenuOf, FACTS_ROWS, factsMenuOf, offersTakeBack } from './menu'

const rows = ['step', 'promise', 'ready', 'make', 'ship', 'elsewhere', 'close', 'lines', 'shipTo', 'customerRef', 'split', 'closeLines', 'depth-priority', 'assignSupervisor', 'askSupervisor', 'quote', 'portal', 'mark', 'copy', 'copyQuote', 'stop', 'takeBack'].map((id) => ({ id }))

describe('the order\'s ⋯', () => {
  it('holds at most eight rows, in one fixed order, Cancel last', () => {
    const menu = bandMenuOf(rows, [{ id: 'cancel' }]).map((row) => row.id)
    expect(menu).toEqual(['promise', 'lines', 'stop', 'split', 'copyQuote', 'step', 'takeBack', 'cancel'])
  })
  it('says Close the order… only when there is nothing to cancel', () => {
    expect(bandMenuOf(rows, []).at(-1)).toEqual({ id: 'close' })
    expect(bandMenuOf(rows, [{ id: 'cancel' }]).some((row) => row.id === 'close')).toBe(false)
  })
  it('gives the facts their own rows, and never the same row twice', () => {
    expect(factsMenuOf(rows).map((row) => row.id)).toEqual(['customerRef', 'shipTo', 'depth-priority', 'portal', 'quote', 'copy', 'mark'])
    expect(FACTS_ROWS.filter((id) => (BAND_ROWS as readonly string[]).includes(id))).toEqual([])
  })
})

describe('"Take back…" stands for who may take back what can be taken back', () => {
  const nobody = { manage: false, close: false, printStart: false }
  it.each([
    ['an order that goes on: who changes it, or starts its print', 'CONFIRMED', ['manage', 'printStart']],
    ['a cancelled order: who changes orders', 'CANCELLED', ['manage']],
    ['a closed order: who changes or closes orders', 'CLOSED', ['manage', 'close']],
  ] as const)('%s', (_words, status, rights) => {
    for (const right of ['manage', 'close', 'printStart'] as const) expect(offersTakeBack({ status }, { ...nobody, [right]: true }), right).toBe((rights as readonly string[]).includes(right))
    expect(offersTakeBack({ status }, nobody)).toBe(false)
  })
})
