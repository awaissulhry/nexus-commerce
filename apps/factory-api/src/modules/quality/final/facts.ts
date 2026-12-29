import { withItalian } from '@nexus/factory-domain/quality/release/checks-it'
import type { GateAnswer } from '../../compliance/certificates/gate'
import { certificateOfCell, certificatesOfCells } from '../../compliance/certificates/of-cell'
import { certificateWaits, type CertificateWait } from '../../compliance/type-changes/waiting'
import { notComparedWords } from '@nexus/factory-domain/product/mtm-rules/rules'
import { ConflictError, inWords, type Issue, bothOf, said } from '@nexus/factory-domain/core/errors'
import { classificationOf, complianceChecks, documentLanguages, documentStatus, type ComplianceCheck, type DocumentKind } from '@nexus/factory-domain/product/compliance/rules'
import { inspectionLabel } from '@nexus/factory-domain/quality/final/rules'
import {
  fourEyesInForce,
  isFourEyesCondition,
  lotHolds,
  MADE_ALONE_WORDS,
  releaseChecks,
  releaseRefusalIssues,
  secondPersonReasons,
  type FourEyesInForce,
  type FourEyesRule,
  type ReleaseCheck,
  type ReleaseFacts,
  type SecondPersonReason,
} from '@nexus/factory-domain/quality/release/rules'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { readDocuments, readLabel, STYLE_SELECT, styleFactsOf } from '../../product/compliance/read'
import { labelsAfter } from '../../production/serials/label-log'
import { readCells, readSerials, readStyle, type CellRow, type LabelHeader } from '../../production/serials/store'
import type { Signer } from './access'
import { outdatedCheckOf } from './basket-check'
import { looksOfCell } from './lot-baskets'
import {
  fourEyesRows,
  labelsOfCell,
  linkedWorkers,
  lotsOfWorkOrder,
  makersOf,
  releasedFrom,
  releasedPerCell,
  readWorkOrderInspections,
  userOfWorker,
  type InspectionRow,
  type Makers,
  type Reader,
} from './store'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'
import { madeAlone, orderProtects } from './alone'
import { QUALITY_GARMENTS_RELEASE } from '@nexus/factory-domain/quality/final/permissions'

/**
 * What the release gate knows (B-W1-45), read the same way by the release command (inside its transaction, after the
 * work order's release lock) and the screens: the cell's counts, the inspection and its lot, the serials, the garment
 * labels (B-W1-44's label log), the certificate gate on the day (B-W1-12's certificateGateFor), the DoC and the leaflet
 * of the work order's frozen style revision (B-W1-20's documents, in the compliance step's words), the material lots on
 * hold (B-W1-34's lot status), who made the garments, and the four-eyes rule (QualitySettings). The rules and words are
 * factory-domain quality/release. The office reads everything with its own client; a floor device reads the documents
 * and the user-to-worker links (columns its role may not read) through the tenant's system view, before its command.
 */

/** The people a signer is: the office user and the workers linked to them, or the worker and the user it is linked to. */
export interface Identity {
  readonly userIds: ReadonlySet<string>
  readonly workerIds: ReadonlySet<string>
}

/** The signer's identity, read with an office or system reader (Worker.userId is not the floor's). */
export async function identityOf(reader: Reader, signer: Signer): Promise<Identity> {
  if (signer.userId) return { userIds: new Set([signer.userId]), workerIds: new Set(await linkedWorkers(reader, signer.userId)) }
  const userId = signer.workerId ? await userOfWorker(reader, signer.workerId) : null
  return { userIds: new Set(userId ? [userId] : []), workerIds: new Set(signer.workerId ? [signer.workerId] : []) }
}

export const inspectorSigner = (inspection: Pick<InspectionRow, 'inspectorWorkerId' | 'inspectorUserId'>): Signer => ({ workerId: inspection.inspectorWorkerId, userId: inspection.inspectorUserId })

const meets = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].some((id) => b.has(id))
export const samePerson = (a: Identity, b: Identity): boolean => meets(a.userIds, b.userIds) || meets(a.workerIds, b.workerIds)
export const madeAny = (identity: Identity, makers: Makers): boolean => meets(identity.workerIds, makers.workerIds) || meets(identity.userIds, makers.userIds)

