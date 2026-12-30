import { createHash } from 'node:crypto' // owr-f1-wall3
import type { Prisma } from '@nexus/factory-db'
import { PRINT_DOCUMENTS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { saidInOne, asSaid, inWords, DomainError, ForbiddenError, NotFoundError, said, saidTogether } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { destinationClassOf } from '@nexus/factory-domain/shipping/customs/rules'
import { SHIPPING_PACK } from '@nexus/factory-domain/shipping/permissions'
import { packingListProblems } from '@nexus/factory-domain/shipping/packing/versions'
import {
  inPackOrder,
  mayHave,
  NOT_SHOWN_WORDS,
  PACK_KIND,
  PACK_MAX_BYTES,
  PACK_MAX_PAGES,
  TEST_PACK_WORDS,
  packFingerprint,
  packProblems,
  type PackPart,
  type PackPartFacts,
  type PartFile,
} from '@nexus/factory-domain/shipping/shipment-pack/rules'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { putGeneratedFile, recordGeneratedFile, type Callers } from '../../../platform/files/files'
import { sharedWithFloorAt } from '../../../platform/files/floor-view' // owr-f1-wall4
import type { FilesRuntime } from '../../../platform/files/service'
import { assertMay, shippingContextOf, type ShippingContext } from '../access'
import { tenantOf } from '../cells'
import { countryOf, leavingFrom, shipToPlace } from '../customs/facts'
import { forThisBorder, wayOf } from '../warehouse-leg/way'
import { partsStand } from '../warehouse-parts/store'
import { liveDdtOf, pdfFileIdOf } from '../ddt/store'
import { labelFilesOf, readLabelParcels } from '../labels/store'
import { packingList, packingListFingerprint } from '../shipments/packing-list'
// B-W2b-390: a TEST label of test mode.
import { isTestLabel } from '@nexus/factory-domain/shipping/test-mode/rules'
import { readContents, readShipment, type ShipmentHeader } from '../store'
import { mergePdfs, PdfMergeError } from './pdf-merge'

/**
 * One PDF per shipment (B-W2b-391; LOG-031; factory-domain shipping/shipment-pack/rules.ts). Office and a floor device at the
 * shipment's site (shipping.pack):
 *
 *   GET  /shipping/shipments/:shipmentId/pack       what the pack holds now, part by part (ready, missing and why, none, not
 *                                                   shown: it has prices), the newest version and whether it is current
 *   POST /shipping/shipments/:shipmentId/pack       the pack made (or the newest given back when the papers are the same):
 *                                                   the stored files read, merged page by page (pdf-merge.ts: no PDF library
 *                                                   is added), stored as a file of the shipment and kept as a version
 *                                                   (GeneratedDocument SHIPMENT_PACK) in ONE command under the shipment's
 *                                                   pack lock, event shipping.pack_made; the office's pack is also ONE print
 *                                                   job on the site's document printer (print.documents there) unless
 *                                                   `print: false`. The office makes the packing list first when none
 *                                                   matches the parcels (B-W1-46's packing list, its own version).
 *   GET  /shipping/shipments/:shipmentId/pack/pdf   the newest (or a named) version's PDF itself: the floor holds no
 *                                                   files.read, so the tablet's PdfViewer prints it from here (B-W2b-387);
 *                                                   owr-f1-wall4: the floor reads the newest of its site's floor only,
 *                                                   while it is current
 *
 * The floor neither reads nor stores files: after the checks (its own site, shipping.pack), its reads and its write run as
 * its tenant's system caller, naming the device and the worker on the shipment's audit row. A pack with a priced part (a
 * commercial invoice, a proforma) is kept for the office only; the floor's never has one.
 */

// owr-f1-wall3: + floorSiteId and priced (a part's own sharing decides whether the pack may be the floor's).
const FILE = { id: true, sha256: true, sizeBytes: true, storeAccountId: true, storageKey: true, status: true, visibility: true, floorSiteId: true, priced: true } as const satisfies Prisma.StoredFileSelect
type FileRow = Prisma.StoredFileGetPayload<{ select: typeof FILE }>

interface Part extends PackPartFacts {
  readonly rows: readonly FileRow[]
  /** B-W2b-391 + B-W2b-390: the labels hold a TEST label of test mode (never for shipping). */
  readonly test: boolean
}

async function packerShipment(caller: CommandCaller, shipmentId: string): Promise<{ context: ShippingContext; shipment: ShipmentHeader }> {
  const context = shippingContextOf(caller)
  const shipment = await caller.withClient((client) => readShipment(client, shipmentId))
  assertMay(context, SHIPPING_PACK, SHIPPING_PACK, shipment)
  return { context, shipment: shipment! }
}

/** The caller (office) or its tenant as the system (a floor device: no file grants), for the reads of files and the write. */
const storeCallerOf = (callers: Callers, context: ShippingContext): CommandCaller => (context.audience === 'office' ? callers.caller : callers.system(tenantOf(context)))

const seesPricesOf = (context: ShippingContext): boolean => context.audience === 'office' && holds(actorOf(context), 'money.price')

const ready = (kind: PackPart, rows: readonly FileRow[], number: string | null, words: string | null = null, test = false): Part => ({
  kind,
  state: 'READY',
  number,
  words,
  files: rows.map((row): PartFile => ({ fileId: row.id, sha256: row.sha256 })),
  rows,
  test,
})
const notReady = (kind: PackPart, state: 'MISSING' | 'NONE' | 'NOT_SHOWN', words: string | null = null): Part => ({ kind, state, number: null, words, files: [], rows: [], test: false })

async function availableFiles(db: CommandTx, ids: readonly string[]): Promise<Map<string, FileRow>> {
  if (ids.length === 0) return new Map()
  const rows = await db.storedFile.findMany({ where: { id: { in: [...ids] }, status: 'AVAILABLE', contentType: 'application/pdf' }, select: FILE })
  return new Map(rows.map((row) => [row.id, row]))
}

/** The newest priced paper of a kind for the border the goods cross now, with its file when available. */
async function newestOf(db: CommandTx, shipment: ShipmentHeader, kind: 'COMMERCIAL_INVOICE' | 'PROFORMA') {
  // A customs invoice of some pieces of it carries their own number.
  const row = await db.generatedDocument.findFirst({ where: { recordType: 'Shipment', recordId: shipment.id, kind, ...(kind === 'COMMERCIAL_INVOICE' ? { number: shipment.number } : {}) }, select: { createdAt: true, number: true, fileId: true }, orderBy: { version: 'desc' } })
  // One made for another border (the way to our warehouse, or the whole box once pieces left on their own) is none.
  if (!row || !(await forThisBorder(db, shipment))(row.createdAt)) return null
  const file = (await availableFiles(db, [row.fileId])).get(row.fileId) ?? null
  return { number: row.number, file }
}

/** Whether the goods cross a customs border on their way now. */
async function crossesBorder(db: CommandTx, shipment: ShipmentHeader): Promise<boolean> {
  if (await partsStand(db, shipment.id)) return false
  const way = await wayOf(db, shipment)
  return destinationClassOf(countryOf(way.shipTo), (await leavingFrom(db, way.siteId)).from, shipToPlace(way.shipTo)) === 'EXPORT'
}

/** Every part of the pack as the papers stand (read by the office caller, or the tenant's system for a floor device). */
async function readParts(db: CommandTx, shipment: ShipmentHeader, seesPrices: boolean): Promise<Part[]> {
  const parts: Part[] = []

  // The carrier labels: each labelled parcel's current label PDF.
  const parcels = await readLabelParcels(db, shipment.id)
  const extra = await db.shipment.findUnique({ where: { id: shipment.id }, select: { manualTrackingNumber: true } })
  if (shipment.transportBy !== 'CARRIER' || extra?.manualTrackingNumber) {
    parts.push(notReady('LABELS', 'NONE', shipment.transportBy !== 'CARRIER' ? said('No carrier label: our van or the customer carries the goods.', 'Nessuna etichetta del corriere: la merce va con il nostro furgone o con il cliente.') : said("No label of ours: the carrier's own label carries the typed tracking number.", 'Nessuna etichetta nostra: quella del corriere porta il numero scritto.')))
  } else {
    const labelFiles = await labelFilesOf(db, parcels)
    const pdfIds = parcels.flatMap((parcel) => labelFiles.get(parcel.id)?.filter((file) => file.format === 'PDF').map((file) => file.fileId) ?? [])
    const files = await availableFiles(db, pdfIds)
    const rows: FileRow[] = []
    const notes: string[] = []
    let test = false
    for (const parcel of parcels) {
      const pdf = labelFiles.get(parcel.id)?.find((file) => file.format === 'PDF' && files.has(file.fileId))
      if (pdf) {
        rows.push(files.get(pdf.fileId)!)
        // B-W2b-390: a TEST label of test mode (its PDF says TEST LABEL - NOT FOR SHIPPING, no barcode).
        if (isTestLabel(parcel.carrierParcelId)) test = true
      } else if (parcel.labelledAt === null) notes.push(said(`Parcel ${parcel.seq} has no carrier label yet.`, `Il collo ${parcel.seq} non ha ancora un’etichetta del corriere.`))
      else notes.push(said(`Parcel ${parcel.seq}: its label is kept as ZPL only: print it on the label printer.`, `Collo ${parcel.seq}: la sua etichetta c’è solo in ZPL: stampala sulla stampante per etichette.`))
    }
    if (test) notes.unshift(TEST_PACK_WORDS)
    parts.push(rows.length > 0 ? ready('LABELS', rows, null, notes.length > 0 ? notes.join(' ') : null, test) : notReady('LABELS', 'MISSING', parcels.length === 0 ? said('Pack the parcels and buy their carrier labels first.', 'Prima imballa i colli e compra le loro etichette.') : notes.join(' ') || 'Buy the carrier labels first.'))
  }

  // The packing list: the newest version, while it matches the parcels.
  const newestList = await db.generatedDocument.findFirst({ where: { recordType: 'Shipment', recordId: shipment.id, kind: 'PACKING_LIST' }, select: { number: true, fileId: true, fingerprint: true }, orderBy: { version: 'desc' } })
  const contents = await readContents(db, shipment.id)
  const listFile = newestList ? (await availableFiles(db, [newestList.fileId])).get(newestList.fileId) : undefined
  if (newestList && listFile && newestList.fingerprint === packingListFingerprint(contents)) parts.push(ready('PACKING_LIST', [listFile], newestList.number))
  else parts.push(notReady('PACKING_LIST', 'MISSING', newestList ? said('The packing list no longer matches the parcels: the office prints it again.', 'La packing list non corrisponde più ai colli: l’ufficio la ristampa.') : said('The office prints the packing list first.', 'Prima l’ufficio stampa la packing list.')))

  // The live DDT's stored PDF.
  if (!shipment.ddtRequired) parts.push(notReady('DDT', 'NONE', said('This shipment travels without a DDT (an immediate invoice goes with it).', 'Questa spedizione viaggia senza DDT: con lei va una fattura immediata.')))
  else {
    const live = await liveDdtOf(db, shipment.id)
    const fileId = live ? await pdfFileIdOf(db, live.id) : null
    const file = fileId ? (await availableFiles(db, [fileId])).get(fileId) : undefined
    parts.push(file ? ready('DDT', [file], live!.number) : notReady('DDT', 'MISSING', live ? said("The DDT's PDF is not stored yet: print it from the DDT in the office.", 'Il PDF del DDT non è ancora salvato: stampalo dal DDT in ufficio.') : said('The office issues the DDT first.', 'Prima l’ufficio emette il DDT.')))
  }

  // The priced papers: only for one who sees prices.
  for (const kind of ['COMMERCIAL_INVOICE', 'PROFORMA'] as const) {
    const newest = await newestOf(db, shipment, kind)
    // Over a customs border the commercial invoice is asked for, whoever makes it: a box from outside the EU has one also for Italy.
    if (!newest?.file) parts.push(kind === 'COMMERCIAL_INVOICE' && (await crossesBorder(db, shipment)) ? notReady(kind, 'MISSING', said('The goods cross a customs border: the office makes the commercial invoice first.', 'La merce passa una dogana: prima l’ufficio fa la fattura commerciale.')) : notReady(kind, 'NONE'))
    else if (!mayHave(kind, seesPrices)) parts.push(notReady(kind, 'NOT_SHOWN', NOT_SHOWN_WORDS))
    else parts.push(ready(kind, [newest.file], newest.number))
  }
  return inPackOrder(parts)
}

const partView = (part: Part) => ({ kind: part.kind, state: part.state, number: part.number, words: part.words, files: part.files.length, test: part.test })

/** B-W2b-390: the pack holds TEST labels (a ready part says so). */
const testOf = (parts: readonly Part[]): boolean => parts.some((part) => part.state === 'READY' && part.test)

async function versionsOf(db: CommandTx, shipmentId: string) {
  return db.generatedDocument.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, kind: PACK_KIND }, select: { id: true, version: true, fingerprint: true, fileId: true, createdAt: true }, orderBy: { version: 'desc' } })
}

