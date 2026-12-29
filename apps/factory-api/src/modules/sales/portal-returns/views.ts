import { sendToOf } from './send-facts'
import { namedFor, type ReaderLocale, linesWordedFor } from '../../../platform/portal/product-name'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { summaryOf } from '../../quality/complaints/store'
import { expectsGoods, RETURN_REASON_LIST, type ReturnGrade } from '@nexus/factory-domain/sales/returns/rules'
import type { ComplaintStatus } from '@nexus/factory-domain/quality/complaints/rules'
import type { CapaStatus, CapaType } from '@nexus/factory-domain/quality/capa/rules'
import {
  cancelHeld,
  chipOf,
  complaintNextStep,
  complaintStateOf,
  complaintTakesPhotos,
  COMPLAINT_STATE_WORDS,
  decisionWords,
  disciplinesOf,
  dispositionWordsOf,
  GRADE_WORDS,
  isOpenReturn,
  OUTCOME_WANTED_WORDS,
  returnMilestones,
  returnNextStep,
  sentBackWords,
  type SentBack,
  RETURN_STATE_WORDS,
  returnStateOf,
  returnTakesPhotos,
  stageReachedWords,
  type NextStep,
  type Words,
} from '@nexus/factory-domain/sales/portal-returns/rules'
import { reasonWords } from '../../../platform/reasons/service'
import { caseWishOf, w2aDispositionOf } from '../returns/store'
import { answerByFor } from './create'
import { hiddenLinksOf } from '../service/store' // FR-1
import { customerNumberOf, customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers' // fix-portal-numbers-1
import {
  capasOf,
  COMPLAINT_RECORD,
  creditNotesOf,
  dayOrNull,
  isoOrNull,
  LINE_RECORD,
  openTasksOn,
  readStatusOf,
  saidSentKey,
  sentBackOf,
  readComplaints,
  readLines,
  readReturns,
  repairsOfLines,
  RETURN_RECORD,
  sharedFilesOf,
  stagesReachedOf,
  type CaseComplaint,
  type CaseLine,
  type CaseRma,
  type Place,
  type Reader,
  type SharedFile,
} from './store'

/**
 * What the customer reads of its cases (B-W2b-192; design portal.customer.returns: the cases grid, the complaints list, the
 * record tabs Request and Status; links.claim's "your cases"): pure assembly over store.ts's reads, the same for a portal
 * person and a claim link. Words in Italian and English (`words`), never an internal note, a triage, a cost or a person of
 * ours.
 *
 *   options.seesPrices       the credit note's reference (a money document) only for roles with the price grain
 *   options.readsComplaints  the investigation, the answer letter and the 8D (portal.complaints.view; a claim link reads
 *                            those of the complaints it opened)
 */

export interface ViewOptions {
  readonly seesPrices: boolean
  readonly readsComplaints: boolean
  readonly now: Date
  /** The language its reader reads. */
  readonly locale: ReaderLocale
}

const iso = (value: Date): string => toUtcIso(value)

/** A file as the customer is shown it (the download goes through this module's own route). */
export function fileView(file: SharedFile, role: 'PHOTO' | 'ANSWER_LETTER' | 'EIGHT_D' | 'DOCUMENT') {
  return { id: file.id, role, name: file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes, addedAt: iso(file.createdAt) }
}

const rmaRef = (row: CaseRma) => ({ type: RETURN_RECORD, id: row.id })
const complaintRef = (row: CaseComplaint) => ({ type: COMPLAINT_RECORD, id: row.id })

/** A return in the cases list. */
function returnItem(row: CaseRma, lines: readonly CaseLine[], tasks: ReadonlySet<string>, answerBy: BusinessDate | null, sentBack: SentBack) {
  const status = readStatusOf(row, tasks)
  const next = returnNextStep({ status, goodsDueBy: dayOrNull(row.goodsDueBy), answerBy, rejectReason: status === 'REJECTED' ? row.statusReason : null, openTask: tasks.has(`${RETURN_RECORD}:${row.id}`), saidSent: tasks.has(saidSentKey(row.id)), exchangeSizes: lines.map((line) => line.exchangeSize), sentBack, dispositions: lines.flatMap((line) => (line.disposition ? [w2aDispositionOf(line.disposition)!] : [])) })
  const open = isOpenReturn(status)
  return {
    type: 'RETURN' as const,
    id: row.id,
    number: customerRefOrDash('RETURN', row.customerSeq),
    yourRef: row.customerRef,
    opened: iso(row.requestedAt),
    status,
    state: returnStateOf(status),
    words: RETURN_STATE_WORDS[returnStateOf(status)],
    next,
    open,
    items: lines.slice(0, 3).map((line) => ({ description: line.description, size: line.size, serial: line.serial, pieces: line.quantity })),
    lines: lines.length,
    pieces: lines.reduce((sum, line) => sum + line.quantity, 0),
    lastUpdate: iso(row.updatedAt),
    chips: chipOf({ open, forYou: next.forYou }),
  }
}

/** A complaint in the cases list (every role of the page sees that it exists and where it is). */
export function complaintItem(row: CaseComplaint, tasks: ReadonlySet<string>, styles: ReadonlyMap<string, { code: string; name: string }>, readsAnswer: boolean, fallbackAnswerBy: BusinessDate | null) {
  const status = row.status as ComplaintStatus
  const next = complaintNextStep({ status, answerBy: dayOrNull(row.answerDueOn) ?? fallbackAnswerBy, openTask: tasks.has(`${COMPLAINT_RECORD}:${row.id}`), readsAnswer })
  const open = status !== 'CLOSED'
  const style = row.styleId ? styles.get(row.styleId) : undefined
  return {
    type: 'COMPLAINT' as const,
    id: row.id,
    number: customerRefOrDash('COMPLAINT', row.customerSeq),
    yourRef: row.customerRef,
    opened: iso(row.receivedAt),
    status,
    state: complaintStateOf(status),
    words: COMPLAINT_STATE_WORDS[complaintStateOf(status)],
    next,
    open,
    items: [{ description: style ? `${style.code} ${style.name}` : summaryOf(row.description, 60), size: row.size, serial: row.serial, pieces: null }],
    lines: 1,
    pieces: null,
    lastUpdate: iso(row.updatedAt),
    chips: chipOf({ open, forYou: next.forYou }),
  }
}

/**
 * The styles complaints name, as `partyId` reads them. FR-1 (the brand wall): a complaint's style may have been filled in from a
 * garment's serial; another customer's own-label style is left out (the customer reads no other brand's style).
 */
export async function stylesOf(db: Reader, ids: readonly (string | null)[], partyId: string, locale: ReaderLocale): Promise<Map<string, { code: string; name: string }>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  const rows = await namedFor(db, await db.style.findMany({ where: { id: { in: wanted } }, select: { id: true, code: true, name: true, brandPartyId: true } }), locale)
  return new Map(rows.filter((row) => row.brandPartyId === null || row.brandPartyId === partyId).map((row) => [row.id, { code: row.code, name: row.name }]))
}