/** The maker check in words (design dec-sod: "Made by (from scans): 9 people - you are not among them"). */
export function makerCheck(identity: Identity, makers: Makers, workOrderNumber: string, /** They are alone in the company, and the garment does not protect (./alone.ts). */ alone = false): { made: boolean; words: string } {
  const people = makers.workerIds.size + makers.userIds.size
  if (madeAny(identity, makers)) {
    if (alone) return { made: false, words: MADE_ALONE_WORDS }
    return { made: true, words: said(`You made garments of work order ${workOrderNumber} (its cut log, bundles or scans name you): another inspector, who made none of them, signs it.`, madeInItalian(workOrderNumber)) }
  }
  const station = makers.unnamed ? '; some records name the station only' : ''
  return { made: false, words: said(`Made by (from the floor's records): ${people} ${people === 1 ? 'person' : 'people'}${station}. You are not among them.`, `Fatti da (secondo le registrazioni del reparto): ${people} ${people === 1 ? 'persona' : 'persone'}${makers.unnamed ? '; a volte è segnata solo la postazione' : ''}. Tu non ci sei.`) }
}

/** The words of `made` in Italian. */
export const madeInItalian = (workOrderNumber: string): string => `Hai lavorato ai capi dell’ordine di lavoro ${workOrderNumber} (ci sono i tuoi tagli, cesti o scansioni): firma un altro ispettore, che non ne ha fatto nessuno.`

/** The work order's makers as a refusal (409 `maker`) — the inspector or releaser made garments. */
export class MakerRefusedError extends ConflictError {
  override name = 'MakerRefusedError'
  override readonly issues: readonly Issue[]
  /** `switchHelps`: they are alone in the company, and its switch would let them (./alone.ts): a screen says where it stands. */
  constructor(message: string, it: string, switchHelps = false) {
    super(message, it)
    this.issues = [{ path: 'maker', ...inWords(message, it) }, ...(switchHelps ? [{ path: 'alone', message: 'SWITCH' }] : [])]
  }
}

// ---- the documents (B-W1-20's compliance checks) ----------------------------------------------------------------------------

const DOCUMENT_CHECKS: readonly string[] = ['DECLARATION_OF_CONFORMITY', 'USER_INFORMATION']

/** A paper that is missing, as the release's facts hold it: its kind, the English sentence, the languages it is missing in. */
export const paperOf = (check: ComplianceCheck): ReleaseFacts['documents'][number] => ({ code: check.code, message: check.message, languages: check.problems.flatMap((problem) => problem.path.split('/')[2] ?? []) })

/**
 * The DoC and the leaflet that hold up the garments of the work order's frozen style revision (PPE: art. 8(7)(8)), in
 * the compliance step's words: its BLOCKED checks of those two kinds (empty: on file, or not PPE). Read as the office
 * or the tenant's system view (a floor role may not read compliance documents).
 */
export async function documentBlockers(reader: Reader, header: Pick<LabelHeader, 'styleId' | 'styleRevisionId' | 'labelTemplateId'>): Promise<ComplianceCheck[]> {
  const style = await reader.style.findUnique({ where: { id: header.styleId }, select: STYLE_SELECT })
  if (!style) return []
  const classification = classificationOf(styleFactsOf(style))
  if (!classification.documentsRequired) return []
  const revision = header.styleRevisionId ? await reader.styleRevision.findUnique({ where: { id: header.styleRevisionId }, select: { id: true, revision: true, status: true } }) : null
  const label = await readLabel(reader, header.labelTemplateId)
  const { facts } = await readDocuments(reader, header.styleId)
  const expected = label?.languages ?? []
  const statuses = (kind: DocumentKind) => documentLanguages(kind, facts, expected).map((language) => documentStatus(kind, language, revision?.revision ?? null, facts))
  const checks = complianceChecks({
    styleId: style.id,
    classification,
    revision: revision ? { id: revision.id, revision: revision.revision, status: revision.status, styleId: style.id } : null,
    released: revision ? { id: revision.id, revision: revision.revision } : null,
    label: label ? { id: label.id, code: label.code, revision: label.revision, status: label.status } : null,
    cells: [],
    documents: { DECLARATION_OF_CONFORMITY: statuses('DECLARATION_OF_CONFORMITY'), USER_INFORMATION: statuses('USER_INFORMATION') },
  })
  return checks.filter((check) => check.state === 'BLOCKED' && DOCUMENT_CHECKS.includes(check.code))
}

