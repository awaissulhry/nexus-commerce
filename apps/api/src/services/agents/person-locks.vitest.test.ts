/** The one list of the actions a person always decides (person-locks.ts): strict when it cannot judge a call. */
import { describe, expect, it } from 'vitest'
import { PERSON_LOCKS, personLocked, type PersonLockedTool } from './person-locks.js'

describe('person-locks — what a person always decides', () => {
  it('a listed action follows its side', () => {
    for (const [tool, lock] of Object.entries(PERSON_LOCKS)) {
      for (const action of lock.locked) expect(personLocked(tool as PersonLockedTool, { action }), `${tool} ${action}`).toBe(true)
      for (const action of lock.follows) expect(personLocked(tool as PersonLockedTool, { action }), `${tool} ${action}`).toBe(false)
    }
  })

  it('an action it cannot judge is locked: unknown, in other letters, no text, no arguments, an unknown tool', () => {
    for (const tool of Object.keys(PERSON_LOCKS) as PersonLockedTool[]) {
      for (const args of [{ action: 'wipe' }, { action: 'ADD' }, { action: ' approve' }, { action: 7 }, { action: null }, { action: ['add'] }, null, undefined, 'add', [{ action: 'add' }]]) {
        expect(personLocked(tool, args), `${tool} ${JSON.stringify(args)}`).toBe(true)
      }
    }
    expect(personLocked('no-such-tool' as never, { action: 'add' })).toBe(true)
  })

  it('a call without an action is open only where the tool\'s default is', () => {
    expect(personLocked('plan-fba-shipment', {})).toBe(false)
    expect(personLocked('set-fba-rule', {})).toBe(true)
  })

  it('what cannot be taken back, or makes a running rule do more, is locked today', () => {
    expect(Object.fromEntries(Object.entries(PERSON_LOCKS).map(([tool, lock]) => [tool, lock.locked]))).toEqual({
      'plan-fba-shipment': ['delete'], 'decide-fba-proposal': ['skip', 'undo'], 'set-fba-rule': ['change', 'delete', 'settings'], 'set-case-sizes': ['open-cases'], 'set-fba-boxes': ['open'],
      'update-fba-claim': ['draft', 'change', 'file', 'close'],
    })
  })
})
