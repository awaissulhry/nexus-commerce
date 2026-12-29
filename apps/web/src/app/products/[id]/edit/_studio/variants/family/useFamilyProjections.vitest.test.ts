/**
 * The family read's mapping onto the Variants page: an Amazon listing whose ASIN is pending arrives as `asin_pending`
 * and reads "Published · ASIN pending" — published, and never a Draft.
 */
import { describe, expect, it } from 'vitest'

import { projectionMeta } from '@/design-system/grid/renderers/projection'

import { excludedSomewhere, projectionIncluded, projectionState, unreadFacts } from './projections'
import { fromStudio, type StudioFamilyResponse } from './useFamilyProjections'

const body = (state: string, externalId: string | null): StudioFamilyResponse => ({
  version: 1,
  channels: [{ channel: 'AMAZON', market: 'IT', connected: true, label: 'Amazon · IT', accountId: 'account-a' }],
  parent: { id: 'parent', projections: { 'AMAZON:IT': { state, externalId, listings: 1 } } },
  children: [{ id: 'child', projections: { 'AMAZON:IT': { included: true, state, externalId } } }],
})

describe('fromStudio', () => {
  it('reads asin_pending as a published row with its own word', () => {
    const projections = fromStudio(body('asin_pending', null))
    const channel = projections.channels[0]
    for (const id of ['child', 'parent']) {
      const row = projections.byProduct[id]['AMAZON:IT']
      expect(row).toMatchObject({ included: true, published: true, projectionState: 'asin-pending', externalId: null })
      expect(projectionMeta(projectionState(channel, row)).label).toBe('Published · ASIN pending')
    }
  })

  it('keeps Listed and Draft as they were', () => {
    const listed = fromStudio(body('listed', 'B0TEST0001')).byProduct.child['AMAZON:IT']
    expect(listed).toMatchObject({ published: true, projectionState: 'listed' })
    const draft = fromStudio(body('draft', null)).byProduct.child['AMAZON:IT']
    expect(draft).toMatchObject({ published: false, projectionState: 'draft' })
  })

  it('reads the row vocabulary’s `pending` as published too', () => {
    const row = fromStudio(body('pending', null)).byProduct.child['AMAZON:IT']
    expect(row).toMatchObject({ published: true, state: 'pending', projectionState: undefined })
    expect(projectionState(fromStudio(body('pending', null)).channels[0], row)).toBe('asin-pending')
  })

  it('a place that could not be read is "Not known" with its reason: no tick, not "Not set up", not left out', () => {
    const unread = { included: false, state: 'not_set_up', externalId: null, unread: true, reason: 'The store did not answer.' }
    const projections = fromStudio({ ...body('listed', 'B0TEST0001'),
      parent: { id: 'parent', projections: { 'AMAZON:IT': { ...unread, listings: 1 } } },
      children: [{ id: 'child', projections: { 'AMAZON:IT': unread } }] })
    const row = projections.byProduct.child['AMAZON:IT']
    expect(unreadFacts(row)).toEqual({ word: 'Not known', title: 'This place could not be read: The store did not answer. Reload the page to try again.' })
    expect(unreadFacts(projections.byProduct.parent['AMAZON:IT'])?.word).toBe('Not known')
    expect(projectionIncluded(projections.channels[0], row)).toBeNull()
    expect(excludedSomewhere(projections, ['child'])).toEqual([])
    // A place that was read keeps its own words.
    expect(unreadFacts(fromStudio(body('listed', 'B0TEST0001')).byProduct.child['AMAZON:IT'])).toBeNull()
  })
})
