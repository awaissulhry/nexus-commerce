import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { InvalidStateError } from '@nexus/factory-domain/core/errors'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { linkState } from '@nexus/factory-domain/links/purposes'
import { classificationOf, DOCUMENT_KINDS, type ComplianceCheck, type DocumentKind } from '@nexus/factory-domain/product/compliance/rules'
import type { ShipmentDocumentsView } from '@nexus/factory-domain/shipping/documents/contracts'
import {
  languageChain,
  linkRecipients,
  shipmentDocuments,
  type ContactFacts,
  type DocOnFile,
  type FileFacts,
  type ReplacedPaper,
  type SharedFile,
  type ShipmentDocuments,
  type ShipmentDocumentsFacts,
  type StyleOnShipment,
} from '@nexus/factory-domain/shipping/documents/documents'
import { COMMAND_SETTINGS, runCommand, type CommandCaller, type CommandSpec, type CommandTools, type CommandTx } from '../../../core/command'
import { SYSTEM_ACTOR_ID } from '../../../core/context'
import { serverClock, type Clock } from '../../../core/time'
import { companyZones } from '../../../core/zones'
import { currentDocFor, STYLE_SELECT, styleFactsOf } from '../../product/compliance/read'
import { pdfFileIdOf } from '../ddt/store'
import { readShipment, type ShipmentHeader } from '../store'
import { currentPackingListFile } from '../shipments/packing-list'

/**
 * The documents of a shipment, read side (B-W1-49; A2 SCR-067 Documents tab): the facts factory-domain
 * shipping/documents decides from, read one query after another (one connection runs one query at a time):
 *
 *   styles     the shipment's lines → their work orders → each work order's FROZEN StyleRevision (its number) and its
 *              style (PPE or not: product/compliance classificationOf); garments of one style and revision are one entry
 *   DoC/leaflet  product/compliance `currentDocFor(tx, styleId, revisionNo, kind, language)` for each language of the
 *              chain (the sales order's language, then en, then it): issued for exactly that revision, with its file
 *   DDT        the live DDT and its PDF (ddt/store pdfFileIdOf: its first stored FISCAL_ARCHIVE file)
 *   packing list  the newest packing list printed for the shipment (the shipment's only DOCUMENT shared with its floor)
 *   shared     the shipment's files shared with its party's links: the copies that travel
 *
 * `shipmentDocumentBlockers(tx, shipmentId)` is the ship step's question: what of the DoC and the leaflet blocks
 * SHIPPED, in the compliance step's shape and words (empty: nothing). It checks no permission; the ship step calls it
 * inside its command, under the shipment's lock.
 */

export type Reader = FactoryClient | CommandTx

let clock: Clock = serverClock
/** Test only: the clock of the documents' commands, links and retention (default the server clock). */
export function useShipmentDocumentsClock(next: Clock | undefined): void {
  clock = next ?? serverClock
}
export const documentsClock = (): Clock => clock

/** command() on the documents' clock. */
export function documentsCommand<Result, State extends string = string, Facts = undefined>(caller: CommandCaller, spec: CommandSpec<State, Facts>, work: (tools: CommandTools) => Promise<Result>) {
  return runCommand(caller, spec, work, { ...COMMAND_SETTINGS, clock })
}

/** One attach or send per shipment at a time (the office and the ship handler together make one set of copies). */
export async function lockShipmentDocuments(tx: CommandTx, tenantId: string, shipmentId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.ship-docs', ${tenantId}::uuid, ${shipmentId}::uuid), 0))`
}

const FILE_FACTS = { id: true, originalName: true, sha256: true, sizeBytes: true } as const satisfies Prisma.StoredFileSelect
const SHARED_SELECT = { ...FILE_FACTS, contentType: true, availableAt: true } as const satisfies Prisma.StoredFileSelect

/**
 * The shipment's files shared with its party's links (AVAILABLE), oldest first. In a link's own scope row-level
 * security adds the party's wall; the conditions say the same for every other reader.
 */
