import { afterEach, describe, expect, it, vi } from 'vitest'

const lifecycle = vi.hoisted(() => ({
  cleanup: null as (() => void) | null,
  scopeGuard: null as (() => boolean | string) | null,
}))

vi.mock('react', () => ({
  useEffect: (effect: () => () => void) => { lifecycle.cleanup = effect() },
}))

vi.mock('../contracts', () => ({
  usePublicationBarrier: () => () => vi.fn(),
  useStudioScope: () => ({
    registerScopeChangeGuard: (guard: () => boolean | string) => {
      lifecycle.scopeGuard = guard
      return vi.fn()
    },
  }),
}))

import { CellSaveTracker } from '@/design-system/grid/editors/roundTrip'
import { PLACE_WORDS } from '../placeChange'
import { useSheetPublicationGuard } from './useSheetPublicationGuard'

describe('sheet scope-change guard', () => {
  afterEach(() => {
    lifecycle.cleanup?.()
    lifecycle.cleanup = null
    lifecycle.scopeGuard = null
  })

  it.each([['saving', PLACE_WORDS.saving], ['waiting', PLACE_WORDS.saving], ['refused', PLACE_WORDS.refused], ['unknown', PLACE_WORDS.saving]] as const)(
    'keeps a %s cell on its current destination for review, and says why',
    (state, words) => {
      const tracker = new CellSaveTracker()
      tracker.set('row-1', 'title', state, state === 'refused' ? 'The server refused this value.' : undefined)

      useSheetPublicationGuard(
        { flush: async () => {}, pending: 0, unknownCount: 0 },
        tracker,
        () => ({ getEditingCells: () => [] }),
      )

      expect(lifecycle.scopeGuard?.()).toBe(words)
    },
  )

  it('permits a destination change after the only tracked cell is confirmed saved', () => {
    const tracker = new CellSaveTracker()
    tracker.set('row-1', 'title', 'saved')

    useSheetPublicationGuard(
      { flush: async () => {}, pending: 0, unknownCount: 0 },
      tracker,
      () => ({ getEditingCells: () => [] }),
    )

    expect(lifecycle.scopeGuard?.()).toBe(true)
  })
})
