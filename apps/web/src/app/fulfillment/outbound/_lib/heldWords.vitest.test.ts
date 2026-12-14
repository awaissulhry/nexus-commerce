import { describe, expect, it } from 'vitest'
import { comingLater, needsPermission } from './heldWords'

describe('heldWords', () => {
  it('comingLater: alone, or with its reason, one sentence', () => {
    expect(comingLater()).toBe('Coming later.')
    expect(comingLater('  ')).toBe('Coming later.')
    expect(comingLater('the merged label PDF needs a backend')).toBe('Coming later: the merged label PDF needs a backend.')
    expect(comingLater('waits for the Owner.')).toBe('Coming later: waits for the Owner.')
  })

  it('needsPermission: names the permission and the action', () => {
    expect(needsPermission('Manage outbound', 'change the ship queue')).toBe('You need the Manage outbound permission to change the ship queue.')
    expect(needsPermission('Manage outbound', 'send tracking to the channels.')).toBe('You need the Manage outbound permission to send tracking to the channels.')
  })
})