/** The pages of a version, from its audit row (no column holds them). */
async function pagesOf(db: CommandTx, shipmentId: string, documentId: string): Promise<number | null> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, action: 'shipping.packMade' }, select: { after: true }, orderBy: { at: 'desc' }, take: 50 })
  for (const row of rows) {
    const after = row.after as { documentId?: unknown; pages?: unknown } | null
    if (after?.documentId === documentId && typeof after.pages === 'number') return after.pages
  }
  return null
}

/** The site's document printer (A4), when it has one. */
async function documentPrinterOf(db: CommandTx, siteId: string) {
  const settings = await db.shippingSettings.findUnique({ where: { id: siteId }, select: { documentPrinterId: true } })
  return settings?.documentPrinterId ? db.printer.findUnique({ where: { id: settings.documentPrinterId }, select: { id: true, companyId: true, siteId: true, code: true, name: true, kind: true, mode: true, status: true } }) : null
}

/**
 * owr-f1-wall3 (the floor file walls, row 22): what the ready parts' FILES say beside their kinds. A part file the office marked priced
 * makes the pack priced; a part file not shared with this site's floor (the office narrowed it) keeps the pack the office's — its bytes
 * never go into a floor-visible PDF (as a priced pack: the same branch). The fingerprint says both, so the same papers under another
 * sharing are another pack, never answered by a floor pack made before.
 */