/** The cases of a place (RMAs and complaints), newest first: the home's counts and a claim link's own cases (`only`). */
export async function listCases(db: Reader, place: Place, options: ViewOptions, only?: ReadonlySet<string>) {
  const rmas = (await readReturns(db, place)).filter((row) => !only || only.has(`${RETURN_RECORD}:${row.id}`))
  const complaints = (await readComplaints(db, place)).filter((row) => !only || only.has(`${COMPLAINT_RECORD}:${row.id}`))
  const lines = await linesWordedFor(db, await readLines(db, rmas.map((row) => row.id)), options.locale)
  const tasks = await openTasksOn(db, place.partyId, [...rmas.map(rmaRef), ...complaints.map(complaintRef)])
  const styles = await stylesOf(db, complaints.map((row) => row.styleId), place.partyId, options.locale)
  const repairs = await repairsOfLines(db, place.partyId, lines.map((line) => line.id))
  const answerBy = rmas.some((row) => row.status === 'REQUESTED') || complaints.some((row) => row.status === 'NEW') ? await answerByFor(db, place.companyId, options.now) : null
  return [
    ...rmas.map((row) => returnItem(row, lines.filter((line) => line.returnId === row.id), tasks, row.status === 'REQUESTED' ? answerBy : null, sentBackOf(repairs, lines.filter((line) => line.returnId === row.id)))),
    ...complaints.map((row) => complaintItem(row, tasks, styles, options.readsComplaints, row.status === 'NEW' ? answerBy : null)),
  ].sort((a, b) => (a.opened < b.opened ? 1 : a.opened > b.opened ? -1 : a.id < b.id ? 1 : -1))
}

