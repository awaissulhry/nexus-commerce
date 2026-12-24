/**
 * The family page shows a tick at once: the ticks of this page are laid over the family read until the next read, and
 * the axes come from the quick read while the full one (one sheet per channel) is still on its way.
 */
import { describe, expect, it } from 'vitest'

import { projectionMeta } from '@/design-system/grid/renderers/projection'

import { EMPTY_PROJECTIONS, pickFamilyRead, projectionIncluded, projectionState, tickKey, withPendingTicks, type FamilyProjections } from './projections'

const channel = { channel: 'AMAZON', market: 'IT', label: 'Amazon · IT', connected: true, accountId: 'a', key: 'AMAZON:IT' }
const read: FamilyProjections = {
  ...EMPTY_PROJECTIONS, version: 3, channels: [channel],
  byProduct: {
    listed: { 'AMAZON:IT': { included: true, published: true, state: null, projectionState: 'listed', externalId: 'B0TEST0001' } },
    out: { 'AMAZON:IT': { included: false, published: false, state: null, projectionState: 'excluded', externalId: null } },
  },
}
const word = (projections: FamilyProjections, id: string) => projectionMeta(projectionState(channel, projections.byProduct[id]?.['AMAZON:IT'])).label

describe('withPendingTicks', () => {
  it('shows a variant that was put in at once, as a draft, and holds its box while it is saved', () => {
    const shown = withPendingTicks(read, new Map([[tickKey('out', 'AMAZON:IT'), { included: true, landed: false }]]))
    expect(projectionIncluded(channel, shown.byProduct.out['AMAZON:IT'])).toBe(true)
    expect(word(shown, 'out')).toBe('Draft')
    expect(shown.byProduct.out['AMAZON:IT'].saving).toBe(true)
    // The other row is not touched, and the read itself is not changed.
    expect(shown.byProduct.listed).toBe(read.byProduct.listed)
    expect(read.byProduct.out['AMAZON:IT'].included).toBe(false)
  })
  it('shows a variant that was left out, and keeps its channel id for the way back', () => {
    const shown = withPendingTicks(read, new Map([[tickKey('listed', 'AMAZON:IT'), { included: false, landed: true }]]))
    expect(word(shown, 'listed')).toBe('Excluded')
    // What was read wins over the empty row's defaults: the id, "published" and the readiness stay.
    const shownWithState = withPendingTicks({ ...read, byProduct: { listed: { 'AMAZON:IT': { ...read.byProduct.listed['AMAZON:IT'], state: 'live' } } } }, new Map([[tickKey('listed', 'AMAZON:IT'), { included: false, landed: true }]]))
    expect(shownWithState.byProduct.listed['AMAZON:IT']).toMatchObject({ saving: false, externalId: 'B0TEST0001', published: true, state: 'live' })
    expect(shown.byProduct.listed['AMAZON:IT']).toMatchObject({ saving: false, externalId: 'B0TEST0001', published: true })
  })
  it('a variant the read did not name yet can be put in; no ticks is the read itself', () => {
    const added = withPendingTicks(read, new Map([[tickKey('new', 'AMAZON:IT'), { included: true, landed: false }]])).byProduct.new['AMAZON:IT']
    expect(projectionIncluded(channel, added)).toBe(true)
    expect(added).toMatchObject({ published: false, state: null, externalId: null, projectionState: 'draft' })
    expect(withPendingTicks(read, new Map())).toBe(read)
  })
})

describe('pickFamilyRead', () => {
  const quick: FamilyProjections = { ...EMPTY_PROJECTIONS, version: 3, axes: [{ key: 'Colore', label: 'Colore', values: ['Nero'] }] }
  it('the quick read carries the page until the full one answers, and when the full one fails', () => {
    expect(pickFamilyRead(EMPTY_PROJECTIONS, quick)).toBe(quick)
    expect(pickFamilyRead(read, quick)).toBe(read)
    expect(pickFamilyRead(EMPTY_PROJECTIONS, EMPTY_PROJECTIONS).version).toBeUndefined()
  })
})