export async function sharedFilesOf(db: Reader, shipment: { readonly id: string; readonly partyId: string }): Promise<SharedFile[]> {
  const rows = await db.storedFile.findMany({
    where: { recordType: 'Shipment', recordId: shipment.id, status: 'AVAILABLE', visibility: { has: 'LINK' }, partyId: shipment.partyId },
    select: SHARED_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => ({ id: row.id, originalName: row.originalName, sha256: row.sha256, sizeBytes: row.sizeBytes, contentType: row.contentType, availableAt: toUtcIso(row.availableAt!) }))
}

const nonNull = <T>(value: T | null): value is T => value !== null

/** The styles × frozen revisions of the shipment's garments, with their DoCs and leaflets on file in the chain's languages. */
async function stylesOf(db: Reader, shipmentId: string, chain: readonly string[], only?: readonly string[]): Promise<StyleOnShipment[]> {
  const lines = await db.shipmentLine.findMany({ where: { shipmentId }, select: { workOrderId: true, quantity: true } })
  if (lines.length === 0) return []
  const workOrders = await db.workOrder.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.workOrderId))] } }, select: { id: true, styleId: true, styleRevisionId: true } })
  const revisionIds = [...new Set(workOrders.map((order) => order.styleRevisionId).filter(nonNull))]
  const revisions = revisionIds.length > 0 ? await db.styleRevision.findMany({ where: { id: { in: revisionIds } }, select: { id: true, revision: true } }) : []
  const styles = await db.style.findMany({ where: { id: { in: [...new Set(workOrders.map((order) => order.styleId))] } }, select: STYLE_SELECT })
  const orderOf = new Map(workOrders.map((order) => [order.id, order]))
  const numberOf = new Map(revisions.map((revision) => [revision.id, revision.revision]))

  const groups = new Map<string, { styleId: string; revision: number | null; garments: number }>()
  for (const line of lines) {
    const order = orderOf.get(line.workOrderId)
    if (!order) continue
    // THE rule: the revision the work order froze, never the style's newest or released one.
    const revision = order.styleRevisionId ? (numberOf.get(order.styleRevisionId) ?? null) : null
    const key = `${order.styleId}|${revision ?? 'none'}`
    const group = groups.get(key) ?? { styleId: order.styleId, revision, garments: 0 }
    group.garments += line.quantity
    groups.set(key, group)
  }

  const result: StyleOnShipment[] = []
  for (const group of groups.values()) {
    if (only && !only.includes(group.styleId)) continue
    const style = styles.find((entry) => entry.id === group.styleId)
    if (!style) continue
    const { documentsRequired } = classificationOf(styleFactsOf(style))
    const onFile: Record<DocumentKind, DocOnFile[]> = { DECLARATION_OF_CONFORMITY: [], USER_INFORMATION: [] }
    if (documentsRequired && group.revision !== null) {
      for (const kind of DOCUMENT_KINDS) {
        for (const language of chain) {
          const found = await currentDocFor(db, style.id, group.revision, kind, language)
          if (!found) continue
          onFile[kind].push({
            documentId: found.document.id,
            language: found.document.language,
            revision: found.document.revision,
            number: found.document.number,
            issuedAt: found.document.issuedAt,
            file: { id: found.file.id, originalName: found.file.originalName, sha256: found.file.sha256, sizeBytes: found.file.sizeBytes },
          })
          // The chain stops at the first language on file; the others are not needed.
          break
        }
      }
    }
    result.push({ styleId: style.id, code: style.code, name: style.name, revision: group.revision, documentsRequired, garments: group.garments, onFile })
  }
  return result
}

export interface DocumentsRead {
  readonly facts: ShipmentDocumentsFacts
  readonly documents: ShipmentDocuments
  readonly order: { readonly number: string; readonly customerRef: string | null; readonly language: string } | null
}