function sharingOf(parts: readonly Part[], siteId: string): { readonly fingerprint: string; readonly priced: boolean; readonly floorShared: boolean } {
  const ready = parts.filter((part) => part.state === 'READY')
  const files = ready.flatMap((part) => part.rows)
  const priced = ready.some((part) => !mayHave(part.kind, false)) || files.some((row) => row.priced)
  const floorShared = files.every((row) => row.visibility.includes('FLOOR') && row.floorSiteId === siteId)
  const papers = packFingerprint(parts)
  // A SHA-256 still (the database's rule); a floor-shared, unpriced pack keeps the papers' own fingerprint.
  const sharing = `${priced ? ':priced' : ''}${floorShared ? '' : ':office'}`
  return { fingerprint: sharing === '' ? papers : createHash('sha256').update(`${papers}${sharing}`).digest('hex'), priced, floorShared }
}

/** GET /shipping/shipments/:shipmentId/pack. */
export async function packState(callers: Callers, shipmentId: string) {
  const { context, shipment } = await packerShipment(callers.caller, shipmentId)
  const reader = storeCallerOf(callers, context)
  return reader.withClient(async (db) => {
    const parts = await readParts(db, shipment, seesPricesOf(context))
    const newest = (await versionsOf(db, shipment.id))[0]
    const printer = context.audience === 'office' ? await documentPrinterOf(db, shipment.siteId) : null
    return {
      shipmentId: shipment.id,
      number: shipment.number,
      status: shipment.status,
      parts: parts.map(partView),
      test: testOf(parts),
      latest: newest ? { documentId: newest.id, version: newest.version, pages: await pagesOf(db, shipment.id, newest.id), createdAt: toUtcIso(newest.createdAt), current: newest.fingerprint === sharingOf(parts, shipment.siteId).fingerprint /* owr-f1-wall3 */ } : null,
      printer: printer ? { id: printer.id, code: printer.code, name: printer.name } : null,
    }
  })
}