// ---- the certificate gate ---------------------------------------------------------------------------------------------------

export const cellText = (cell: Pick<CellRow, 'colourwayCode' | 'size'>): string => `${cell.colourwayCode} ${sizeShown(cell.size)}`

export function gateWords(answer: GateAnswer, cell: Pick<CellRow, 'colourwayCode' | 'size'>): string {
  if (answer.outcome === 'covered' && answer.certificate) {
    const c = answer.certificate
    // Made to measure: who releases it reads what the print asked about, the places on the body and never a number.
    const notCompared = notComparedWords(answer.compared)
    return said(`Covered: certificate ${c.number} (${c.standard}${c.ppeClass ? `, ${c.ppeClass}` : ''}) covers ${cellText(cell)} today; valid until ${c.validTo}.${notCompared ? ` ${notCompared}` : ''}`, `Coperto: il certificato ${c.number} (${c.standard}${c.ppeClass ? `, ${c.ppeClass}` : ''}) copre ${cellText(cell)} oggi; valido fino al ${c.validTo}.${notCompared ? ` ${bothOf(notCompared)?.it ?? notCompared}` : ''}`)
  }
  if (answer.outcome === 'not_required') return answer.message ?? said('No certificate is needed.', 'Non serve nessun certificato.')
  if (answer.reasons.length === 0) return said(`No valid certificate covers ${cellText(cell)} today.`, `Oggi nessun certificato valido copre ${cellText(cell)}.`)
  return said(answer.reasons.map((reason) => reason.message).join(' '), answer.reasons.map((reason) => reason.it ?? bothOf(reason.message)?.it ?? reason.message).join(' '))
}

/** What the work order's version changes of the certificate that covers its garment, and nobody answered yet: no label is printed before (compliance/type-changes). */
export async function waitsOf(db: Reader, header: Pick<LabelHeader, 'styleRevisionId'>, certificate: GateAnswer): Promise<(CertificateWait['said'] & { readonly refused: boolean }) | null> {
  const covering = certificate.outcome === 'covered' ? certificate.certificate : null
  const wait = covering ? (await certificateWaits(db, [header.styleRevisionId])).find((entry) => entry.certificateId === covering.id) : undefined
  return wait ? { ...wait.said, refused: wait.refused } : null
}

export async function certificateOf(db: Reader, header: Pick<LabelHeader, 'styleId'>, cell: CellRow, today: BusinessDate): Promise<GateAnswer> {
  return certificateOfCell(db, { ...cell, styleId: header.styleId }, today)
}

/** The certificates of the garments that name a record of measures: the floor reads them ahead, through the system view (null: there are none). */
export async function certificatesAhead(db: Reader, header: Pick<LabelHeader, 'id' | 'styleId'>, today: BusinessDate): Promise<ReadonlyMap<string, GateAnswer> | null> {
  const measured = (await readCells(db, header.id)).filter((cell) => cell.measurementProfileId !== null)
  return measured.length === 0 ? null : certificatesOfCells(db, new Map(measured.map((cell) => [cell.id, { ...cell, styleId: header.styleId }])), today)
}

// ---- the rule in force ----------------------------------------------------------------------------------------------------------

export async function ruleInForce(db: Reader, tenantId: string, companyId: string): Promise<FourEyesInForce> {
  const rows = await fourEyesRows(db, tenantId, companyId)
  // B-W2b-118: with the row's fourEyesConditions, so the gate says a second person only where the database asks one.
  const row = (value: typeof rows.company) => (value ? { releaseFourEyes: (value.releaseFourEyes ?? null) as FourEyesRule | null, secondPersonPartyIds: value.secondPersonPartyIds ?? [], fourEyesConditions: value.fourEyesConditions.filter(isFourEyesCondition) } : null)
  return fourEyesInForce(row(rows.company), row(rows.tenant))
}

// ---- the gate of one cell ---------------------------------------------------------------------------------------------------------