/** The shipment's annulled delivery notes, by their file: a copy of one stays with whoever has the link, marked. */
export async function annulledNotesOf(db: Reader, shipmentId: string): Promise<{ sha256: string; number: string; date: string }[]> {
  const notes = await db.ddt.findMany({ where: { shipmentId, cancellations: { some: {} } }, select: { id: true, number: true, documentDate: true }, orderBy: { issuedAt: 'asc' } })
  const found: { sha256: string; number: string; date: string }[] = []
  for (const note of notes) {
    const fileId = await pdfFileIdOf(db, note.id)
    const file = fileId ? await db.storedFile.findUnique({ where: { id: fileId }, select: { sha256: true } }) : null
    if (file) found.push({ sha256: file.sha256, number: note.number, date: note.documentDate.toISOString().slice(0, 10) })
  }
  return found
}

/** A file on a shipment whose content is a paper that was wrong for goods on it, and was taken back. */
export interface WrongPaper {
  readonly fileId: string
  readonly shipmentId: string
  readonly sha256: string
  readonly documentId: string
  readonly styleId: string
  readonly kind: 'DECLARATION_OF_CONFORMITY' | 'USER_INFORMATION'
  readonly language: string
  readonly revision: number
  /** The day it was taken back (YYYY-MM-DD), by the history of the paper. */
  readonly on: string
}

export interface PapersOnShipments {
  readonly wrong: readonly WrongPaper[]
  /** The papers each file is of NOW, for goods on its shipment: one filed in the wrong place first is named by where it belongs. By the file. */
  readonly standsFor: ReadonlyMap<string, readonly string[]>
}

/**
 * THE question what the papers on a shipment are (the customer's link, the pages after login, the mail): the content says it, also of a PDF somebody
 * put on by hand. It is judged by the shipment the file was given to: a paper counts for goods of its product at the very revision they were made to.
 * One that was taken back and stands for none of these goods now is a wrong one, wherever else the same PDF is right.
 */