const refused = (message: string, it?: string, code = 'PACK') => new DomainError('conflict', it === undefined ? message : said(message, it), [{ path: `refusal/${code}`, message }])
/** Why the papers do not go in one PDF: our words, then the file's own problem. */
const notMerged = (why: PdfMergeError) => refused(saidTogether([inWords('The papers cannot be merged:', 'Non è stato possibile unire i documenti:'), asSaid(why.message)]).message)

/**
 * owr-ov-d1 (BLOCKS D50; the Owner's "single PDF" case): the ready parts whose PDF cannot be merged on its own (unreadable,
 * encrypted …) are left out, said in words — as a file missing from the store is — so the dock still prints the rest. The
 * same array when every file merges on its own (then the pack itself cannot be merged: too many pages, and the like).
 */
function withoutUnmergeable(parts: Part[], bytesOf: ReadonlyMap<string, Uint8Array>): Part[] {
  let changed = false
  const kept = parts.map((part) => {
    if (part.state !== 'READY') return part
    for (const row of part.rows) {
      try {
        mergePdfs([bytesOf.get(row.id)!], { title: part.kind })
      } catch (error) {
        if (!(error instanceof PdfMergeError)) throw error
        changed = true
        return notReady(part.kind, 'MISSING', `Its PDF cannot be merged into the pack (${error.message.replace(/\.$/, '')}): print it on its own.`)
      }
    }
    return part
  })
  return changed ? kept : parts
}

