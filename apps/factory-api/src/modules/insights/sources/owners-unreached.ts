import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { ownerUnreachedWords } from '@nexus/factory-domain/insights/words'
import { activeOwners } from '../../../platform/auth/roles/access'
import { unreachedAmong } from '../../../platform/notifications/unreached'
import type { Source } from './common'

/**
 * An Owner no mail reaches: the news that the factory's own bank account changed must arrive, and this one did not (NEWS), or it would not (ADDRESS).
 * They cannot know it themselves, so it stands here for whoever looks after the sign-ins — the other Owners first — until the news was read, a mail
 * arrives again, or two weeks are over. Opened on that person's page (platform/notifications/unreached.ts).
 */
export const ownersUnreached: Source = async ({ caller, viewer }) =>
  caller.withClient(async (db) => {
    const owners = await db.user.findMany({ where: { id: { in: await activeOwners(db, viewer.now) } }, select: { id: true, email: true, displayName: true }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }] })
    const unreached = await unreachedAmong(db, owners, viewer.now)
    const candidates = owners.flatMap((owner): AttentionCandidate[] => {
      const why = unreached.get(owner.id)
      if (!why) return []
      const state = why.news ? ('NEWS' as const) : why.address!.why
      return [
        {
          kind: 'OWNER_UNREACHED',
          state,
          severity: state === 'NEWS' ? 'HIGH' : 'MEDIUM',
          record: { type: 'User', id: owner.id, label: owner.displayName },
          scope: { companyId: why.news?.companyId ?? null, siteId: null, partyId: null },
          ...ownerUnreachedWords({ state, name: owner.displayName, address: owner.email, company: why.news?.company ?? '' }),
          due: null,
          since: why.news?.since ?? why.address!.since,
          condition: [state],
        },
      ]
    })
    return { kind: 'OWNER_UNREACHED', candidates, complete: true }
  })
