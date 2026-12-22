import { describe, expect, it } from 'vitest'
import { defaultProblems } from '../locations-depth/defaults'
import { LOCATION_CODE } from './rules'
import { freePlaceCode, missingPlaces, USUAL_PLACES } from './usual'

describe('the places a plant starts with', () => {
  it('an empty plant lacks all four; a place that does the work already is enough', () => {
    expect(missingPlaces([]).map((place) => place.kind)).toEqual(['RECEIVING', 'QUARANTINE', 'WAREHOUSE', 'FINISHED_GOODS'])
    expect(missingPlaces([{ kind: 'RECEIVING', status: 'ACTIVE' }, { kind: 'BIN', status: 'ACTIVE' }]).map((place) => place.kind)).toEqual(['QUARANTINE', 'FINISHED_GOODS'])
    expect(missingPlaces(USUAL_PLACES.map(({ kind }) => ({ kind, status: 'ACTIVE' as const })))).toEqual([])
    // An archived dock takes no delivery.
    expect(missingPlaces([{ kind: 'RECEIVING', status: 'ARCHIVED' }]).map((place) => place.kind)).toContain('RECEIVING')
  })

  it('each may be the usual place of what it is named for, and has a code a label can carry', () => {
    for (const place of USUAL_PLACES) {
      expect(place.code).toMatch(LOCATION_CODE)
      for (const { purpose, itemKind } of place.defaults) expect(defaultProblems(purpose, itemKind, { code: place.code, kind: place.kind, status: 'ACTIVE', siteId: 's' }, 's'), `${place.code} ${purpose}`).toEqual([])
    }
  })

  it('a code that was given once is not given again', () => {
    expect(freePlaceCode('STORE', new Set())).toBe('STORE')
    expect(freePlaceCode('STORE', new Set(['STORE', 'STORE-2']))).toBe('STORE-3')
  })
})
