import { describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CommandCaller } from '../../../core/command'
import { sendFromThread } from '../../email-out/outbound'
import { bridgeMessagesWhere } from './access'

/**
 * Session 5 N23 (lead's review, the money wall): an email never reaches the floor. The one rule of what a bridge's floor people read takes
 * only what was written in the app or the portal, and no email goes out of a bridge. Made-up ids; the database part:
 * chat/bridges.pg.vitest.test.ts.
 */

describe('bridgeMessagesWhere: what the floor reads of a chat with the brand', () => {
  it('shared words of the app and the portal only: never an email, an office note, an amount, a quiet line, one still in its undo window', () => {
    const threadId = newId()
    expect(bridgeMessagesWhere(threadId)).toEqual({ threadId, audience: 'PARTNER', channel: { in: ['APP', 'PORTAL'] }, held: false, amount: null, eventKey: null })
  })
})

describe('an email out of a chat with the floor', () => {
  const me = newId()
  const group = newId()
  const office = (bridges: number): CommandCaller => {
    const client = {
      thread: { findFirst: async () => null },
      chatGroup: { findMany: async () => [{ id: group, companyId: null, partyId: newId(), deletedAt: null }] },
      chatGroupMember: { findMany: async () => [{ groupId: group, userId: me }] },
      chatFloorBridge: { count: async ({ where }: { where: { groupId: string } }) => (where.groupId === group ? bridges : 0) },
    }
    return {
      factoryContext: { audience: 'office', tenantId: newId(), actorId: me, grants: [{ permissions: ['threads.read', 'email.send', 'threads.groups.manage'], companies: 'all', sites: 'all', parties: 'all' }], requestId: 'x' },
      withClient: (work: (db: never) => Promise<unknown>) => work(client as never),
    } as unknown as CommandCaller
  }
  const send = (caller: CommandCaller) => sendFromThread(caller, { type: 'ChatGroup', id: group }, { to: ['person@example.com'], body: 'Made-up words' }).then(() => null, (error: { issues?: { path?: string }[] }) => String(error.issues?.[0]?.path ?? ''))

  it('is refused in words (BRIDGE_NO_MAIL), nothing written', async () => {
    expect(await send(office(1))).toBe('refusal/BRIDGE_NO_MAIL')
  })
  it('out of any other chat group it goes on to the send itself', async () => {
    expect(await send(office(0))).not.toBe('refusal/BRIDGE_NO_MAIL')
  })
})
