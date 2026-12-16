/** The one list of the actions a person always decides (person-locks.ts): strict when it cannot judge a call. */
import { describe, expect, it } from 'vitest'
import { PERSON_LOCKS, personLocked, type PersonLockedTool } from './person-locks.js'

/** A call with this action, as the tool takes it: at the top, or in one entry of its list. */
const callOf = (tool: string, ...actions: unknown[]) => {
  const each = (PERSON_LOCKS as Record<string, { each?: string }>)[tool]?.each
  return each ? { [each]: actions.map((action) => ({ action })) } : { action: actions[0] }
}

describe('person-locks — what a person always decides', () => {
  it('a listed action follows its side', () => {
    for (const [tool, lock] of Object.entries(PERSON_LOCKS)) {
      for (const action of lock.locked) expect(personLocked(tool as PersonLockedTool, callOf(tool, action)), `${tool} ${action}`).toBe(true)
      for (const action of lock.follows) expect(personLocked(tool as PersonLockedTool, callOf(tool, action)), `${tool} ${action}`).toBe(false)
    }
  })

  it('an action it cannot judge is locked: unknown, in other letters, no text, no arguments, an unknown tool', () => {
    for (const tool of Object.keys(PERSON_LOCKS) as PersonLockedTool[]) {
      for (const args of [{ action: 'wipe' }, { action: 'ADD' }, { action: ' approve' }, { action: 7 }, { action: null }, { action: ['add'] }, null, undefined, 'add', [{ action: 'add' }]]) {
        expect(personLocked(tool, args), `${tool} ${JSON.stringify(args)}`).toBe(true)
        if (args && !Array.isArray(args) && typeof args === 'object') expect(personLocked(tool, callOf(tool, args.action)), `${tool} ${JSON.stringify(args)}`).toBe(true)
      }
    }
    expect(personLocked('no-such-tool' as never, { action: 'add' })).toBe(true)
  })

  it('a call without an action is open only where the tool\'s default is', () => {
    expect(personLocked('plan-fba-shipment', {})).toBe(false)
    expect(personLocked('set-fba-rule', {})).toBe(true)
  })

  it('a list of entries: one locked or unreadable entry locks the whole call; none at all too', () => {
    const entries = (...actions: unknown[]) => personLocked('update-shipment', callOf('update-shipment', ...actions))
    expect(entries('hold', 'split')).toBe(false)
    expect(entries('hold', 'packed')).toBe(true)
    expect(entries('hold', 'cancel')).toBe(true)
    expect(entries('hold', undefined)).toBe(true)
    expect(entries()).toBe(true)
    for (const shipments of [undefined, null, 'hold', {}, [null], ['hold']]) expect(personLocked('update-shipment', { shipments, action: 'hold' })).toBe(true)
  })

  it('what cannot be taken back, or makes a running rule do more, is locked today', () => {
    expect(Object.fromEntries(Object.entries(PERSON_LOCKS).map(([tool, lock]) => [tool, lock.locked]))).toEqual({
      'plan-fba-shipment': ['delete'], 'decide-fba-proposal': ['skip', 'undo'], 'set-fba-rule': ['change', 'delete', 'settings'], 'set-case-sizes': ['open-cases'], 'set-fba-boxes': ['open'],
      'update-fba-claim': ['draft', 'change', 'file', 'close'],
      'update-pick-batch': ['create', 'change', 'start', 'picked', 'remove', 'cancel'], 'hold-orders': ['hold-started'], 'update-shipment': ['packed', 'cancel'], 'create-shipments': ['part'],
      'update-transfer-order': ['send', 'receive', 'close', 'cancel'], 'update-recall': ['close'], 'reserve-stock': ['release', 'write-off'], 'set-stock-location': ['restore'],
      'set-reorder-settings': ['reorder'], 'set-retail-event': ['create', 'change', 'delete'],
    })
  })
})
