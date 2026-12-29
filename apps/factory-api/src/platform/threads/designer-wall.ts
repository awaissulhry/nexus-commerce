import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { DomainError } from '@nexus/factory-domain/core/errors'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { CONTACT_WORDS, CUSTOMER_WORDS_LINES, designsSomewhere, GENERAL_RECORD, type ContactStep, type ContactWord } from '@nexus/factory-domain/threads/designer/contact'
import type { CommandTx } from '../../core/command'
import { actorOf, type RequestContext } from '../../core/context'
import { designerStepOf, readsCustomerWords, wallScopesOf, type WallScope } from './records'

/**
 * The designer's wall over MESSAGES (factory-domain threads/designer/contact, THE one rule; asked through records.ts
 * readsCustomerWords). A factory designer reads of a conversation: the office's words (its notes, the floor's), the quiet lines (facts of
 * the order) and what they wrote themselves. The words the customer and the office share are left out, unannounced, before a page is cut:
 * no text, no file, no count, no name of who wrote them.
 *
 * What went through the office (./designer/passes.ts) is theirs to read, that alone: a word of the customer it passed on to them, and the
 * message it sent for them.
 *
 *   wordsWhere        one conversation, its scope at hand: a part of the read's own `where`
 *   heldThreadIds     several conversations: the ones whose shared words this reader does not read, for a raw statement:
 *                       AND (NOT (m."threadId" = ANY(<held>)) OR m."audience" = 'OFFICE' OR <a quiet line of a fact> OR m."authorId" = <me>)
 *   readsMessage      one message already read
 *   holdsFile         a file that IS the customer's words: a voice note shared with it, any file shared in its general conversation (the
 *                     pictures and papers of an order stay: they are the work)
 *   assertTellsCustomer   before anything goes to the customer: a designer is refused in words (the office sends it)
 *
 * Costs no read for anybody else (designsSomewhere: the grants alone say it).
 */

type Client = FactoryClient | CommandTx

/** A message as the wall asks it. */
export interface WalledMessage {
  readonly audience: string
  readonly eventKey: string | null
  readonly authorId?: string | null
}

/** A message of the customer the office passed on to this designer (DesignerPass SHOWN, not taken back), and the one it sent for them. */
const PASSED_ON = (userId: string): Prisma.MessageWhereInput[] => [{ designerPasses: { some: { userId, kind: 'SHOWN', state: 'SENT' } } }, { designerSent: { some: { userId, kind: 'MESSAGE', state: 'SENT' } } }]
/** The same in a raw statement: `m` the message's alias, `me` the designer's id as SQL. */
export const passedOnSql = (m: string, me: string): string =>
  `EXISTS (SELECT 1 FROM "DesignerPass" dp WHERE dp."tenantId" = ${m}."tenantId" AND dp."userId" = ${me} AND dp."state" = 'SENT' AND ((dp."kind" = 'SHOWN' AND dp."messageId" = ${m}."id") OR (dp."kind" = 'MESSAGE' AND dp."sentMessageId" = ${m}."id")))`

/** The messages a designer reads where the customer's words are held. */
export const officeWordsWhere = (userId: string | undefined): Prisma.MessageWhereInput => ({ OR: [...(userId ? PASSED_ON(userId) : []), { audience: 'OFFICE' }, { AND: [{ eventKey: { not: null } }, { eventKey: { notIn: [...CUSTOMER_WORDS_LINES] } }] }, ...(userId ? [{ authorId: userId }] : [])] })

/** The same for a message already read. */
export const isOfficeWords = (message: WalledMessage, userId: string | undefined): boolean => message.audience === 'OFFICE' || (message.eventKey !== null && !(CUSTOMER_WORDS_LINES as readonly string[]).includes(message.eventKey)) || (userId !== undefined && message.authorId === userId)

/** The messages of this record's conversation the office reader reads: every one, or a designer's. */
export const wordsWhere = (actor: Actor, recordType: string, scope: WallScope): Prisma.MessageWhereInput => (actor.audience !== 'office' || readsCustomerWords(actor, recordType, scope) ? {} : officeWordsWhere(actor.userId))

/** Whether the office reader reads this message of the record's conversation. */
export const readsMessage = (actor: Actor, recordType: string, scope: WallScope, message: WalledMessage): boolean =>
  actor.audience !== 'office' || readsCustomerWords(actor, recordType, scope) || isOfficeWords(message, actor.userId)

/** A file whose content is the customer's or the office's words to it (see the head): held where its conversation's words are. */
export const holdsFile = (actor: Actor, recordType: string, scope: WallScope, file: { readonly kind: string; readonly visibility: readonly string[]; readonly createdById?: string | null }): boolean =>
  actor.audience === 'office' &&
  file.visibility.includes('PARTNER') &&
  (file.kind === 'AUDIO' || recordType === GENERAL_RECORD) &&
  !readsCustomerWords(actor, recordType, scope) &&
  !(actor.userId !== undefined && file.createdById === actor.userId)

/** Whether the file came with a word the office passed on to this person (or sent for them): theirs to open, that one alone. */
export async function passedFile(client: Client, userId: string, fileId: string): Promise<boolean> {
  return (await client.message.findFirst({ where: { attachmentFileIds: { has: fileId }, OR: PASSED_ON(userId) }, select: { id: true } })) !== null
}

/** What a page tells its reader of the wall: a designer's contact with this record's customer; nothing for anybody else. */
export function contactOf(actor: Actor, recordType: string, scope: WallScope): { readonly contact?: ContactStep } {
  const step = designerStepOf(actor, recordType, scope)
  return step === null ? {} : { contact: step }
}

/** Of these threads, the ids whose shared words this office reader does not read (none for anybody but a designer: no read). */
export async function heldThreadIds(client: Client, actor: Actor, threadIds: readonly string[]): Promise<string[]> {
  if (threadIds.length === 0 || !designsSomewhere(actor)) return []
  const threads = await client.thread.findMany({ where: { id: { in: [...new Set(threadIds)] } }, select: { id: true, recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } })
  const scopeOf = await wallScopesOf(client, threads)
  return threads.filter((thread) => !readsCustomerWords(actor, thread.recordType, scopeOf(thread))).map((thread) => thread.id)
}

/** 403 in the designer's words (`refusal/DESIGNER_<word>`): the office sends it. */
export function onlyOffice(word: ContactWord): DomainError {
  const words = CONTACT_WORDS[word]
  return new DomainError('forbidden', words.en, [{ path: `refusal/DESIGNER_${word}`, message: words.en, words }], { en: words.en, it: words.it })
}

/** Before something reaches the customer of this record: a designer without the office's yes is refused; anybody else passes. */
export function assertTellsCustomer(context: RequestContext, recordType: string, scope: WallScope, word: ContactWord = 'ONLY_OFFICE'): void {
  if (context.audience === 'office' && !readsCustomerWords(actorOf(context), recordType, scope)) throw onlyOffice(word)
}
