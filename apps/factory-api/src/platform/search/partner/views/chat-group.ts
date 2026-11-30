import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { CHAT_GROUP_RECORD } from '@nexus/factory-domain/threads/chat/group-wall'
import { groupFactsOf, mayOnThread } from '../../../threads/records'
import { definePartnerView, type PartnerReader, type PartnerRecord } from '../view'

/**
 * A chat group of the partner's organisation (owr- S1 THE CHAT, owr-s1-1 step 3; LF2 plan.md § 3 D2 a; the members-only pattern of
 * ./project.ts): opened on its thread (platform/threads/partner: read, post, files, read mark, drafts) and listed in the portal's
 * chat list (platform/threads/chat/conversations). NEVER found by the portal search (`group: null`).
 *
 * THE GROUP WALL: a group opens to the portal person who is one of its people (an open ChatGroupMember row of theirs), or who holds
 * portal.chatGroups.manage over its party (the customer's buyer, D2 a) — the threads' own mayOnThread over the group's facts
 * (records.ts groupFactsOf, the resolver's read), so every portal thread route keeps the wall with no other change. Another person
 * of the same company finds nothing (not found, never "you were not added"); a person of another company reads no row at all (the
 * party wall: ChatGroup.partyId, the database's). A DELETED group still opens to those readers by its id (status DELETED: its
 * messages stay; every write is refused); the lists leave it out.
 *
 * Read in the PARTNER scope: its name and when it was made — never who made it or who deleted it as a name (ids only, never shown).
 */
export default definePartnerView({
  recordType: CHAT_GROUP_RECORD,
  group: null,
  kinds: ['CUSTOMER'],
  async read(client, ids, reader?: PartnerReader): Promise<PartnerRecord[]> {
    if (ids.length === 0 || !reader) return []
    const facts = await groupFactsOf(client, ids)
    if (facts.size === 0) return []
    const rows = await client.chatGroup.findMany({ where: { id: { in: [...facts.keys()] } }, select: { id: true, companyId: true, name: true, deletedAt: true, createdAt: true } })
    return rows
      .filter((row) => {
        const scope = facts.get(row.id)
        return scope !== undefined && mayOnThread(reader.actor, THREADS_READ, CHAT_GROUP_RECORD, scope)
      })
      .map((row) => ({ id: row.id, companyId: row.companyId, theirRef: null, ourRef: null, subtitle: row.name, status: row.deletedAt ? 'DELETED' : 'OPEN', date: row.createdAt, words: [] }))
  },
})