export async function papersOnShipments(db: Reader, shipmentIds: readonly string[]): Promise<PapersOnShipments> {
  const none: PapersOnShipments = { wrong: [], standsFor: new Map() }
  const on = [...new Set(shipmentIds)]
  const files = on.length === 0 ? [] : await db.storedFile.findMany({ where: { recordType: 'Shipment', recordId: { in: on }, status: 'AVAILABLE' }, select: { id: true, recordId: true, sha256: true, companyId: true }, orderBy: { id: 'asc' } })
  const papers = files.length === 0 ? [] : await db.storedFile.findMany({ where: { recordType: 'ComplianceDocument', status: { in: ['AVAILABLE', 'REMOVED'] }, sha256: { in: [...new Set(files.map((file) => file.sha256))] } }, select: { id: true, recordId: true, sha256: true, status: true, updatedAt: true }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] })
  // Nothing was ever taken back: each is what its source says.
  if (!papers.some((paper) => paper.status === 'REMOVED')) return none
  const documents = new Map((await db.complianceDocument.findMany({ where: { id: { in: [...new Set(papers.map((paper) => paper.recordId))] } }, select: { id: true, styleId: true, kind: true, language: true, revision: true, status: true } })).map((row) => [row.id, row]))
  const papersBySha = new Map<string, (typeof papers)[number][]>()
  for (const paper of papers) papersBySha.set(paper.sha256, [...(papersBySha.get(paper.sha256) ?? []), paper])
  // A customer may have thousands of shipments: only the goods of those that carry such a paper are read, and each is looked up once.
  const carrying = files.filter((file) => papersBySha.has(file.sha256))
  const lines = await db.shipmentLine.findMany({ where: { shipmentId: { in: [...new Set(carrying.map((file) => file.recordId))] } }, select: { shipmentId: true, workOrderId: true }, distinct: ['shipmentId', 'workOrderId'] })
  const orders = new Map((await db.workOrder.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.workOrderId))] } }, select: { id: true, styleId: true, styleRevisionId: true } })).map((order) => [order.id, order]))
  const revisions = new Map((await db.styleRevision.findMany({ where: { id: { in: [...new Set([...orders.values()].flatMap((order) => (order.styleRevisionId ? [order.styleRevisionId] : [])))] } }, select: { id: true, revision: true } })).map((row) => [row.id, row.revision]))
  /** By shipment and product: the revisions its goods were made to (null: nobody said which). */
  const goods = new Map<string, Set<number | null>>()
  for (const line of lines) {
    const order = orders.get(line.workOrderId)
    if (!order) continue
    const key = `${line.shipmentId} ${order.styleId}`
    goods.set(key, (goods.get(key) ?? new Set<number | null>()).add(order.styleRevisionId ? (revisions.get(order.styleRevisionId) ?? null) : null))
  }
  const isFor = (shipmentId: string, document: { readonly styleId: string; readonly revision: number }): boolean => {
    const made = goods.get(`${shipmentId} ${document.styleId}`)
    return made !== undefined && (made.has(null) || made.has(document.revision))
  }
  // The day it was taken back is in the history of the paper: the file's own row may be written again.
  const backs = await db.auditLog.findMany({ where: { recordType: 'ComplianceDocument', recordId: { in: [...documents.keys()] }, action: 'product.compliance.takeBackDocumentFile' }, select: { at: true, after: true }, orderBy: { at: 'asc' } })
  const takenBack = new Map(backs.map((row) => [(row.after as { fileId?: string } | null)?.fileId, row.at]))
  const zoneOf = await companyZones(db)
  const wrong: WrongPaper[] = []
  const standsFor = new Map<string, readonly string[]>()
  for (const file of carrying) {
    const its = papersBySha.get(file.sha256)!.flatMap((paper) => {
      const document = documents.get(paper.recordId)
      return document && isFor(file.recordId, document) ? [{ paper, document }] : []
    })
    const stands = its.filter(({ paper, document }) => paper.status === 'AVAILABLE' && (document.status === 'ISSUED' || document.status === 'SUPERSEDED')).map(({ document }) => document.id)
    if (stands.length > 0) {
      standsFor.set(file.id, [...new Set(stands)])
      continue
    }
    const back = its.find(({ paper }) => paper.status === 'REMOVED')
    if (!back || (back.document.kind !== 'DECLARATION_OF_CONFORMITY' && back.document.kind !== 'USER_INFORMATION')) continue
    const { paper, document } = back
    wrong.push({ fileId: file.id, shipmentId: file.recordId, sha256: file.sha256, documentId: document.id, styleId: document.styleId, kind: document.kind as WrongPaper['kind'], language: document.language, revision: document.revision, on: businessDate(takenBack.get(paper.id) ?? paper.updatedAt, zoneOf(file.companyId)) })
  }
  return { wrong, standsFor }
}

/** The wrong papers of one shipment as its customer's page and mail name them. */
export async function replacedPapersOf(db: Reader, shipmentId: string): Promise<ReplacedPaper[]> {
  const { wrong } = await papersOnShipments(db, [shipmentId])
  const styles = new Map((wrong.length === 0 ? [] : await db.style.findMany({ where: { id: { in: wrong.map((paper) => paper.styleId) } }, select: STYLE_SELECT })).map((style) => [style.id, style]))
  return wrong.flatMap((paper) => {
    const style = styles.get(paper.styleId)
    return style ? [{ sha256: paper.sha256, kind: paper.kind, language: paper.language, style: { id: style.id, code: style.code, name: style.name, revision: paper.revision }, on: paper.on }] : []
  })
}

/** Every fact of the shipment's documents, and what the rules make of them; `only`: of these styles alone (some pieces leave on their own). */
export async function readDocuments(db: Reader, shipment: ShipmentHeader, only?: readonly string[]): Promise<DocumentsRead> {
  const order = await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { number: true, customerRef: true, language: true } })
  const chain = languageChain(order?.language)
  const styles = await stylesOf(db, shipment.id, chain, only)
  const live = await db.ddt.findFirst({ where: { shipmentId: shipment.id, cancellations: { none: {} } }, select: { id: true, number: true, documentDate: true }, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }] })
  const pdfId = live ? await pdfFileIdOf(db, live.id) : null
  const pdf: FileFacts | null = pdfId ? await db.storedFile.findUnique({ where: { id: pdfId }, select: FILE_FACTS }) : null
  // B-W2b-19: the current packing list is the newest version's file (GeneratedDocument rows).
  const current = await currentPackingListFile(db, shipment.id)
  const packingList = current ? await db.storedFile.findUnique({ where: { id: current.id }, select: FILE_FACTS }) : null
  const facts: ShipmentDocumentsFacts = {
    shipment: { number: shipment.number, status: shipment.status },
    wantedLanguage: order?.language ?? null,
    styles,
    ddt: { required: shipment.ddtRequired, live: live ? { id: live.id, number: live.number, documentDate: live.documentDate.toISOString().slice(0, 10), pdf } : null },
    packingList,
    shared: await sharedFilesOf(db, shipment),
  }
  return { facts, documents: shipmentDocuments(facts), order }
}