/** The complaints with their investigation (design complaints "Complaint no., subject, opened, 8D step reached, answer due"). */
export async function listComplaints(db: Reader, place: Place, only?: ReadonlySet<string>) {
  const rows = (await readComplaints(db, place)).filter((row) => !only || only.has(`${COMPLAINT_RECORD}:${row.id}`))
  const capas = await capasOf(db, rows.map((row) => row.id))
  return rows.map((row) => {
    const capa = capas.get(row.id)
    return {
      id: row.id,
      number: customerRefOrDash('COMPLAINT', row.customerSeq),
      yourRef: row.customerRef,
      subject: summaryOf(row.description),
      opened: iso(row.receivedAt),
      status: row.status as ComplaintStatus,
      words: COMPLAINT_STATE_WORDS[complaintStateOf(row.status as ComplaintStatus)],
      stepReached: capa ? stageReachedWords(capa.type, capa.status as CapaStatus) : null,
      answerDueOn: dayOrNull(row.answerDueOn),
      answeredAt: isoOrNull(row.answeredAt),
    }
  })
}

/** The reasons a return may give (the RETURN list's active codes, in both languages). */
export async function returnReasons(db: Reader) {
  const words = await reasonWords(db, RETURN_REASON_LIST)
  return [...words.values()].filter((reason) => reason.active).map((reason) => ({ code: reason.code, words: { en: reason.labelEn, it: reason.labelIt }, needsNote: reason.needsDetail }))
}

