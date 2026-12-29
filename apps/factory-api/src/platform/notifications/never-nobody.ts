import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { activeOwners } from '../auth/roles/access'
import { mayOnThread, wallScopeOf, type WallScope } from '../threads/records'
import { MAX_PEOPLE, type RuleContext } from './fan-out'
import { followersOf } from '../threads/followers'

/** The most people one note asks for instead (thread.message_posted `alsoTell`). */
const MOST = 50

/**
 * A change from outside (a customer's, a supplier's) of goods that are printed or being cut is never told to nobody. The bell tells whoever is on the
 * record; this is who is told when nobody is: everybody of the office who may change the record (`change`, over its company and its customer) and reads
 * its conversation, and when there is nobody of them, the Owners. Not who follows the record in silence: they chose that.
 */
export async function toldInstead(context: RuleContext, record: { readonly type: string; readonly id: string; readonly place: { readonly companyId: string; readonly siteId: string | null; readonly partyId: string }; readonly wall: WallScope }, change: Permission): Promise<string[]> {
  const silent = new Set((await context.tx.recordFollower.findMany({ where: { recordType: record.type, recordId: record.id, muted: true }, select: { userId: true } })).map((row) => row.userId))
  const readers = async (ids: readonly string[], may: (actor: Parameters<typeof can>[0]) => boolean) => {
    const found: string[] = []
    for (const userId of ids) {
      if (found.length === MOST) break
      const reader = silent.has(userId) ? null : await context.reader(userId)
      if (reader && may(reader.actor) && mayOnThread(reader.actor, THREADS_READ, record.type, record.wall)) found.push(userId)
    }
    return found
  }
  const office = await context.tx.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: { id: 'asc' }, take: MAX_PEOPLE, select: { id: true } })
  const changers = await readers(office.map((user) => user.id), (actor) => can(actor, change, record.place))
  return changers.length > 0 ? changers : readers(await activeOwners(context.tx, context.now, record.place.companyId), () => true)
}

type ThreadOf = Parameters<typeof wallScopeOf>[1]
/** The office people the bell will tell of a note on these records: who follows them and reads their conversations, but not who did it nor who hears of it elsewhere. */
export async function toldPeople(context: RuleContext, records: readonly { readonly type: string; readonly id: string; readonly thread: ThreadOf }[], causedById: string | null, skip: ReadonlySet<string> = new Set()): Promise<string[]> {
  const told = new Set<string>()
  for (const record of records) {
    const scope = await wallScopeOf(context.tx, record.thread)
    for (const userId of await followersOf(context.tx, { type: record.type, id: record.id })) {
      if (userId === causedById || skip.has(userId) || told.has(userId)) continue
      const reader = await context.reader(userId)
      if (reader && mayOnThread(reader.actor, THREADS_READ, record.type, scope)) told.add(userId)
    }
  }
  return [...told].sort()
}