export interface GateInput {
  readonly tenantId: string
  readonly header: LabelHeader
  readonly cellId: string
  readonly inspection: InspectionRow | null
  /** Garments asked (a release); null: the gate as it stands. */
  readonly quantity: number | null
  /** The one basket whose garments are asked about before a check of it is signed (else the inspection says it). */
  readonly basketId?: string | undefined
  /** The inspection a release would name, where it is another one than the gate is read against (one that has not passed): its garments' serials are listed. */
  readonly numbersOf?: InspectionRow | null | undefined
  /** SERIAL: the serials named (a release). */
  readonly serialIds: readonly string[]
  /** The releaser (or the viewer, for a read); null: nobody yet. */
  readonly releaser: Identity | null
  /** The inspection's inspector, as people (the same-person check of four eyes). */
  readonly inspector: Identity | null
  /** Read before (the office: in the transaction; the floor: through the system view). */
  readonly documents: readonly ComplianceCheck[]
  /** Read ahead for the floor (certificatesAhead); null: read here. */
  readonly certificates: ReadonlyMap<string, GateAnswer> | null
  readonly today: BusinessDate
  /** The makers of the work order, where the caller read them already (the database asks its own at the signature and the release). */
  readonly makers?: Makers | undefined
}

export interface CellGate {
  readonly cell: CellRow
  readonly facts: ReleaseFacts
  readonly checks: ReleaseCheck[]
  readonly certificate: GateAnswer
  readonly reasons: SecondPersonReason[]
  readonly rule: FourEyesInForce
  readonly makers: Makers
  /** The releaser made garments of the order, or signed the result, and may release them all the same: they are alone (./alone.ts). */
  readonly alone: boolean
  /** SERIAL: the cell's serials ready to release (MADE, not packed, of a garment the inspection looked at), oldest first. `looked` false: nobody wrote in which basket its garment lies now. */
  readonly readySerials: { readonly id: string; readonly serial: string; readonly looked: boolean }[]
}