/**
 * What of the DoC and the leaflet blocks the shipment from leaving (B-W1-20's rule: PPE ships only with them, in the
 * compliance step's ComplianceCheck shape and words; empty: nothing blocks). For the ship step, inside its command.
 */
export async function shipmentDocumentBlockers(tx: Reader, shipmentId: string, only?: readonly string[]): Promise<ComplianceCheck[]> {
  const shipment = await readShipment(tx as CommandTx, shipmentId)
  if (!shipment) throw new InvalidStateError('The shipment is gone.', 'La spedizione non c’è più.')
  return [...(await readDocuments(tx, shipment, only)).documents.blockers]
}

export const CONTACT_SELECT = { id: true, name: true, email: true, roles: true, status: true } as const satisfies Prisma.PartyContactSelect

export async function contactsOf(db: Reader, partyId: string): Promise<ContactFacts[]> {
  return db.partyContact.findMany({ where: { partyId }, select: CONTACT_SELECT, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
}

const LINK_SELECT = { id: true, email: true, expiresAt: true, maxUses: true, uses: true, lastUsedAt: true, revokedAt: true, createdAt: true, createdById: true } as const satisfies Prisma.OneOffLinkSelect

const iso = (date: Date | null): string | null => (date === null ? null : toUtcIso(date))

/** A check as the page reads it: in both languages where the rule says it in both. */
const checkOf = ({ messageIt, ...check }: ComplianceCheck) => ({ ...check, blocks: [...check.blocks], problems: [...check.problems], ...(messageIt === undefined ? {} : { words: { en: check.message, it: messageIt } }) })

/** The office's view of the documents: the rules' answer, who the link goes to, and the links made (never a token). */
export async function documentsView(db: Reader, shipment: ShipmentHeader, now: Date): Promise<ShipmentDocumentsView> {
  const { documents } = await readDocuments(db, shipment)
  const recipients = linkRecipients(await contactsOf(db, shipment.partyId))
  const links = await db.oneOffLink.findMany({
    where: { recordType: 'Shipment', recordId: shipment.id, purpose: 'DOCUMENT_VIEW' },
    select: LINK_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
  })
  return {
    shipment: { id: shipment.id, number: shipment.number, status: shipment.status, partyId: shipment.partyId, shippedAt: iso(shipment.shippedAt) },
    languages: [...documents.languages],
    documents: documents.documents.map((document) => ({ ...document, style: document.style ? { ...document.style } : null, source: document.source ? { ...document.source } : null, copy: document.copy ? { ...document.copy } : null })),
    checks: documents.checks.map(checkOf),
    blockers: documents.blockers.map(checkOf),
    warnings: [...documents.warnings],
    counts: { ...documents.counts },
    recipients: recipients.map((contact) => ({ contactId: contact.id, name: contact.name, email: contact.email! })),
    links: links.map((link) => ({
      id: link.id,
      email: link.email,
      state: linkState(link, now),
      expiresAt: toUtcIso(link.expiresAt),
      maxUses: link.maxUses,
      uses: link.uses,
      lastUsedAt: iso(link.lastUsedAt),
      revokedAt: iso(link.revokedAt),
      createdAt: toUtcIso(link.createdAt),
      automatic: link.createdById === SYSTEM_ACTOR_ID,
    })),
  }
}