export interface MakePackBody {
  readonly print?: boolean | undefined
  readonly printerId?: string | undefined
  readonly copies?: number | undefined
}

/** POST /shipping/shipments/:shipmentId/pack. */
export async function makePack(files: FilesRuntime, callers: Callers, shipmentId: string, body: MakePackBody, idempotencyKey?: string) {
  const { context, shipment } = await packerShipment(callers.caller, shipmentId)
  const store = storeCallerOf(callers, context)
  const seesPrices = seesPricesOf(context)
  let parts = await store.withClient((db) => readParts(db, shipment, seesPrices))
  // The office prints the packing list first when none matches the parcels (its own version, B-W1-46/B-W2a-48).
  const list = parts.find((part) => part.kind === 'PACKING_LIST')
  if (context.audience === 'office' && list?.state === 'MISSING') {
    const contents = await store.withClient((db) => readContents(db, shipment.id))
    const unpacked = contents.lines.filter((line) => line.parcelId === null).reduce((sum, line) => sum + line.quantity, 0)
    if (packingListProblems(shipment.status, contents.lines.length, unpacked).length === 0) {
      try {
        await packingList(files, callers.caller, shipment.id, {}, idempotencyKey ? `${idempotencyKey}:packing-list` : undefined)
        parts = await store.withClient((db) => readParts(db, shipment, seesPrices))
      } catch (error) {
        // The packing list cannot be printed now (the letterhead, its contents): the pack goes without it, saying why.
        if (!(error instanceof DomainError)) throw error
        parts = parts.map((part) => (part.kind === 'PACKING_LIST' ? { ...part, words: `The packing list cannot be printed: ${error.message}` } : part))
      }
    }
  }
  // Every ready part's files read from the store (OUTSIDE any transaction): a file missing there leaves its part out, said in
  // words, so the dock still prints the rest.
  const bytesOf = new Map<string, Uint8Array>()
  const readyRows = parts.filter((part) => part.state === 'READY').flatMap((part) => part.rows)
  if (readyRows.reduce((sum, row) => sum + row.sizeBytes, 0) > PACK_MAX_BYTES) throw refused('The papers are too large for one PDF: print them one by one.', 'I documenti sono troppo grandi per un solo PDF: stampali uno per uno.')
  for (const row of readyRows) {
    const bytes = await files.storage.read(store, row.storeAccountId, row.storageKey, PACK_MAX_BYTES)
    if (bytes) bytesOf.set(row.id, bytes)
  }
  parts = parts.map((part) => (part.state === 'READY' && part.rows.some((row) => !bytesOf.has(row.id)) ? notReady(part.kind, 'MISSING', said('Its file is missing from the file store: print it again in the office.', 'Il suo file manca dall’archivio: ristampalo in ufficio.')) : part))
  const problems = packProblems(shipment.status, parts)
  if (problems.length > 0) throw refused(saidInOne(problems))
  let { fingerprint, priced, floorShared } = sharingOf(parts, shipment.siteId) // owr-f1-wall3 (owr-ov-d1: again when a part is left out)
  const language = await store.withClient(async (db) => {
    const order = await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { language: true } })
    return order?.language === 'en' ? 'en' : 'it'
  })

  // The printer the office's pack goes to (checked before anything is stored).
  const wantsJob = context.audience === 'office' && body.print !== false
  let problem: { code: 'NO_PRINTER' | 'PRINTER'; message: string } | null = null
  let printer: { id: string; companyId: string; siteId: string; code: string } | null = null
  if (wantsJob) {
    const chosen = await store.withClient(async (db) =>
      body.printerId ? db.printer.findUnique({ where: { id: body.printerId }, select: { id: true, companyId: true, siteId: true, code: true, name: true, kind: true, mode: true, status: true } }) : documentPrinterOf(db, shipment.siteId),
    )
    if (!chosen) {
      if (body.printerId) throw new NotFoundError('Printer not found.')
      problem = { code: 'NO_PRINTER', ...inWords("The site has no document printer: print the PDF from the browser (or set the site's document printer).", 'Lo stabilimento non ha una stampante per documenti: stampa il PDF dal browser, oppure imposta la stampante.') }
    } else if (chosen.siteId !== shipment.siteId || chosen.kind !== 'A4_PDF') {
      throw refused("Choose a document (A4) printer of the shipment's site.", 'Scegli una stampante per documenti (A4) dello stabilimento della spedizione.', 'PRINTER')
    } else if (chosen.status !== 'ACTIVE') {
      throw refused(`The printer ${chosen.code} is ${chosen.status.toLowerCase()}; it takes no jobs now.`, `La stampante ${chosen.code} ora non prende lavori.`, 'PRINTER')
    } else if (chosen.mode === 'PDF') {
      problem = { code: 'PRINTER', ...inWords(`The printer ${chosen.code} prints from the browser: print the PDF there.`, `La stampante ${chosen.code} stampa dal browser: stampa lì il PDF.`) }
    } else {
      if (!can(actorOf(context), PRINT_DOCUMENTS, { companyId: chosen.companyId, siteId: chosen.siteId })) throw new ForbiddenError()
      printer = chosen
    }
  }

  // Merge OUTSIDE any transaction, unless the newest version holds these papers already.
  const newest = (await store.withClient((db) => versionsOf(db, shipment.id)))[0]
  let same = newest && newest.fingerprint === fingerprint ? newest : null
  let prepared: Awaited<ReturnType<typeof putGeneratedFile>> | null = null
  let pages: number | null = null
  let pagesPerPart: { kind: PackPart; number: string | null; pages: number }[] = []
  const mergeReady = () =>
    mergePdfs(
      parts.filter((part) => part.state === 'READY').flatMap((part) => part.rows.map((row) => bytesOf.get(row.id)!)),
      { title: `${shipment.number} documents${testOf(parts) ? ' - TEST labels, not for shipping' : ''}`, maxPages: PACK_MAX_PAGES },
    )
  let merged: ReturnType<typeof mergePdfs> | null = null
  if (!same) {
    try {
      merged = mergeReady()
    } catch (error) {
      if (!(error instanceof PdfMergeError)) throw error
      // owr-ov-d1 (BLOCKS D50): a part whose PDF cannot be merged is left out in words (before: the whole pack was refused).
      const kept = withoutUnmergeable(parts, bytesOf)
      if (kept === parts) throw notMerged(error)
      parts = kept
      const left = packProblems(shipment.status, parts)
      if (left.length > 0) throw refused(saidInOne(left))
      ;({ fingerprint, priced, floorShared } = sharingOf(parts, shipment.siteId))
      same = newest && newest.fingerprint === fingerprint ? newest : null
      if (!same) {
        try {
          merged = mergeReady()
        } catch (again) {
          if (again instanceof PdfMergeError) throw notMerged(again)
          throw again
        }
      }
    }
  }
  if (merged) {
    const readyParts = parts.filter((part) => part.state === 'READY')
    pages = merged.pages
    let at = 0
    const perFile = merged.pagesPerFile
    pagesPerPart = readyParts.map((part) => {
      const count = perFile.slice(at, at + part.rows.length).reduce((sum, value) => sum + value, 0)
      at += part.rows.length
      return { kind: part.kind, number: part.number, pages: count }
    })
    prepared = await putGeneratedFile(files, store, {
      companyId: shipment.companyId,
      recordType: 'Shipment',
      recordId: shipment.id,
      kind: 'DOCUMENT',
      originalName: `${shipment.number.replace(/[\\/]/g, '-')} documents.pdf`,
      contentType: 'application/pdf',
      body: merged.pdf,
      // A pack with prices stays the office's; without, the packing station's floor may print it too.
      ...(priced || !floorShared ? {} : { visibility: ['FLOOR'] as const, floorSiteId: shipment.siteId }), // owr-f1-wall3: + floorShared
      priced, // B-CP-015 (customer page lane): a pack with a priced part is born priced
    })
  }

  // The newest version holds these papers and nothing is to be printed: nothing to write.
  if (same && !printer) {
    return {
      shipmentId: shipment.id,
      number: shipment.number,
      pack: { documentId: same.id, version: same.version, pages: await store.withClient((db) => pagesOf(db, shipment.id, same.id)), made: false, createdAt: toUtcIso(same.createdAt) },
      parts: parts.map(partView),
      test: testOf(parts),
      job: null,
      problem,
    }
  }

  const { result } = await command(store, { name: 'shipping.packMade', idempotencyKey, input: { shipmentId, fingerprint, ...body } }, async (tools) => {
    const { tx, audit, emit, now } = tools
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.shipment-pack', ${tenantOf(context)}::uuid, ${shipment.id}::uuid), 0))`
    const last = (await versionsOf(tx, shipment.id))[0]
    let document: { id: string; version: number; fileId: string; createdAt: string; made: boolean }
    if (last && last.fingerprint === fingerprint) {
      // Made a moment ago by another request: with nothing to print there is nothing to write (every write is audited).
      if (!printer) throw refused('The pack was made a moment ago: look again.', 'Il fascicolo è stato fatto un momento fa: guarda di nuovo.')
      document = { id: last.id, version: last.version, fileId: last.fileId, createdAt: toUtcIso(last.createdAt), made: false }
    }
    else {
      if (!prepared) throw refused('The papers changed while the pack was being made: make it again.', 'I documenti sono cambiati mentre si faceva il fascicolo: fallo di nuovo.')
      const file = await recordGeneratedFile(tools, prepared, { details: { documentType: PACK_KIND, number: shipment.number } })
      const id = newId()
      const version = (last?.version ?? 0) + 1
      await tx.generatedDocument.create({
        data: { id, companyId: shipment.companyId, siteId: shipment.siteId, recordType: 'Shipment', recordId: shipment.id, kind: PACK_KIND, version, fingerprint, language, number: shipment.number, fileId: file.id, createdById: context.audience === 'office' ? context.actorId : null },
        select: { id: true },
      })
      audit({
        action: 'shipping.packMade',
        recordType: 'Shipment',
        recordId: shipment.id,
        companyId: shipment.companyId,
        siteId: shipment.siteId,
        after: { documentId: id, version, fileId: file.id, fingerprint, pages, parts: pagesPerPart, priced, test: testOf(parts), ...(context.audience === 'floor' ? { deviceId: context.deviceId, workerId: context.actorId } : {}) },
      })
      emit({ type: 'shipping.pack_made', subject: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, payload: { shipmentId: shipment.id, number: shipment.number, documentId: id, version, pages: pages ?? 1 } })
      document = { id, version, fileId: file.id, createdAt: toUtcIso(now), made: true }
    }
    let job: { jobId: string; printerId: string; status: 'QUEUED' } | null = null
    if (printer) {
      const current = await tx.printer.findUnique({ where: { id: printer.id }, select: { status: true } })
      if (current?.status !== 'ACTIVE') throw refused(`The printer ${printer.code} takes no jobs now.`, `La stampante ${printer.code} ora non prende lavori.`, 'PRINTER')
      const jobId = newId()
      const copies = body.copies ?? 1
      await tx.printJob.create({
        data: {
          id: jobId,
          companyId: printer.companyId,
          siteId: printer.siteId,
          printerId: printer.id,
          recordType: 'Shipment',
          recordId: shipment.id,
          payloadKind: 'PDF',
          fileId: document.fileId,
          copies,
          ...(context.audience === 'office' ? { requestedById: context.actorId, createdById: context.actorId } : {}),
          createdAt: now,
          updatedAt: now,
        },
        select: { id: true },
      })
      audit({ recordType: 'PrintJob', recordId: jobId, companyId: printer.companyId, siteId: printer.siteId, after: { printerId: printer.id, recordType: 'Shipment', recordId: shipment.id, payloadKind: 'PDF', fileId: document.fileId, copies, documentId: document.id } })
      emit({ type: 'print.job_queued', subject: jobId, companyId: printer.companyId, siteId: printer.siteId, payload: { jobId, printerId: printer.id, payloadKind: 'PDF' } })
      job = { jobId, printerId: printer.id, status: 'QUEUED' }
    }
    return { document, job }
  })
  const shownPages = result.document.made ? pages : await store.withClient((db) => pagesOf(db, shipment.id, result.document.id))
  return {
    shipmentId: shipment.id,
    number: shipment.number,
    pack: { documentId: result.document.id, version: result.document.version, pages: shownPages, made: result.document.made, createdAt: result.document.createdAt },
    parts: parts.map(partView),
    test: testOf(parts),
    job: result.job,
    problem,
  }
}

