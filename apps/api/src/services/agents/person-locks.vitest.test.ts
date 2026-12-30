/** The one list of the actions a person always decides (person-locks.ts): strict when it cannot judge a call. */
import { describe, expect, it } from 'vitest'
import { lockedByPreview, OWNER_LOCKS, ownerOnly, PERSON_LOCKS, personLocked, type PersonLockedTool, writesToManyBuyers, writesToOneBuyer } from './person-locks.js'

/** A call with this action, as the tool takes it: at the top, or in one entry of its list. */
const callOf = (tool: string, ...actions: unknown[]) => {
  const { each, key = 'action' } = (PERSON_LOCKS as Record<string, { each?: string; key?: string }>)[tool] ?? {}
  return each ? { [each]: actions.map((action) => ({ [key]: action })) } : { [key]: actions[0] }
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
      'set-message-settings': ['channel-on'],
      // What was stopped writes to buyers again.
      'resume-automation': ['review-mailer', 'buyer-messages'],
      'set-review-requests': ['go-on', 'make-rule', 'change-rule', 'delete-rule', 'set-days', 'set-hours', 'put-back'],
      'set-automatic-message': ['delete'], 'run-automatic-messages': ['by-itself'], 'decide-automatic-drafts': ['send-several'],
      // Round 37 — what a buyer sees in the store.
      'send-shopify-changes': ['send', 'resume', 'put-back'],
      'set-price-sale': ['make', 'change', 'move', 'start-again'],
      'set-shop-discount': ['create', 'change', 'start-again', 'delete'],
      'set-shop-collection': ['create', 'change', 'add-products', 'remove-products', 'arrange', 'publish', 'delete', 'put-back'],
    })
  })
})

describe('Round 37 — a lock by what Nexus found', () => {
  it('only words lock; anything else, or no preview, says nothing', () => {
    expect(lockedByPreview({ personDecides: 'every visitor can read it' })).toBe('every visitor can read it')
    for (const preview of [null, undefined, 'x', {}, { personDecides: '' }, { personDecides: false }, { personDecides: { a: 1 } }]) expect(lockedByPreview(preview)).toBeNull()
  })
})

describe('Round 36 — many buyers, and an owner', () => {
  it('a plan that writes to buyers twice is locked; one such step, and any number of other steps, is not', () => {
    const step = (toolName: string) => ({ toolName })
    expect(writesToManyBuyers([step('answer-buyer'), step('set-price')])).toBe(false)
    expect(writesToManyBuyers([step('answer-buyer'), step('send-customer-message')])).toBe(true)
    expect(writesToManyBuyers([step('request-review'), step('request-review')])).toBe(true)
    // A public answer to a review stands for ever: it counts like a message to a buyer.
    expect(writesToManyBuyers([step('reply-to-review'), step('reply-to-review')])).toBe(true)
    expect(writesToOneBuyer('reply-to-review', {})).toBe(true)
    // Stopping drafts writes to nobody.
    const drafts = (action: string) => ({ toolName: 'decide-automatic-drafts', args: { action } })
    expect(writesToManyBuyers([drafts('stop'), drafts('stop'), step('answer-buyer')])).toBe(false)
    expect(writesToManyBuyers([drafts('send'), step('answer-buyer')])).toBe(true)
  })
  it('who may approve: starting by itself and a channel on need an owner, also when the action cannot be read; a brake and the rest do not', () => {
    expect([{ action: 'by-itself' }, {}, null, { action: 7 }].map((args) => ownerOnly('run-automatic-messages', args))).toEqual([true, true, true, true])
    expect(ownerOnly('run-automatic-messages', { action: 'drafts' })).toBe(false)
    expect(ownerOnly('set-message-settings', { action: 'channel-on' })).toBe(true)
    expect(ownerOnly('set-message-settings', { action: 'channel-off' })).toBe(false)
    expect(ownerOnly('set-price', {})).toBe(false)
    expect(ownerOnly('toString', {})).toBe(false)
    // Every such action is one a person always decides.
    for (const [tool, actions] of Object.entries(OWNER_LOCKS)) expect((PERSON_LOCKS as Record<string, { locked: readonly string[] }>)[tool].locked, tool).toEqual(expect.arrayContaining([...actions]))
  })
})