/** One return as the customer reads it: Request and Status (design rec Return). */
export async function returnRecord(db: Reader, place: Place, row: CaseRma, options: ViewOptions & { readonly mayRequest: boolean; readonly mayUpload: boolean; readonly opensRepairs?: boolean }) {
  const lines = await linesWordedFor(db, await readLines(db, [row.id]), options.locale)
  const reasons = await reasonWords(db, RETURN_REASON_LIST)
  const tasks = await openTasksOn(db, place.partyId, [rmaRef(row)])
  const status = readStatusOf(row, tasks)
  const files = await sharedFilesOf(db, place.partyId, [rmaRef(row), ...lines.map((line) => ({ type: LINE_RECORD, id: line.id }))])
  const receipts = await db.returnReceipt.findMany({ where: { returnId: row.id, back: null /* not one said by mistake */ }, select: { receivedAt: true, parcels: true, carrierName: true, trackingNumber: true }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] })
  const repairs = await repairsOfLines(db, place.partyId, lines.map((line) => line.id))
  const credits = options.seesPrices ? await creditNotesOf(db, lines.map((line) => line.id)) : []
  const replacement = row.replacementOrderId ? await db.salesOrder.findUnique({ where: { id: row.replacementOrderId }, select: { id: true, customerSeq: true, status: true } }) : null
  const [sendTo, sendToEn] = [await sendToOf(db, row.siteId, 'it'), await sendToOf(db, row.siteId, 'en')]
  const answerBy = status === 'REQUESTED' ? await answerByFor(db, place.companyId, options.now) : null
  const dispositions = lines.flatMap((line) => (line.disposition ? [w2aDispositionOf(line.disposition)!] : []))
  const next: NextStep = returnNextStep({ status, goodsDueBy: dayOrNull(row.goodsDueBy), answerBy, rejectReason: status === 'REJECTED' ? row.statusReason : null, openTask: tasks.has(`${RETURN_RECORD}:${row.id}`), saidSent: tasks.has(saidSentKey(row.id)), exchangeSizes: lines.map((line) => line.exchangeSize), sentBack: sentBackOf(repairs, lines), dispositions })
  const cancel = cancelHeld(status)
  const takesPhotos = returnTakesPhotos(status)
  const reasonOf = (code: string): Words => {
    const fact = reasons.get(code)
    return fact ? { en: fact.labelEn, it: fact.labelIt } : { en: code, it: code }
  }
  return {
    type: 'RETURN' as const,
    id: row.id,
    number: customerRefOrDash('RETURN', row.customerSeq),
    yourRef: row.customerRef,
    status,
    state: returnStateOf(status),
    words: RETURN_STATE_WORDS[returnStateOf(status)],
    next,
    version: row.version,
    request: {
      opened: iso(row.requestedAt),
      // B-W2b-F13b (wave 23): the RMA's own columns (before them, the request's audit row said these).
      via: row.channel,
      // s4 (review #22): NOTICE_ONLY is a row's wish, never the case's (caseWishOf).
      outcomeWanted: ((wish) => (wish ? { code: wish, words: OUTCOME_WANTED_WORDS[wish] } : null))(caseWishOf(row.outcomeWanted)),
      note: row.customerNote,
      photos: files.filter((file) => file.recordType === RETURN_RECORD).map((file) => fileView(file, 'PHOTO')),
      lines: lines.map((line) => ({
        id: line.id,
        seq: line.seq,
        description: line.description,
        size: line.size,
        serial: line.serial,
        pieces: line.quantity,
        reason: { code: line.reasonCode, words: reasonOf(line.reasonCode) },
        reasonNote: line.reasonNote,
        photos: files.filter((file) => file.recordType === LINE_RECORD && file.recordId === line.id).map((file) => fileView(file, 'PHOTO')),
      })),
    },
    progress: {
      milestones: returnMilestones({ status, requestedAt: iso(row.requestedAt), authorisedAt: isoOrNull(row.authorisedAt), receivedAt: isoOrNull(row.receivedAt), inspectedAt: isoOrNull(row.inspectedAt), closedAt: isoOrNull(row.closedAt) }),
      decision: decisionWords({ status, goodsDueBy: dayOrNull(row.goodsDueBy), rejectReason: status === 'REJECTED' ? row.statusReason : null, authorised: row.authorisedAt !== null }),
      goodsDueBy: dayOrNull(row.goodsDueBy),
      /** They told us that the goods left, whatever the next step is. */
      saidSent: tasks.has(saidSentKey(row.id)),
      sendTo: sendTo?.name ?? null,
      /** Its address in one line, in both languages (null: not kept, ask us), while the goods are still to be sent. */
      sendToAddress: status === 'AUTHORISED' && sendTo?.address && sendToEn?.address ? { it: sendTo.address, en: sendToEn.address } : null,
      /** The return instructions to print (once authorised, until the goods are back): GET …/instructions. s4 (review #10): only when a row expects goods back. */
      instructions: status === 'AUTHORISED' && lines.some((line) => expectsGoods(line)),
      parcels: receipts.map((receipt) => ({ receivedAt: iso(receipt.receivedAt), parcels: receipt.parcels, carrier: receipt.carrierName, trackingNumber: receipt.trackingNumber })),
      inspection: lines
        // A grade can be put right until the line is decided: the customer reads it with the decision.
        .filter((line) => line.disposition !== null)
        .map((line) => ({
          seq: line.seq,
          received: line.receivedQuantity,
          grade: line.grade ? { code: line.grade, words: GRADE_WORDS[line.grade as ReturnGrade] } : null,
          outcome: line.disposition ? { code: w2aDispositionOf(line.disposition)!, words: dispositionWordsOf(w2aDispositionOf(line.disposition)!, [line.exchangeSize]) } : null,
          // One for each garment, with the way to its own page for who signs in: a link's visitor has none.
          repairs: (repairs.get(line.id) ?? []).map((repair) => ({ id: options.opensRepairs ? repair.id : null, sentBack: repair.sentBack })),
          sentBack: sentBackWords(sentBackOf(repairs, [line])),
        })),
      creditNotes: credits,
      replacementOrder: replacement ? { id: replacement.id, number: customerRefOrDash('ORDER', replacement.customerSeq) } : null,
    },
    actions: {
      cancel: { allowed: options.mayRequest && cancel === null, held: cancel ?? (options.mayRequest ? null : { en: 'Your access does not ask for returns.', it: 'Il vostro accesso non chiede resi.' }) },
      addPhotos: { allowed: options.mayUpload && takesPhotos, held: takesPhotos ? (options.mayUpload ? null : { en: 'Your access does not send files.', it: 'Il vostro accesso non invia file.' }) : { en: 'We decided already: write to us in the messages.', it: 'Abbiamo già deciso: scriveteci nei messaggi.' } },
    },
  }
}

/** The documents of a complaint the customer may read: the letters sent (COMPLAINT_ANSWER versions) and the customer's own editions of the 8D (EIGHT_D). */
async function complaintDocuments(db: Reader, row: CaseComplaint, files: readonly SharedFile[]) {
  const documents = files.filter((file) => file.kind !== 'PHOTO')
  if (documents.length === 0) return []
  const papers = await db.generatedDocument.findMany({ where: { recordType: COMPLAINT_RECORD, recordId: row.id, kind: { in: ['COMPLAINT_ANSWER', 'EIGHT_D'] }, fileId: { in: documents.map((file) => file.id) } }, select: { kind: true, fileId: true, version: true } })
  const letters = papers.filter((paper) => paper.kind === 'COMPLAINT_ANSWER')
  const eightD = new Set(papers.filter((paper) => paper.kind === 'EIGHT_D').map((paper) => paper.fileId))
  const letterOf = new Map(letters.map((letter) => [letter.fileId, letter.version]))
  const newest = Math.max(0, ...letterOf.values())
  return documents.map((file) => {
    const role = letterOf.has(file.id) ? ('ANSWER_LETTER' as const) : eightD.has(file.id) ? ('EIGHT_D' as const) : ('DOCUMENT' as const)
    const version = letterOf.get(file.id) ?? null
    /** A letter replaced by a newer one is kept for the record but not the answer. */
    return { ...fileView(file, role), version, current: version === null || version === newest }
  })
}