/**
 * owr-f1-wall4 (the floor file walls): the version a floor device reads — the NEWEST one shared with the floor of the shipment's site
 * (`sharedWithFloorAt`: FLOOR and `floorSiteId` the site; the office's and the priced versions are skipped, as before), and only while
 * it is current (packState's `current`: its fingerprint is the parts' as the floor reads them now, sharing included). A pack made before
 * the office narrowed or priced one of its parts is no longer current; a pack the office moved to another site's floor is not this
 * floor's. A version named is read only when it IS that version; a named version of the office's (no FLOOR) keeps its 403 (wall3). Else
 * null: the words of no pack, or of an unknown version — nothing new is told.
 */
async function floorVersion(db: CommandTx, shipment: ShipmentHeader, named: number | undefined) {
  const versions = await versionsOf(db, shipment.id)
  const shared = new Map((await db.storedFile.findMany({ where: { id: { in: versions.map((entry) => entry.fileId) }, status: 'AVAILABLE', ...sharedWithFloorAt(shipment.siteId) }, select: FILE })).map((file) => [file.id, file]))
  const newest = versions.find((entry) => shared.has(entry.fileId))
  if (named !== undefined && newest?.version !== named) {
    const asked = versions.find((entry) => entry.version === named)
    const file = asked ? await db.storedFile.findFirst({ where: { id: asked.fileId, status: 'AVAILABLE' }, select: { visibility: true } }) : null
    if (file && !file.visibility.includes('FLOOR')) throw new ForbiddenError('This pack shows prices.', 'Questo fascicolo mostra dei prezzi.')
    return null
  }
  if (!newest || newest.fingerprint !== sharingOf(await readParts(db, shipment, false), shipment.siteId).fingerprint) return null
  return { version: newest, file: shared.get(newest.fileId)! }
}

