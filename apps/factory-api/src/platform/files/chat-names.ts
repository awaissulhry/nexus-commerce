import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import type { CustomerNumberKind } from '@nexus/factory-domain/sales/customer-numbers'
import { officeFileName, SENT_FILE_KINDS, sentFileNoun, type SentFileNoun } from '@nexus/factory-domain/threads/chat/office-file-names'
import type { CommandCaller, CommandTx } from '../../core/command'
import { portalSessionOf } from '../auth/portal/authenticator'
import { plainFloorNames, type NamedFile } from './content-wall'

/**
 * The files as a CUSTOMER reads them, everywhere the portal names one (the chat, its quotes, search and media, the last line of the list, a file by id
 * with its download, the record's files, the Documents page): a floor person's under a plain name (./content-wall.ts plainFloorNames), and what the
 * OFFICE sent in the chat as "Photo 1 of your order 15.jpg" (factory-domain threads/chat/office-file-names). An uploaded name can hold another customer;
 * the check of the words of a message never read it, and the name went to the customer's own disk with the download.
 *
 * Who sent it is the first shared message that carries it: the customer's own file keeps its own name. Which number it has: the shared photos (voice
 * messages, papers) of that chat before it. `client`: the portal person's own scope or the tenant's; both count the same rows.
 */

type Reader = FactoryClient | CommandTx

export interface SentFile extends NamedFile {
  readonly kind: string
}

/** The files as a reader outside the office reads them: a portal person in their language; a one-off link (it reads no chat) the floor's plain names alone. */
export const namesOutside = <T extends SentFile>(caller: CommandCaller, files: readonly T[]): Promise<T[]> =>
  caller.withClient((client) => (caller.factoryContext?.audience === 'partner' ? namesForCustomer(client, files, localeOf(caller)) : plainFloorNames(client, files)))

/** The portal person's language (null: a caller that is no request of theirs). */
function localeOf(caller: CommandCaller): string | null {
  try {
    return portalSessionOf(caller as unknown as FastifyRequest).person.locale
  } catch {
    return null
  }
}

/** The messages of one chat that are read for it (a longer chat: the later files carry no number, never their own name). */
const CARRIERS = 2_000

export async function namesForCustomer<T extends SentFile>(client: Reader, files: readonly T[], locale: string | null): Promise<T[]> {
  const plain = await plainFloorNames(client, files)
  const asked = plain.filter((file) => SENT_FILE_KINDS.includes(file.kind))
  if (asked.length === 0) return plain
  const chats = new Map(asked.map((file) => [`${file.recordType}:${file.recordId}`, { recordType: file.recordType, recordId: file.recordId }] as const))
  const ids = asked.flatMap((file) => (file.seriesId ? [file.id, file.seriesId] : [file.id]))
  const shared = { audience: 'PARTNER' as const, thread: { is: { OR: [...chats.values()] } } }
  // Most files hang on no message: one short question first.
  if (!(await client.message.findFirst({ where: { ...shared, attachmentFileIds: { hasSome: ids } }, select: { id: true } }))) return plain
  const carriers = await client.message.findMany({
    where: { ...shared, attachmentFileIds: { isEmpty: false } },
    select: { direction: true, authorKind: true, attachmentFileIds: true, thread: { select: { recordType: true, recordId: true } } },
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
    take: CARRIERS,
  })
  // The first message that carries it says whose it is.
  const sent = new Map<string, { readonly chat: string; readonly office: boolean }>()
  for (const row of carriers) for (const id of row.attachmentFileIds) if (!sent.has(id)) sent.set(id, { chat: `${row.thread.recordType}:${row.thread.recordId}`, office: row.direction === 'OUTBOUND' && row.authorKind === 'USER' })
  const office = [...sent].filter(([, one]) => one.office).map(([id]) => id)
  if (office.length === 0) return plain
  const rows = await client.storedFile.findMany({ where: { id: { in: office }, kind: { in: ['PHOTO', 'AUDIO', 'ATTACHMENT'] }, visibility: { has: 'PARTNER' }, status: 'AVAILABLE' }, select: { id: true, contentType: true } })
  const typeOf = new Map(rows.map((row) => [row.id, row.contentType] as const))
  const nth = new Map<string, number>()
  const counted = new Map<string, number>()
  for (const id of office) {
    const type = typeOf.get(id)
    if (type === undefined) continue
    const key: `${string}|${SentFileNoun}` = `${sent.get(id)!.chat}|${sentFileNoun(type)}`
    const next = (counted.get(key) ?? 0) + 1
    counted.set(key, next)
    nth.set(id, next)
  }
  const numbers = await ownNumbersOf(client, [...chats.values()])
  return plain.map((file) => {
    if (!SENT_FILE_KINDS.includes(file.kind)) return file
    const id = sent.has(file.id) ? file.id : file.seriesId && sent.has(file.seriesId) ? file.seriesId : null
    if (id === null || !sent.get(id)!.office) return file
    return { ...file, originalName: officeFileName(file, nth.get(id) ?? 1, numbers.get(`${file.recordType}:${file.recordId}`) ?? null, locale) }
  })
}

/** The customer's own numbers of the records whose chats these are (never the office's). */
async function ownNumbersOf(client: Reader, records: readonly { readonly recordType: string; readonly recordId: string }[]): Promise<Map<string, { readonly kind: CustomerNumberKind; readonly seq: number | null }>> {
  const out = new Map<string, { readonly kind: CustomerNumberKind; readonly seq: number | null }>()
  const idsOf = (type: string) => records.filter((record) => record.recordType === type).map((record) => record.recordId)
  const put = (type: string, kind: CustomerNumberKind, rows: readonly { readonly id: string; readonly customerSeq: number | null }[]) => {
    for (const row of rows) out.set(`${type}:${row.id}`, { kind, seq: row.customerSeq })
  }
  const select = { id: true, customerSeq: true } as const
  const [orders, quotes, requests, returns, complaints] = ['SalesOrder', 'Quote', 'Inquiry', 'ReturnAuthorisation', 'Complaint'].map(idsOf) as [string[], string[], string[], string[], string[]]
  if (orders.length > 0) put('SalesOrder', 'ORDER', await client.salesOrder.findMany({ where: { id: { in: orders } }, select }))
  if (quotes.length > 0) put('Quote', 'QUOTE', await client.quote.findMany({ where: { id: { in: quotes } }, select }))
  if (requests.length > 0) put('Inquiry', 'REQUEST', await client.inquiry.findMany({ where: { id: { in: requests } }, select }))
  if (returns.length > 0) put('ReturnAuthorisation', 'RETURN', await client.returnAuthorisation.findMany({ where: { id: { in: returns } }, select }))
  if (complaints.length > 0) put('Complaint', 'COMPLAINT', await client.complaint.findMany({ where: { id: { in: complaints } }, select }))
  return out
}
