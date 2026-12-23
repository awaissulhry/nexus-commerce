import type { FactoryClient } from '@nexus/factory-db'
import { FILES_MANAGE } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { isBodyData } from '@nexus/factory-domain/files/measurements'
import { anothersContent, contentWord, OWN_FILE_FOR_MS, type ContentWord, type TwinFile } from '@nexus/factory-domain/threads/chat/waiting'
import type { CommandTx } from '../../core/command'
import { contentWalledFor } from './content-wall'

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
  if (files.length === 0) return new Map()
  const twins = await client.storedFile.findMany({
    where: { sha256: { in: [...new Set(files.map((file) => file.sha256))] }, id: { notIn: files.map((file) => file.id) } },
    select: { ...OWN_FILE, id: true, sha256: true, status: true, partyId: true, visibility: true },
    orderBy: { createdAt: 'desc' },
    take: LOOKED_AT + 1,
  })
  const tooMany = twins.length > LOOKED_AT
  const ids = twins.map((twin) => twin.id)
  const creators = [...new Set(twins.flatMap((twin) => (twin.createdById ? [twin.createdById] : [])))]
  const messages = ids.length === 0 ? [] : await client.message.findMany({ where: { attachmentFileIds: { hasSome: ids } }, select: { attachmentFileIds: true, authorId: true, createdAt: true } })
  const pictures = ids.length === 0 ? [] : [...(await client.salesOrder.findMany({ where: { pictureFileId: { in: ids } }, select: { pictureFileId: true } })), ...(await client.portalOrderRequest.findMany({ where: { pictureFileId: { in: ids } }, select: { pictureFileId: true } }))]
  const office = creators.length === 0 ? [] : await client.user.findMany({ where: { id: { in: creators }, audience: 'OFFICE' }, select: { id: true } })
  // One that is shared with this customer passed the content wall when it was: only the others are asked whose they are, record by record.
  const walled = await contentWalledFor(client, to.partyId, twins.filter((twin) => twin.partyId !== to.partyId).map((twin) => twin.id))
  const facts = twins.map((twin): TwinFile & { readonly sha256: string } => {
    const on = messages.filter((message) => message.attachmentFileIds.includes(twin.id))
    return {
      ...twin,
      onAMessage: on.length > 0,
      forAMessage: on.some((message) => message.authorId === twin.createdById && message.createdAt.getTime() - twin.createdAt.getTime() <= OWN_FILE_FOR_MS),
      byOffice: office.some((user) => user.id === twin.createdById),
      ordersPicture: pictures.some((row) => row.pictureFileId === twin.id),
      measures: isBodyData(twin),
      walled: walled.has(twin.id),
      deleted: twin.status === 'DELETED',
      withThisCustomer: twin.status === 'AVAILABLE' && twin.partyId === to.partyId && twin.visibility.includes('PARTNER'),
    }
  })
  return new Map(
    files.map((file) => {
      const same = facts.filter((twin) => twin.sha256 === file.sha256)
      const atLeast = (word: ContentWord): ContentWord => (word === 'GOES' && tooMany ? 'ASK' : word)
      return [file.id, { asNew: atLeast(contentWord(same, to.writerId)), anothers: atLeast(anothersContent(same, to.writerId)) }] as const
    }),
  )
}

/** Who may share every file of this customer decides about any content themselves, said once and written down; nobody shows another customer's in silence. */
export const wordFor = (actor: Actor, at: { readonly companyId: string | null; readonly partyId: string }, word: ContentWord): ContentWord =>
  word === 'STAYS' && can(actor, FILES_MANAGE, { companyId: at.companyId, siteId: null, partyId: at.partyId }) ? 'ASK' : word
