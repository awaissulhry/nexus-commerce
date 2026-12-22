import { excerptOf } from '@nexus/factory-domain/threads/rules'
import { holdsAmount, withoutAmounts } from '@nexus/factory-domain/search/text'
import type { CommandTx } from '../../../core/command'
import { recordLabelOf } from '../../threads/labels'
import { PAPER_THREAD_GATES, THREAD_GATES } from '../../threads/records'
import { mayShare, throughPartiesOf, wallPartiesOf } from '../../threads/records' // B-PR-08a part 2; PR-1c
import { EVERY_PARTY_MARKER } from '../../../modules/quality/wall' // B-PR-08a part 2
import { CASCADE_MAX, defineIndexer, idWhere, type SearchDocument } from '../indexer'

/**
 * Messages of record threads (B-TH-097; threads plan TH-9, G11 "search inside messages", office only; design thread T1 "Search
 * in the thread", PROJ.thread "Search in the project"): every note, mail and portal message by its words and the names of its
 * files, so the office finds the conversation where something was said. The entry is the thread's: its company, site and party
 * (as GET /threads reads it; B-PR-08a: a work order's, hold's or NCR's customer), seen with threads.read — and ../search.ts reads each hit again against its thread (the record type's
 * gate, the thread's scope now) before showing it, with the record it opens. Never in the portal: no partner view names a
 * message (a portal or link session's search never reaches one, of its own party or another's, nor an office note).
 *
 * Left out (in the read's `where`, never after reading: the rebuild pages on what it reads): the notes about a PERSON or body data
 * (a record type with a thread gate — a colleague, a role, a device, a worker, a team, an outside account, a rider's measurements:
 * whoever reads threads must not find them) and a message without words (an erased one: the privacy erasure removes its entry
 * too). Never an amount (factory-domain withoutAmounts) and never the author's name (a floor worker's least of all: Statuto dei
 * Lavoratori art. 4).
 * Session 6 (N22): a message of a customer's paper (a quote, an invoice, a return, a complaint, a shipment) has its entry as any other:
 * ../search.ts shows it to whoever holds the view right of that record and to nobody else.
 */

const GATED = Object.keys(THREAD_GATES).filter((type) => !Object.hasOwn(PAPER_THREAD_GATES, type)) // session 6 (N22)
/** One line under the record: the message's opening words. */
const EXCERPT = 140

async function documentsOf(tx: CommandTx, rows: readonly MessageRow[]): Promise<SearchDocument[]> {
  // B-CP-023 (the money wall D6; review B1): a priced file's name is never in search (an entry is read by everyone with the view
  // permission, priced or not: the name is left out for all; file.priced_changed reads the messages again when a mark moves).
  const files = new Map(
    (await tx.storedFile.findMany({ where: { id: { in: [...new Set(rows.flatMap((row) => row.attachmentFileIds))] }, priced: false }, select: { id: true, originalName: true } })).map((file) => [file.id, file.originalName]),
  )
  const labels = new Map<string, string | null>()
  // ---- B-PR-08a part 2: a work order's, hold's or NCR's thread is party-less (never shared); its messages are found through the
  // record's customer (its wall party: one → it; several or none named → every customer only), as its thread is read.
  const walls = await wallPartiesOf(tx, rows.filter((row) => !mayShare(row.thread.recordType)).map((row) => ({ type: row.thread.recordType, id: row.thread.recordId })))
  // PR-1c: any other thread's messages are found through the customer it is read through (records.ts throughPartiesOf: a change order's
  // style's brand, a price list or a certificate no brand holds: every customer only), else through its own party, as before.
  const through = await throughPartiesOf(tx, rows.map((row) => row.thread))
  const placeOf = (thread: MessageRow['thread']): { partyId: string | null; everyParty: boolean } => {
    const wall = mayShare(thread.recordType) ? through.get(`${thread.recordType}:${thread.recordId}`) : (walls.get(`${thread.recordType}:${thread.recordId}`) ?? EVERY_PARTY_MARKER)
    if (wall === undefined) return { partyId: thread.partyId, everyParty: false }
    return wall === EVERY_PARTY_MARKER ? { partyId: null, everyParty: true } : { partyId: wall, everyParty: false }
  }
  // ---- end B-PR-08a, PR-1c
  const documents: SearchDocument[] = []
  for (const row of rows) {
    const key = `${row.thread.recordType}:${row.thread.recordId}`
    if (!labels.has(key)) labels.set(key, await recordLabelOf(tx, row.thread.recordType, row.thread.recordId))
    // One document per message read (the rebuild pages on them): a record gone names its type; a message of amounts only, no words.
    const label = labels.get(key) ?? null
    const words = withoutAmounts(row.bodyText)
    documents.push({
      recordId: row.id,
      companyId: row.thread.companyId,
      siteId: row.thread.siteId,
      ...placeOf(row.thread), // B-PR-08a part 2
      number: null,
      title: label === null || holdsAmount(label) ? row.thread.recordType : label,
      subtitle: words === '' ? null : excerptOf(words, EXCERPT),
      status: row.direction,
      words: [words, ...row.attachmentFileIds.map((id) => files.get(id)).filter((name): name is string => typeof name === 'string' && !holdsAmount(name))],
    })
  }
  return documents
}

const MESSAGE_SELECT = {
  id: true,
  direction: true,
  bodyText: true,
  attachmentFileIds: true,
  thread: { select: { recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } },
} as const
interface MessageRow {
  readonly id: string
  readonly direction: string
  readonly bodyText: string
  readonly attachmentFileIds: string[]
  readonly thread: { readonly recordType: string; readonly recordId: string; readonly companyId: string | null; readonly siteId: string | null; readonly partyId: string | null }
}

export default defineIndexer({
  recordType: 'Message',
  area: 'home',
  viewPermission: 'threads.read',
  on: {
    // A message is written once (append-only); its thread's event names it.
    'thread.message_posted': (event) => {
      const messageId = (event.payload as { messageId?: unknown } | null)?.messageId
      return typeof messageId === 'string' ? [messageId] : []
    },
    // B-CP-023: a file marked as showing prices (or the mark taken off): the messages that carry it are read again (its name out, or back).
    'file.priced_changed': async (event, tx) => {
      const ids = (event.payload as { fileIds?: unknown } | null)?.fileIds
      const fileIds = Array.isArray(ids) ? ids.filter((entry): entry is string => typeof entry === 'string') : []
      if (fileIds.length === 0) return []
      return (await tx.message.findMany({ where: { attachmentFileIds: { hasSome: fileIds } }, select: { id: true }, orderBy: { id: 'asc' }, take: CASCADE_MAX })).map((row) => row.id)
    },
  },
  async read(tx, filter, take) {
    const rows = (await tx.message.findMany({
      where: { ...idWhere(filter), bodyText: { not: '' }, thread: { recordType: { notIn: GATED } } },
      orderBy: { id: 'asc' },
      take,
      select: MESSAGE_SELECT,
    })) as MessageRow[]
    return documentsOf(tx, rows)
  },
})
