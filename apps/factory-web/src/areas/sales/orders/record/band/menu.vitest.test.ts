import { describe, expect, it } from 'vitest'
import { BAND_ROWS, bandMenuOf, FACTS_ROWS, factsMenuOf } from './menu'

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
