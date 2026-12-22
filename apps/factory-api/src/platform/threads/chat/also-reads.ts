import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { ChatWords } from '@nexus/factory-domain/threads/chat/words'
import { serverClock } from '../../../core/time'
import { partyReaders } from '../../portal/tasks/people'
import { officeReadersOf } from '../office-readers'
import { mayOnThread } from '../records'
import { facesFor, inTenant, type ChatReader, type OpenedChat } from './chat-reader'
import { chatPeopleIdsOf } from './people'

/**
 * "Also reads it": a chat's people are the ones somebody put into it, but more may open it by what they do — Sales and the owner every group of
 * their customers, the customer's buyer every group of its own company, everybody with the right the chat of an order. The chat's info says so in
 * one line, by what they do and never by name, so nobody thinks a chat of one is read by one.
 *
 * The office reads both sides. The customer reads its own people's roles; of the factory only that somebody there reads it too (who works in
 * which role stays the factory's, as its hidden faces do).
 */
export interface AlsoReads {
  readonly office: ChatWords[]
  readonly officeReads: boolean
  readonly customer: ChatWords[]
}

const NOBODY: AlsoReads = Object.freeze({ office: [], officeReads: false, customer: [] })

/** Each thing people do, once, in the order of the alphabet. */
function rolesOf(words: readonly (ChatWords | null | undefined)[]): ChatWords[] {
  const seen = new Map<string, ChatWords>()
  for (const word of words) if (word && !seen.has(word.en)) seen.set(word.en, { en: word.en, it: word.it })
  return [...seen.values()].sort((a, b) => a.en.localeCompare(b.en))
}

export async function alsoReadsOf(reader: ChatReader, opened: OpenedChat): Promise<AlsoReads> {
  if (opened.group?.deletedAt) return NOBODY
  const now = serverClock.now()
  const record = { type: opened.key.type, id: opened.key.id }
  const { tenantId } = reader.door === 'office' ? reader.context : reader.caller.context
  const found = await inTenant(reader, async (db: FactoryClient) => {
    const inside = new Set(await chatPeopleIdsOf(db, opened.key.type, opened.key.id))
    const { scope, people } = await officeReadersOf(db, tenantId, record, now)
    // The designer's wall: one who does not read the customer's words does not "also read" this chat.
    const office = people.filter((person) => person.readsCustomer && !inside.has(person.id)).map((person) => person.id)
    const partyId = opened.partyId
    const companyIds = partyId === null ? [] : opened.companyId ? [opened.companyId] : (await db.company.findMany({ orderBy: { id: 'asc' }, take: 50, select: { id: true } })).map((row) => row.id)
    const customer = new Set<string>()
    for (const companyId of companyIds) {
      for (const person of await partyReaders(db, tenantId, partyId!, companyId, now)) {
        if (!inside.has(person.personId) && mayOnThread({ ...person.actor, userId: person.personId }, THREADS_READ, record.type, scope)) customer.add(person.personId)
      }
    }
    return { office, customer: [...customer] }
  })
  const book = await facesFor(reader, [...found.office, ...found.customer])
  return {
    office: reader.door === 'office' ? rolesOf(found.office.map((id) => book.of(id)?.role)) : [],
    officeReads: found.office.length > 0,
    customer: rolesOf(found.customer.map((id) => book.of(id)?.role)),
  }
}
