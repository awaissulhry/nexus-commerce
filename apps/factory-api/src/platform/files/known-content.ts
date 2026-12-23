import type { FactoryClient } from '@nexus/factory-db'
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
import { contentOwnersOf, contentWalledFor } from './content-wall'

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

/** For each of these files: what its content says about going to this customer. `client` reads every file of the tenant. */
export async function knownContentOf(client: Reader, files: readonly { readonly id: string; readonly sha256: string }[], to: { readonly partyId: string; readonly writerId: string }): Promise<Map<string, KnownContent>> {
  const words = new Map<string, KnownContent>()
  const ids = files.map((file) => file.id)
  // Each content by itself: one that everybody has never pushes another customer's design out of the look.
  for (const sha256 of new Set(files.map((file) => file.sha256))) {
    const { twins, tooMany } = await twinsOf(client, sha256, ids, to.partyId)
    const atLeast = (word: ContentWord): ContentWord => (word === 'GOES' && tooMany ? 'ASK' : word)
    words.set(sha256, { asNew: atLeast(contentWord(twins, to.writerId)), anothers: atLeast(anothersContent(twins, to.writerId)) })
  }
  return new Map(files.map((file) => [file.id, words.get(file.sha256)!] as const))
}

async function twinsOf(client: Reader, sha256: string, besides: readonly string[], partyId: string): Promise<{ readonly twins: TwinFile[]; readonly tooMany: boolean }> {
  const found = await client.storedFile.findMany({
    where: { sha256, id: { notIn: [...besides] } },
    select: { ...OWN_FILE, id: true, status: true, partyId: true, visibility: true, recordType: true, deletedAt: true },
    orderBy: { createdAt: 'desc' },
    take: LOOKED_AT + 1,
  })
  if (found.length === 0) return { twins: [], tooMany: false }
  const rows = found.slice(0, LOOKED_AT)
  const ids = rows.map((twin) => twin.id)
  const creators = [...new Set(rows.flatMap((twin) => (twin.createdById ? [twin.createdById] : [])))]
  const messages = await client.message.findMany({ where: { attachmentFileIds: { hasSome: ids } }, select: { attachmentFileIds: true, authorId: true, createdAt: true } })
  const pictures = await picturesAmong(client, ids)
  const office = creators.length === 0 ? [] : await client.user.findMany({ where: { id: { in: creators }, audience: 'OFFICE' }, select: { id: true } })
  // One that is shared with this customer passed the content wall when it was: only the others are asked whose they are, record by record.
  const walled = await contentWalledFor(client, partyId, rows.filter((twin) => twin.partyId !== partyId).map((twin) => twin.id))
  const ours = await copiesOfOurs(client, rows.filter((twin) => walled.has(twin.id)))
  const twins = rows.map((twin): TwinFile => {
    const on = messages.filter((message) => message.attachmentFileIds.includes(twin.id))
    return {
      ...twin,
      onAMessage: on.length > 0,
      forAMessage: on.some((message) => message.authorId === twin.createdById && message.createdAt.getTime() - twin.createdAt.getTime() <= OWN_FILE_FOR_MS),
      byOffice: office.some((user) => user.id === twin.createdById),
      ordersPicture: pictures.has(twin.id),
      measures: isBodyData(twin),
      walled: walled.has(twin.id),
      copyOfOurs: ours.has(twin.id),
      // Taken out of the box again within the hour (./../threads/chat/unused-upload.ts): one that stood on a record for weeks was no slip of the hand.
      slipped: twin.status === 'DELETED' && twin.deletedAt !== null && twin.deletedAt.getTime() - twin.createdAt.getTime() <= OWN_FILE_FOR_MS,
      withThisCustomer: twin.status === 'AVAILABLE' && twin.partyId === partyId && twin.visibility.includes('PARTNER'),
    }
  })
  return { twins, tooMany: found.length > LOOKED_AT }
}

/** Those of these files that are the picture of an order or a sent order. */
export async function picturesAmong(client: Reader, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const where = { pictureFileId: { in: [...ids] } }
  const rows = [...(await client.salesOrder.findMany({ where, select: { pictureFileId: true } })), ...(await client.portalOrderRequest.findMany({ where, select: { pictureFileId: true } }))]
  return new Set(rows.flatMap((row) => (row.pictureFileId ? [row.pictureFileId] : [])))
}

/** The copies that went with a question to another customer, of a picture that is nobody's but ours (a colour card, a leather): asking the next one is daily work. */
async function copiesOfOurs(client: Reader, copies: readonly { readonly id: string; readonly recordType: string; readonly sourceFileId: string | null }[]): Promise<Set<string>> {
  const asked = copies.flatMap((copy) => (copy.recordType === 'ApprovalRequest' && copy.sourceFileId ? [{ id: copy.id, sourceFileId: copy.sourceFileId }] : []))
  if (asked.length === 0) return new Set()
  const owners = await contentOwnersOf(client, asked.map((copy) => copy.sourceFileId))
  return new Set(asked.filter((copy) => (owners.get(copy.sourceFileId) ?? []).length > 0 && owners.get(copy.sourceFileId)!.every((owner) => owner.kind === 'party' && owner.partyId === null)).map((copy) => copy.id))
}

/** Who may share every file of this customer decides about any content themselves, said once and written down; nobody shows another customer's in silence. */
export const wordFor = (actor: Actor, at: { readonly companyId: string | null; readonly partyId: string }, word: ContentWord): ContentWord =>
  word === 'STAYS' && can(actor, FILES_MANAGE, { companyId: at.companyId, siteId: null, partyId: at.partyId }) ? 'ASK' : word

/** Whether this sharing shows the file to a customer (or a link of theirs) that did not have it. */
export const gainsCustomer = (before: { readonly visibility: readonly string[]; readonly partyId: string | null } | null, after: { readonly visibility: readonly string[]; readonly partyId: string | null }): after is { readonly visibility: readonly string[]; readonly partyId: string } =>
  after.partyId !== null && sharedOutside(after.visibility) && !(before !== null && before.partyId === after.partyId && sharedOutside(before.visibility))
const sharedOutside = (visibility: readonly string[]): boolean => visibility.includes('PARTNER') || visibility.includes('LINK')

/**
 * The one question of every door where a file gains a customer, asked inside the write itself. Another customer's content: refused in words, or passed by a
 * person's yes (the override kit: a tick is enough; the history keeps it with the name). Only the office is asked: a customer's own upload is theirs.
 */
export async function passKnownContent(tools: OverrideTools & Pick<CommandTools, 'context'>, files: readonly { readonly id: string; readonly sha256: string; readonly companyId: string | null }[], partyId: string, override?: OverrideInput | null, besides: readonly CheckResult[] = []): Promise<void> {
  if (tools.context.audience !== 'office') return
  const context = tools.context as OfficeContext
  const known = await knownContentOf(tools.tx, files, { partyId, writerId: context.actorId })
  const words = files.map((file) => wordFor(actorOf(context), { companyId: file.companyId, partyId }, known.get(file.id)!.anothers))
  const { SAME_FILE_HERE, SAME_FILE_ASK } = CHAT_DOOR_WORDS
  if (words.includes('STAYS')) throw new DomainError('conflict', SAME_FILE_HERE.office.en, [{ path: 'refusal/SAME_FILE_HERE', message: SAME_FILE_HERE.office.en, words: SAME_FILE_HERE.office }])
  await passChecks(tools, [...besides, ...(words.includes('ASK') ? [sameFileKnownCheck(SAME_FILE_ASK.office)] : [])], override)
}