export async function cellGate(db: Reader, input: GateInput): Promise<CellGate> {
  const { header } = input
  const cells = await readCells(db, header.id)
  const cell = cells.find((entry) => entry.id === input.cellId)
  if (!cell) throw new ConflictError('Not a cell of this work order.', 'Questo colore e taglia non è di questo ordine di lavoro.')
  const style = await readStyle(db, header.styleId)
  const tracking = style?.tracking ?? 'BATCH'
  const counts = (await releasedPerCell(db, [cell.id])).get(cell.id) ?? { released: 0, reversed: 0 }
  const netReleased = counts.released - counts.reversed
  const inspections = await readWorkOrderInspections(db, header.id)
  const inspection = input.inspection
  const seq = inspection ? inspections.findIndex((row) => row.id === inspection.id) + 1 : 0
  const fromIt = inspection ? await releasedFrom(db, inspection.id) : 0
  const labels = await labelsOfCell(db, cell.id)
  const serials = tracking === 'SERIAL' ? (await readSerials(db, header.id)).filter((serial) => serial.workOrderSizeId === cell.id) : []
  const looks = inspection ? await looksOfCell(db, inspection, cell.id) : null
  const numbers = tracking === 'SERIAL' && input.numbersOf && input.numbersOf.id !== inspection?.id ? await looksOfCell(db, input.numbersOf, cell.id) : looks
  // A garment nobody looked at is not released, whatever its colour and size have room for: its number says in which basket it was made.
  const lookedAt = new Map(serials.map((serial) => [serial.id, numbers ? numbers.number(serial) : 'YES'] as const))
  const free = serials.filter((serial) => serial.status === 'MADE' && serial.shipmentLineId === null)
  const freeIds = new Set(free.map((serial) => serial.id))
  const ready = free.filter((serial) => !['NO', 'MENDED'].includes(lookedAt.get(serial.id)!))
  const readyIds = new Set(ready.map((serial) => serial.id))
  const serialProblems: string[] = []
  for (const id of input.serialIds) {
    const serial = serials.find((entry) => entry.id === id)
    if (!serial) serialProblems.push('A serial named is not a serial of this cell.')
    else if (!freeIds.has(id)) serialProblems.push(`Serial ${serial.serial} is ${serial.status}${serial.shipmentLineId ? ' and packed' : ''}: only MADE, unpacked serials are released.`)
    else if (!readyIds.has(id)) serialProblems.push(lookedAt.get(id) === 'MENDED' ? `${serial.serial} was not looked at since it was mended.` : `${serial.serial} was not looked at in this inspection: its garment is in another basket.`)
  }
  const certificate = input.certificates?.get(cell.id) ?? (await certificateOf(db, header, cell, input.today))
  const lots = (await lotsOfWorkOrder(db, header.id)).filter(lotHolds)
  const makers = input.makers ?? (await makersOf(db, header.id))
  const rule = await ruleInForce(db, input.tenantId, header.companyId)
  // owr-ov-d (BLOCKS D9): a release from an inspection that did not pass always needs a second person (the database: OVERRIDE).
  const reasons = secondPersonReasons({ overridden: Boolean(inspection?.overrideReason), rule: rule.rule, customerListed: cell.partyId !== null && rule.partyIds.includes(cell.partyId), conditions: rule.conditions, unpassed: inspection !== null && inspection.status !== 'PASSED' })
  const maker = input.releaser ? makerCheck(input.releaser, makers, header.number) : null
  const releaserIsInspector = input.releaser && input.inspector ? samePerson(input.releaser, input.inspector) : null
  // Their own work or their own signature stops them: not while they are alone in the company, for a garment that does not protect.
  const alone = Boolean(input.releaser && (maker?.made || (releaserIsInspector && reasons.length > 0)) && (await madeAlone(db, { identity: input.releaser, workOrderIds: [header.id], permission: QUALITY_GARMENTS_RELEASE })))
  const facts: ReleaseFacts = {
    workOrder: { number: header.number, status: header.status },
    inspection: inspection ? { label: inspectionLabel(header.number, seq, inspection.number), status: inspection.status, lotSize: inspection.lotSize, releasedFrom: fromIt, looked: looks?.looked, outdated: await outdatedCheckOf(db, inspection), unsound: unsoundSignature(inspection, input.inspector, makers, inspection.saidAlone && (await orderProtects(db, header.id))) } : null,
    cell: { label: cellText(cell), pieces: cell.quantity, netReleased, looked: looks?.once },
    quantity: input.quantity,
    tracking,
    serials: { named: input.serialIds.length, problems: serialProblems, available: ready.length },
    // What these garments lack themselves: the label another basket was released without is not theirs to wait for (production/serials/owed).
    labels: { printed: tracking === 'BATCH' ? netReleased + (input.quantity ?? 1) - (await labelsAfter(db, cell.id, { basketId: inspection?.bundleId ?? input.basketId ?? null, garments: input.quantity ?? 1 })).lacks : input.serialIds.filter((id) => labels.serialIds.has(id)).length },
    certificate: { allowed: certificate.allowed, words: gateWords(certificate, cell), waits: await waitsOf(db, header, certificate) },
    documents: input.documents.map(paperOf),
    lotsOnHold: lots.map((lot) => ({ code: lot.code, qualityStatus: lot.qualityStatus, crViStatus: lot.crViStatus })),
    maker,
    secondPerson: { reasons, releaserIsInspector },
    alone,
  }
  return { cell, facts, checks: withItalian(releaseChecks(facts), facts), certificate, reasons, rule, makers, alone, readySerials: ready.map((serial) => ({ id: serial.id, serial: serial.serial, looked: lookedAt.get(serial.id) === 'YES' })) }
}

/**
 * What the records say of the check's inspector now, as the database asks it at the release (factory_quality_release_check): said in words
 * here first. A signed check was asked the sentence at its signature, of the records as they stood, and is not asked again: another basket
 * that is mended and moved on by hand after it says nothing of the garments that were judged.
 */
export function unsoundSignature(inspection: Pick<InspectionRow, 'status' | 'notMakerStatement' | 'saidAlone'>, inspector: Identity | null, makers: Makers, /** Signed alone, and its garment protects by now. */ protects = false): 'MADE' | 'SENTENCE' | 'PROTECTS' | null {
  // Signed by a person who was alone then, which the row says. It was said to protect since, or its materials say so: then a second person checks it.
  if (inspection.saidAlone) return protects ? 'PROTECTS' : null
  if (inspector && madeAny(inspector, makers)) return 'MADE'
  return inspection.status === 'OPEN' && makers.unnamed && !inspection.notMakerStatement ? 'SENTENCE' : null
}

/** A refused release: 409 with `checks/<CODE>` and its fix, every open check at once. */
export class ReleaseRefusedError extends ConflictError {
  override name = 'ReleaseRefusedError'
  override readonly issues: readonly Issue[]
  constructor(checks: readonly ReleaseCheck[]) {
    const issues = releaseRefusalIssues(checks)
    super(issues[0]?.message ?? 'The release is refused.')
    this.issues = issues
  }
}
