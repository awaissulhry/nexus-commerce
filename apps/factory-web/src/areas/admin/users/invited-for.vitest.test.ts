import { describe, expect, it } from 'vitest'
import { roleInvitedFor } from './model'

/** Who comes for a second person with one right finds the role that has it first, and ticked. Made-up roles. */
describe('the role of a second person', () => {
  const role = (id: string, permissions: string[]) => ({ id, permissions })
  const ROLES = [role('owner', ['quality.lots.release', 'admin.all', 'users.invite']), role('quality', ['quality.lots.release', 'quality.lots.view']), role('sales', ['orders.view'])]
  it('is the one that may do it and little else', () => {
    expect(roleInvitedFor(ROLES, 'releaseLots')?.id).toBe('quality')
    expect(roleInvitedFor([ROLES[2]!], 'releaseLots')).toBeNull()
  })
  it('nothing asked, or a word nobody knows: no role is ticked, so no link ticks a right of its own', () => {
    for (const what of [null, undefined, '', 'users.invite', 'admin.all', 'constructor']) expect(roleInvitedFor(ROLES, what)).toBeNull()
  })
})
