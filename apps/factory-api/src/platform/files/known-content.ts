import type { FactoryClient, StoredFile } from '@nexus/factory-db'
import { FILES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { isBodyData } from '@nexus/factory-domain/files/measurements'
import { anothersContent, contentWord, OWN_FILE_FOR_MS, type ContentWord, type TwinFile } from '@nexus/factory-domain/threads/chat/waiting'
import { sameFileKnownCheck } from '@nexus/factory-domain/approvals-out/rules'
import { DomainError } from '@nexus/factory-domain/core/errors'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { CHAT_DOOR_WORDS } from '@nexus/factory-domain/threads/chat/words'
import type { CommandTools, CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { passChecks, type OverrideTools } from '../overrides/overrides'
import { contentChainsOf, contentWalledFor } from './content-wall'

/**
 * What lies in the factory already with the same content as a file that is to go to a customer (by its SHA-256, whatever its name is): a message's files, a
 * designer's, the files of a question. ./content-wall.ts follows where a COPY comes from; the same picture uploaded twice names no source, so its content is
 * looked at here. The rule is factory-domain threads/chat/waiting (`contentWord`, `anothersContent`); nobody is told whose the other one is, or where.
 */

type Reader = FactoryClient | CommandTx

/** What the rule asks of a file. */
export const OWN_FILE = { createdById: true, createdAt: true, kind: true, category: true, documentTypeCode: true, priced: true, sourceFileId: true, seriesId: true } as const

/** So many files with the same content are looked at, the newest first; of more than that a person is asked in any case (a picture that everybody uses). */
const LOOKED_AT = 300

export interface KnownContent {
  /** For a writer's own new file: anything that lies here counts. */
  readonly asNew: ContentWord
  /** For a file of the record: only another customer's content counts. */
  readonly anothers: ContentWord
}

/** The customer it is to go to, and who sends it. `theyWrote`: it came in a mail of theirs, that one of us puts into their chat by hand. */
export interface GoesTo {
  readonly partyId: string
  readonly writerId: string
  readonly theyWrote?: boolean
}

/** For each of these files: what its content says about going to this customer. `client` reads every file of the tenant. */
export async function knownContentOf(client: Reader, files: readonly { readonly id: string; readonly sha256: string }[], to: GoesTo): Promise<Map<string, KnownContent>> {
  const maker = await isMaker(client, to.partyId)
  const words = new Map<string, KnownContent>()
  for (const [sha256, { twins, tooMany }] of await twinsOf(client, files, to)) {
    const atLeast = (word: ContentWord): ContentWord => (word === 'GOES' && tooMany ? 'ASK' : word)
    // A maker works with our customers' designs every day: only what never leaves (prices, a body's measures) stays there.
    if (maker) words.set(sha256, { asNew: twins.some((twin) => twin.priced || twin.measures) ? 'STAYS' : 'GOES', anothers: 'GOES' })
    else words.set(sha256, { asNew: atLeast(contentWord(twins, to.writerId)), anothers: atLeast(anothersContent(twins, to.writerId)) })
  }
  return new Map(files.map((file) => [file.id, words.get(file.sha256)!] as const))
}

/** Somebody we buy from or who works for us, and no customer or brand of ours: the wall by the source and the neutral names of a maker's files stand already. */
async function isMaker(client: Reader, partyId: string): Promise<boolean> {
  const roles = (await client.party.findUnique({ where: { id: partyId }, select: { roles: true } }))?.roles ?? []
  return roles.length > 0 && !roles.includes('CUSTOMER') && !roles.includes('BRAND')
}

/** The files with the same content as each of these, one read of all; of each content its own newest, so one that everybody has pushes no other out of the look. */
async function twinsOf(client: Reader, files: readonly { readonly id: string; readonly sha256: string }[], to: GoesTo): Promise<Map<string, { readonly twins: TwinFile[]; readonly tooMany: boolean }>> {
  const contents = [...new Set(files.map((file) => file.sha256))]
  const found = contents.length === 0 ? [] : await (client as CommandTx).$queryRaw<{ readonly id: string; readonly nth: number }[]>`
    SELECT twin."id"::text AS "id", twin."nth"::int AS "nth"
      FROM unnest(${contents}::text[]) AS content(sha)
      CROSS JOIN LATERAL (
        SELECT f."id", row_number() OVER (ORDER BY f."createdAt" DESC, f."id" DESC) AS "nth"
          FROM "StoredFile" f
         WHERE f."sha256" = content.sha AND f."id" <> ALL (${files.map((file) => file.id)}::uuid[])
         ORDER BY f."createdAt" DESC, f."id" DESC
         LIMIT ${LOOKED_AT + 1}
      ) twin`
  const over = found.filter((row) => row.nth > LOOKED_AT).map((row) => row.id)
  const read = found.length === 0 ? [] : await client.storedFile.findMany({ where: { id: { in: found.map((row) => row.id) } }, select: { ...OWN_FILE, id: true, sha256: true, status: true, partyId: true, visibility: true, recordType: true, deletedAt: true } })
  const twins = await lookedAt(client, read.filter((row) => !over.includes(row.id)), to)
  const crowded = new Set(read.filter((row) => over.includes(row.id)).map((row) => row.sha256))
  return new Map(contents.map((sha256) => [sha256, { twins: twins.filter((twin) => twin.sha256 === sha256), tooMany: crowded.has(sha256) }] as const))
}

type FoundTwin = Pick<StoredFile, keyof typeof OWN_FILE | 'id' | 'sha256' | 'status' | 'partyId' | 'visibility' | 'recordType' | 'deletedAt'>

async function lookedAt(client: Reader, rows: readonly FoundTwin[], { partyId, theyWrote }: GoesTo): Promise<(TwinFile & { readonly sha256: string })[]> {
  if (rows.length === 0) return []
  const ids = rows.map((twin) => twin.id)
  const messages = await client.message.findMany({ where: { attachmentFileIds: { hasSome: ids } }, select: { id: true, attachmentFileIds: true, authorId: true, createdAt: true, broughtById: true } })
  const brought = messages.filter((message) => message.broughtById !== null).map((message) => message.id)
  const out = new Set(brought.length === 0 ? [] : (await client.messageErasure.findMany({ where: { messageId: { in: brought } }, select: { messageId: true } })).map((mark) => mark.messageId))
  const pictures = await picturesAmong(client, ids)
  const office = await officeAmong(client, rows.map((twin) => twin.createdById))
  // One that is shared with this customer passed the content wall when it was: only the others are asked whose they are, record by record.
  const walled = await contentWalledFor(client, partyId, rows.filter((twin) => twin.partyId !== partyId).map((twin) => twin.id))
  const ours = await copiesOfOurs(client, rows.filter((twin) => walled.has(twin.id)))
  return rows.map((twin) => {
    const on = messages.filter((message) => message.attachmentFileIds.includes(twin.id))
    return {
      ...twin,
      onAMessage: on.length > 0,
      forAMessage: on.some((message) => message.authorId === twin.createdById && message.createdAt.getTime() - twin.createdAt.getTime() <= OWN_FILE_FOR_MS),
      byOffice: twin.createdById !== null && office.has(twin.createdById),
      ordersPicture: pictures.has(twin.id),
      measures: isBodyData(twin),
      walled: walled.has(twin.id),
      copyOfOurs: ours.has(twin.id),
      // Taken out of the box again within the hour (./../threads/chat/unused-upload.ts): one that stood on a record for weeks was no slip of the hand.
      slipped: twin.status === 'DELETED' && twin.deletedAt !== null && twin.deletedAt.getTime() - twin.createdAt.getTime() <= OWN_FILE_FOR_MS,
      // Only a mail of this customer's own is put right so: at every door where we send, what was once in another customer's mail stays theirs.
      takenOut: theyWrote === true && twin.status === 'DELETED' && on.length > 0 && on.every((message) => out.has(message.id)),
      withThisCustomer: twin.status === 'AVAILABLE' && twin.partyId === partyId && twin.visibility.includes('PARTNER'),
    }
  })
}

/** Those of these files that are the picture of an order or a sent order. */
export async function picturesAmong(client: Reader, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const where = { pictureFileId: { in: [...ids] } }
  const rows = [...(await client.salesOrder.findMany({ where, select: { pictureFileId: true } })), ...(await client.portalOrderRequest.findMany({ where, select: { pictureFileId: true } }))]
  return new Set(rows.flatMap((row) => (row.pictureFileId ? [row.pictureFileId] : [])))
}

/** Records on which a stranger's things lie as long as nobody knows who they are: a file there is not ours, also when one of us put it there by hand. */
const OF_STRANGERS = ['Inquiry', 'InquiryLine', 'InboundEmail'] as const

/**
 * The copies on another customer's record of a picture that is ours (a colour card, a leather): the chain of copies ends at a file one of our office put on
 * a record of no customer. It went to their order first, and from there with a question; asking the next one the same is daily work. One uploaded there by
 * hand has no source: it is theirs. So is one that began in a mail or a request of somebody we do not know yet: nobody of ours put it there.
 */
async function copiesOfOurs(client: Reader, copies: readonly { readonly id: string; readonly sourceFileId: string | null }[]): Promise<Set<string>> {
  const chains = await contentChainsOf(client, copies.filter((copy) => copy.sourceFileId !== null).map((copy) => copy.id))
  const nobodys = [...chains].filter(([, { owners }]) => {
    const first = owners.at(-1)
    return first?.kind === 'party' && first.partyId === null && owners.every((owner) => owner.kind === 'party')
  })
  if (nobodys.length === 0) return new Set()
  const firsts = await client.storedFile.findMany({ where: { id: { in: nobodys.flatMap(([, chain]) => chain.firstFileId ?? []) }, createdById: { not: null }, recordType: { notIn: [...OF_STRANGERS] } }, select: { id: true, createdById: true } })
  const office = await officeAmong(client, firsts.map((file) => file.createdById))
  const byUs = new Set(firsts.filter((file) => office.has(file.createdById!)).map((file) => file.id))
  return new Set(nobodys.flatMap(([id, chain]) => (chain.firstFileId !== null && byUs.has(chain.firstFileId) ? [id] : [])))
}

/** Those of these people who are of our office. */
async function officeAmong(client: Reader, ids: readonly (string | null)[]): Promise<Set<string>> {
  const people = [...new Set(ids.flatMap((id) => id ?? []))]
  return new Set(people.length === 0 ? [] : (await client.user.findMany({ where: { id: { in: people }, audience: 'OFFICE' }, select: { id: true } })).map((user) => user.id))
}

/** Who may share every file of this customer decides about any content themselves, said once and written down; nobody shows another customer's in silence. */
export const wordFor = (actor: Actor, at: { readonly companyId: string | null; readonly partyId: string }, word: ContentWord): ContentWord =>
  word === 'STAYS' && can(actor, FILES_MANAGE, { companyId: at.companyId, siteId: null, partyId: at.partyId }) ? 'ASK' : word

/** Whether this sharing shows the file to a customer (or a link of theirs) that did not have it. */
export const gainsCustomer = (before: { readonly visibility: readonly string[]; readonly partyId: string | null } | null, after: { readonly visibility: readonly string[]; readonly partyId: string | null }): after is { readonly visibility: readonly string[]; readonly partyId: string } =>
  after.partyId !== null && sharedOutside(after.visibility) && !(before !== null && before.partyId === after.partyId && sharedOutside(before.visibility))
const sharedOutside = (visibility: readonly string[]): boolean => visibility.includes('PARTNER') || visibility.includes('LINK')

/** The strictest word of these files of a record, for who sends them: what a door says before its press, and at it. */
export async function strictestWord(client: Reader, actor: Actor, files: readonly { readonly id: string; readonly sha256: string; readonly companyId: string | null }[], to: GoesTo): Promise<ContentWord> {
  const known = await knownContentOf(client, files, to)
  const words = files.map((file) => wordFor(actor, { companyId: file.companyId, partyId: to.partyId }, known.get(file.id)!.anothers))
  return words.includes('STAYS') ? 'STAYS' : words.includes('ASK') ? 'ASK' : 'GOES'
}

/**
 * The one question of every door where a file gains a customer, asked inside the write itself. Another customer's content: refused in words, or passed by a
 * person's yes (the override kit: a tick is enough; the history keeps it with the name). Only the office is asked: a customer's own upload is theirs.
 */
export async function passKnownContent(tools: OverrideTools & Pick<CommandTools, 'context'>, files: readonly { readonly id: string; readonly sha256: string; readonly companyId: string | null }[], partyId: string, override?: OverrideInput | null, besides: readonly CheckResult[] = []): Promise<void> {
  if (tools.context.audience !== 'office') return
  const context = tools.context as OfficeContext
  const word = await strictestWord(tools.tx, actorOf(context), files, { partyId, writerId: context.actorId })
  const { SAME_FILE_HERE, SAME_FILE_ASK } = CHAT_DOOR_WORDS
  if (word === 'STAYS') throw new DomainError('conflict', SAME_FILE_HERE.office.en, [{ path: 'refusal/SAME_FILE_HERE', message: SAME_FILE_HERE.office.en, words: SAME_FILE_HERE.office }], { en: SAME_FILE_HERE.office.en, it: SAME_FILE_HERE.office.it })
  await passChecks(tools, [...besides, ...(word === 'ASK' ? [sameFileKnownCheck(SAME_FILE_ASK.office)] : [])], override)
}