/** GET /shipping/shipments/:shipmentId/pack/pdf: the version's bytes (a priced pack only for the office that sees prices). */
export async function packPdf(files: FilesRuntime, callers: Callers, shipmentId: string, query: { version?: number | undefined }): Promise<{ pdf: Buffer; fileName: string }> {
  const { context, shipment } = await packerShipment(callers.caller, shipmentId)
  const store = storeCallerOf(callers, context)
  const seesPrices = seesPricesOf(context)
  // A pack shared with the floor has no price; one kept for the office only is read by one who sees prices. Without a version
  // named, the newest the caller may read. owr-f1-wall4: a floor device reads only the newest of its site's floor, while current.
  const found = await store.withClient(async (db) => {
    if (context.audience === 'floor') return floorVersion(db, shipment, query.version)
    const versions = (await versionsOf(db, shipment.id)).filter((entry) => query.version === undefined || entry.version === query.version)
    for (const version of versions) {
      const file = await db.storedFile.findFirst({ where: { id: version.fileId, status: 'AVAILABLE' }, select: FILE })
      if (file && (seesPrices || file.visibility.includes('FLOOR'))) return { version, file }
      if (file && query.version !== undefined) throw new ForbiddenError('This pack shows prices.', 'Questo fascicolo mostra dei prezzi.')
    }
    return null
  })
  if (!found) throw new NotFoundError(query.version === undefined ? 'The shipment has no pack yet: make it first.' : 'Pack version not found.', query.version === undefined ? 'La spedizione non ha ancora un fascicolo: fallo prima.' : 'Questa versione del fascicolo non si trova.')
  const pdf = await files.storage.read(store, found.file.storeAccountId, found.file.storageKey, PACK_MAX_BYTES * 2)
  if (!pdf) throw refused('The pack is missing from the file store: make it again.', 'Il fascicolo manca dall’archivio dei file: fallo di nuovo.')
  return { pdf, fileName: `${shipment.number.replace(/[\\/]/g, '-')} documents v${found.version.version}.pdf` }
}