/** One complaint as the customer reads it; the investigation, the letter and the 8D only with `readsComplaints`. */
export async function complaintRecord(db: Reader, place: Place, row: CaseComplaint, options: ViewOptions & { readonly mayUpload: boolean }) {
  const status = row.status as ComplaintStatus
  const tasks = await openTasksOn(db, place.partyId, [complaintRef(row)])
  const files = await sharedFilesOf(db, place.partyId, [complaintRef(row)])
  // FR-1 (the brand wall): no other customer's own-label style, and no batch of ours made for another customer (a serial's
  // facts may have been filled in by the office).
  const style = (await stylesOf(db, [row.styleId], place.partyId, options.locale)).get(row.styleId ?? '') ?? null
  const hidden = await hiddenLinksOf(db, { partyId: place.partyId }, [row])
  // fix-portal-numbers-1 (B-TH-303): the customer's own order number (customerSeq), never the office's series.
  const order = row.salesOrderId ? await db.salesOrder.findUnique({ where: { id: row.salesOrderId }, select: { id: true, customerSeq: true, customerRef: true } }) : null
  const shipment = row.shipmentId ? await db.shipment.findUnique({ where: { id: row.shipmentId }, select: { id: true } }) : null
  const fallback = status === 'NEW' ? await answerByFor(db, place.companyId, options.now) : null
  const answerBy = dayOrNull(row.answerDueOn) ?? fallback
  const next = complaintNextStep({ status, answerBy, openTask: tasks.has(`${COMPLAINT_RECORD}:${row.id}`), readsAnswer: options.readsComplaints })
  const takesPhotos = complaintTakesPhotos(status)
  let investigation = null
  if (options.readsComplaints) {
    const capa = (await capasOf(db, [row.id])).get(row.id) ?? null
    const reached = capa ? await stagesReachedOf(db, capa, place.companyId) : new Map<string, BusinessDate>()
    investigation = {
      capa: capa ? { type: capa.type, stepReached: stageReachedWords(capa.type as CapaType, capa.status as CapaStatus) } : null,
      steps: capa ? disciplinesOf(capa.type as CapaType, capa.status as CapaStatus, reached) : null,
      answeredAt: isoOrNull(row.answeredAt),
      answeredVia: row.answeredVia,
      documents: await complaintDocuments(db, row, files),
    }
  }
  return {
    type: 'COMPLAINT' as const,
    id: row.id,
    number: customerRefOrDash('COMPLAINT', row.customerSeq),
    yourRef: row.customerRef,
    status,
    state: complaintStateOf(status),
    words: COMPLAINT_STATE_WORDS[complaintStateOf(status)],
    next,
    version: row.version,
    request: {
      opened: iso(row.receivedAt),
      via: row.channel,
      description: row.description,
      item: { style: style ? { code: style.code, name: style.name } : null, size: row.size, serial: row.serial, batchNumber: row.batchNumber && hidden.batches.has(row.batchNumber) ? null : row.batchNumber },
      order: order ? { id: order.id, yourNumber: customerNumberOf('ORDER', order.customerSeq) /* fix-portal-numbers-1 */, yourRef: order.customerRef } : null,
      // owb-po2c (the brand wall, plan §0.5 "counts do not leak"): the shipment by its id only, never the office's series (SH-…).
      shipment: shipment ? { id: shipment.id } : null,
      photos: files.filter((file) => file.kind === 'PHOTO').map((file) => fileView(file, 'PHOTO')),
    },
    progress: { answerBy, answeredAt: isoOrNull(row.answeredAt) },
    investigation,
    actions: {
      addPhotos: { allowed: options.mayUpload && takesPhotos, held: takesPhotos ? (options.mayUpload ? null : { en: 'Your access does not send files.', it: 'Il vostro accesso non invia file.' }) : { en: 'We answered already: write to us in the messages.', it: 'Abbiamo già risposto: scriveteci nei messaggi.' } },
    },
  }
}
