import { saidAlways, said, inWords, DomainError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, parseInstant, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { SALES_REPAIRS_MANAGE, SALES_REPAIRS_VIEW } from '@nexus/factory-domain/sales/repairs/permissions'
import {
  NO_INBOUND_DDT_WORDS,
  OPEN_REPAIR_STAGES,
  REPAIR_LIMITS,
  REPAIR_NUMBER_KIND,
  safetyRequiredFor,
  stageWords,
  UNKNOWN_STYLE_WORDS,
  type RepairKind,
  type RepairStage,
} from '@nexus/factory-domain/sales/repairs/rules'
import { canNumber } from '../../../platform/numbering/first-use'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { mayOn, officeOf } from './access'
import { reachesStyleBrands } from '../../product/styles/store' // PR-1d, FR-1 review B1
import type { CUSTOMER_TEXTS } from '../repairs-depth/own-words'
import { repairMadeAt } from '../repairs-depth/their-number'
import { garmentFor, hiddenIssue, namedStylesOf, serialLabel, type GarmentHidden, type Sight } from '../service/store' // FR-1
import { asDay, garmentOf, historyOf, readRepair, repairView, type GarmentFacts, type Reader, type RepairView } from './store'
import { companyZone } from '../../../core/zones'

/**
 * Making a repair or an alteration (B-W2a-57; SAL-383 "Repair order from a case"; design returns.newRepair "Garment serial
 * (scan) · Customer · Problem", the RMA's "Make repair order" and the service case's). ONE command:
 *
 *   from an RMA line   the line decided Repair (its garment never entered stock, B-W2a-43), received: the RMA's company,
 *                      site and customer, the line's garment (its order line's style and colourway, its size and
 *                      serial), the customer's DDT of the receipt that brought it; RECEIVED at once. One repair per
 *                      garment that came back on the line (the line's row locked first).
 *   from a complaint   a complaint (a service case) of the company and customer, not closed: its garment and words;
 *                      AWAITING_GOODS until the garment arrives (or RECEIVED when it came with the customer).
 *   by hand            the company and customer named; the serial read from the label finds our garment (style,
 *                      colourway, size, made on), else the style, colourway and size typed.
 * The repairing site: named, else the RMA's, else the company's only active plant. A protective garment (its style is
 * PPE; an unknown style counts as one) goes back only after its safety check. One open repair per serial (an advisory
 * lock on the serial, so two taps or two desks make one). The number from the company's REPAIR series; the repair's first
 * stage event (from nothing) in the same command; repair.created.
 */

export interface CreateBody {
  readonly returnLineId?: string | undefined
  readonly complaintId?: string | undefined
  readonly companyId?: string | undefined
  readonly partyId?: string | undefined
  readonly siteId?: string | undefined
  readonly kind?: RepairKind | undefined
  readonly serial?: string | null | undefined
  readonly styleId?: string | null | undefined
  readonly colourwayId?: string | null | undefined
  readonly size?: string | null | undefined
  readonly problem?: string | undefined
  readonly ownerId?: string | null | undefined
  readonly internalNote?: string | null | undefined
  /** B-W2b-342 (SAL-384): the work the customer asks for. */
  readonly workWanted?: string | null | undefined
  readonly received?: { readonly at?: string | undefined; readonly inboundDdtNumber?: string | null | undefined; readonly inboundDdtDate?: BusinessDate | null | undefined } | null | undefined
  /** Which of these texts were written for the customer to read; the others are the office's. */
  readonly customerReads?: readonly (typeof CUSTOMER_TEXTS)[number][] | undefined
}

export const blank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
const tooLong = (value: string | null | undefined, max: number): boolean => (value ?? '').trim().length > max

/** `it`: absent where the sentence is known in Italian already (`saidAlways`, `said`). */
export function refuse(problems: readonly Issue[], words: string, it?: string): never {
  throw new ValidationError(problems.length === 1 ? problems[0]!.message : words, problems, problems.length === 1 ? undefined : it)
}

const conflict = (words: readonly string[]): DomainError => new DomainError('conflict', words.join(' '))

/** A few minutes for the clocks of the screen and the server. */
const GRACE_MS = 5 * 60_000

export interface RepairPlan {
  readonly companyId: string
  readonly siteId: string
  readonly siteCode: string
  readonly partyId: string
  readonly kind: RepairKind
  readonly stage: RepairStage
  readonly serial: string | null
  readonly styleId: string | null
  readonly colourwayId: string | null
  readonly size: string | null
  readonly problem: string
  readonly safetyCheckRequired: boolean
  readonly receivedAt: Date | null
  readonly inboundDdtNumber: string | null
  readonly inboundDdtDate: BusinessDate | null
  readonly returnLineId: string | null
  readonly returnLabel: string | null
  readonly complaintId: string | null
  readonly complaintNumber: string | null
  readonly ownerId: string
  readonly internalNote: string | null
  readonly garment: GarmentFacts | null
  /** FR-1: why our garment with this serial shows nothing to the person (its words name nobody). */
  readonly garmentHidden: GarmentHidden | null
  readonly warnings: Issue[]
}

const sameOrMissing = (asked: string | undefined, known: string): boolean => asked === undefined || asked === known

/** Checks the garment fields (style, colourway, size, serial) against each other and our serials; problems at body/<field>. */
export async function planGarment(
  db: Reader,
  asked: { readonly serial: string | null; readonly styleId: string | null; readonly colourwayId: string | null; readonly size: string | null },
  partyId: string,
  problems: Issue[],
  warnings: Issue[],
  sight: Sight,
  changed: { readonly serial: boolean; readonly styleId: boolean } = { serial: true, styleId: true },
): Promise<{ serial: string | null; styleId: string | null; colourwayId: string | null; size: string | null; safetyCheckRequired: boolean; garment: GarmentFacts | null; hidden: GarmentHidden | null; namedStyleIds: readonly string[] }> {
  if (tooLong(asked.serial, REPAIR_LIMITS.serial)) problems.push({ path: 'body/serial', ...inWords(`At most ${REPAIR_LIMITS.serial} characters.`, `Al massimo ${REPAIR_LIMITS.serial} caratteri.`) })
  if (tooLong(asked.size, REPAIR_LIMITS.size)) problems.push({ path: 'body/size', ...inWords(`At most ${REPAIR_LIMITS.size} characters.`, `Al massimo ${REPAIR_LIMITS.size} caratteri.`) })
  // FR-1: our garment fills and links only what the person reaches (../service/store.ts garmentFor); else it is as typed.
  const found = await garmentOf(db, asked.serial)
  const seen = garmentFor(sight, found)
  const garment = seen.garment
  if (asked.serial && !found) warnings.push({ path: 'body/serial', ...inWords(`No garment of ours carries serial ${asked.serial}: the style, colour and size are as typed.`, `Nessun capo nostro ha il numero di serie ${asked.serial}: prodotto, colore e taglia restano come scritti.`) })
  if (found && seen.hidden) warnings.push(hiddenIssue('body/serial', seen.hidden, serialLabel(found.serial)))
  if (garment && garment.partyId !== null && garment.partyId !== partyId) warnings.push({ path: 'body/serial', ...inWords(`Serial ${garment.serial} was made for another customer's order: check the label.`, `Il capo ${garment.serial} è stato fatto per l’ordine di un altro cliente: controlla l’etichetta.`) })
  // FR-1e (review R1): only when the serial or the style is new (a portal request keeps the item's style and the serial as read,
  // which may not agree: a size alone must not be stopped by them).
  if ((changed.serial || changed.styleId) && garment && asked.styleId && asked.styleId !== garment.styleId) problems.push({ path: 'body/styleId', ...inWords(`Serial ${garment.serial} is a garment of another style: leave the style out, or check the serial.`, `Il capo ${garment.serial} è di un altro prodotto: togli il prodotto, o controlla il numero di serie.`) })
  const styleId = asked.styleId ?? garment?.styleId ?? null
  const colourwayId = asked.colourwayId ?? (garment && (!asked.styleId || asked.styleId === garment.styleId) ? garment.colourwayId : null)
  const size = asked.size ?? garment?.size ?? null
  const style = styleId && isUuid(styleId) ? await db.style.findUnique({ where: { id: styleId }, select: { id: true, ppeCategory: true, protectionSaid: true } }) : null
  if (styleId && !style) problems.push({ path: 'body/styleId', ...inWords('Not a style of the tenant.', 'Prodotto non trovato.') })
  if (colourwayId) {
    if (!styleId) problems.push({ path: 'body/colourwayId', ...inWords('A colourway is named with its style.', 'Un colore si indica con il suo prodotto.') })
    else {
      const colourway = isUuid(colourwayId) ? await db.colourway.findUnique({ where: { id: colourwayId }, select: { styleId: true } }) : null
      if (!colourway || colourway.styleId !== styleId) problems.push({ path: 'body/colourwayId', ...inWords('A colourway of the style.', 'Un colore di questo prodotto.') })
    }
  }
  if (!style) warnings.push({ path: 'body/styleId', message: UNKNOWN_STYLE_WORDS })
  return { serial: asked.serial, styleId: style ? styleId : null, colourwayId: style ? colourwayId : null, size, safetyCheckRequired: safetyRequiredFor(style), garment, hidden: seen.hidden, namedStyleIds: namedStylesOf(asked.styleId, found?.styleId) }
}

/**
 * FR-1: the one-repair-per-garment stop, in words for the person: the open repair's number only when they may see it (its own
 * company, site and customer, and its style's brand); else no number (it is another customer's).
 */
export async function openRepairWords(db: Reader, actor: Actor, serial: string, exceptId: string | null): Promise<string | null> {
  const open = await db.repairOrder.findFirst({
    where: { serial, stage: { in: [...OPEN_REPAIR_STAGES] }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { number: true, stage: true, companyId: true, siteId: true, partyId: true, style: { select: { brandPartyId: true } } },
  })
  if (!open) return null
  const seen = can(actor, SALES_REPAIRS_VIEW, { companyId: open.companyId, siteId: open.siteId, partyId: open.partyId }) && (!open.style?.brandPartyId || can(actor, SALES_REPAIRS_VIEW, { partyId: open.style.brandPartyId }))
  return seen ? said(`Repair ${open.number} is open for serial ${serial} (${stageWords(open.stage as RepairStage)}): one repair at a time per garment.`, `La riparazione ${open.number} è aperta per il capo ${serial}: una riparazione alla volta per capo.`) : OPEN_ELSEWHERE_WORDS
}

/** FR-1: the stop's words when the open repair is another customer's (as the portal's repairs-depth/request.ts says it). */
export const OPEN_ELSEWHERE_WORDS = saidAlways('This garment is with us for a repair already.', 'Questo capo è già da noi per una riparazione.')

/** The inbound DDT and arrival time as typed: problems at body/<at>/…. */
function arrivalProblems(at: Date | null, number: string | null, date: BusinessDate | null, now: Date, path: string, problems: Issue[], /** The clock of the repair's company. */ zone: string): void {
  if (at && at.getTime() > now.getTime() + GRACE_MS) problems.push({ path: `${path}/at`, ...inWords('The garment arrived now or earlier.', 'Il capo è arrivato adesso o prima.') })
  if (tooLong(number, REPAIR_LIMITS.ddtNumber)) problems.push({ path: `${path}/inboundDdtNumber`, ...inWords(`At most ${REPAIR_LIMITS.ddtNumber} characters.`, `Al massimo ${REPAIR_LIMITS.ddtNumber} caratteri.`) })
  if (date && !number) problems.push({ path: `${path}/inboundDdtNumber`, ...inWords("The customer's DDT number, with its date.", 'Il numero del DDT del cliente, con la sua data.') })
  if (date && at && date > businessDate(at, zone)) problems.push({ path: `${path}/inboundDdtDate`, ...inWords("The customer's DDT is dated on or before the day the garment arrived.", 'Il DDT del cliente ha la data del giorno dell’arrivo o di prima.') })
}

/** PR-1d: a person limited to other customers names a garment of a customer's private-label style (./access.ts officeRepair walls it). */
export const WALLED_STYLE_WORDS = saidAlways("This garment is of a customer's own label you do not work for: a colleague who works for that customer opens its repair.", 'Questo capo è del marchio di un cliente che non segui: la riparazione la apre un collega che lo segue.')

async function planRepair(db: Reader, context: OfficeContext, body: CreateBody, now: Date): Promise<{ plan: RepairPlan | null; problems: Issue[]; conflicts: string[] }> {
  const problems: Issue[] = []
  const warnings: Issue[] = []
  const conflicts: string[] = []
  let companyId = body.companyId ?? null
  let partyId = body.partyId ?? null
  let siteId: string | null = null

  // From an RMA line decided Repair: the garment is here.
  const line = body.returnLineId
    ? await db.returnLine.findUnique({
        where: { id: body.returnLineId },
        select: {
          id: true,
          seq: true,
          size: true,
          serial: true,
          description: true,
          reasonNote: true,
          conditionNote: true,
          receivedQuantity: true,
          receivedAt: true,
          disposition: true,
          goodsOutcome: true,
          rma: { select: { id: true, number: true, companyId: true, siteId: true, partyId: true, receivedAt: true } },
          receipt: { select: { customerDdtNumber: true, customerDdtDate: true } },
          salesOrderLine: { select: { styleId: true, colourwayId: true } },
          invoiceLine: { select: { salesOrderLine: { select: { styleId: true, colourwayId: true } } } },
        },
      })
    : null
  if (body.returnLineId && (!line || !mayOn(context, SALES_REPAIRS_MANAGE, line.rma))) throw new NotFoundError('Return line not found.')
  const lineLabel = line ? `line ${line.seq} of ${line.rma.number}` : null
  if (line) {
    if (!sameOrMissing(body.companyId, line.rma.companyId)) problems.push({ path: 'body/companyId', ...inWords(`${lineLabel} is of another company.`, `${lineLabel} è di un’altra azienda.`) })
    if (!sameOrMissing(body.partyId, line.rma.partyId)) problems.push({ path: 'body/partyId', ...inWords(`${lineLabel} is of another customer.`, `${lineLabel} è di un altro cliente.`) })
    companyId = line.rma.companyId
    partyId = line.rma.partyId
    siteId = line.rma.siteId
    if (line.disposition === null) problems.push({ path: 'body/returnLineId', ...inWords(`Decide ${lineLabel} first: a repair order is made for a line decided Repair.`, `Prima decidi ${lineLabel}: una riparazione si fa per una riga decisa come Riparare.`) })
    else if (line.disposition !== 'REPAIR' || line.goodsOutcome !== 'REPAIR') problems.push({ path: 'body/returnLineId', ...inWords(`${lineLabel} is decided ${line.disposition.toLowerCase().replace('_', ' ')}: a repair order is made for a line decided Repair.`, `${lineLabel} è decisa in un altro modo: una riparazione si fa per una riga decisa come Riparare.`) })
    if (line.receivedQuantity < 1) problems.push({ path: 'body/returnLineId', ...inWords(`Nothing of ${lineLabel} arrived yet.`, `Di ${lineLabel} non è ancora arrivato niente.`) })
    else {
      const live = await db.repairOrder.findMany({ where: { returnLineId: line.id, stage: { not: 'CANCELLED' } }, select: { number: true }, orderBy: { number: 'asc' } })
      if (live.length >= line.receivedQuantity) {
        conflicts.push(said(`${lineLabel} brought back ${line.receivedQuantity} garment${line.receivedQuantity === 1 ? '' : 's'}: ${live.map((row) => row.number).join(', ')} ${live.length === 1 ? 'is' : 'are'} made for ${line.receivedQuantity === 1 ? 'it' : 'them'} already.`, `${lineLabel} ha riportato ${line.receivedQuantity} ${line.receivedQuantity === 1 ? 'capo' : 'capi'}: ${live.map((row) => row.number).join(', ')} ${live.length === 1 ? 'c’è già' : 'ci sono già'}.`))
      }
    }
  }

  // From a complaint (a service case) of the same company and customer.
  const complaint = body.complaintId
    ? await db.complaint.findUnique({ where: { id: body.complaintId }, select: { id: true, number: true, companyId: true, partyId: true, status: true, description: true, styleId: true, size: true, serial: true } })
    : null
  if (body.complaintId && (!complaint || !mayOn(context, SALES_REPAIRS_MANAGE, complaint))) throw new NotFoundError('Complaint not found.')
  if (complaint) {
    if ((companyId && complaint.companyId !== companyId) || (partyId && complaint.partyId !== partyId)) problems.push({ path: 'body/complaintId', ...inWords(`Complaint ${complaint.number} is of another ${companyId && complaint.companyId !== companyId ? 'company' : 'customer'}.`, `Il reclamo ${complaint.number} è di ${companyId && complaint.companyId !== companyId ? 'un’altra azienda' : 'un altro cliente'}.`) })
    if (complaint.status === 'CLOSED') problems.push({ path: 'body/complaintId', ...inWords(`Complaint ${complaint.number} is closed.`, `Il reclamo ${complaint.number} è chiuso.`) })
    companyId = companyId ?? complaint.companyId
    partyId = partyId ?? complaint.partyId
  }

  if (!companyId) problems.push({ path: 'body/companyId', ...inWords('Name the company the garment is repaired for (or make it from a return line or a complaint).', 'Indica per quale azienda si ripara il capo (o fallo da una riga di un reso o da un reclamo).') })
  if (!partyId) problems.push({ path: 'body/partyId', ...inWords('Name the customer whose garment it is.', 'Indica di quale cliente è il capo.') })
  if (!companyId || !partyId) return { plan: null, problems, conflicts }
  const company = isUuid(companyId) ? await db.company.findUnique({ where: { id: companyId }, select: { id: true } }) : null
  if (!company) throw new NotFoundError('Company not found.')
  const party = isUuid(partyId) ? await db.party.findUnique({ where: { id: partyId }, select: { id: true, companyId: true, roles: true, status: true, legalName: true } }) : null
  if (!party || (party.companyId !== null && party.companyId !== companyId)) throw new NotFoundError('Customer not found.')
  if (!line && !party.roles.includes('CUSTOMER') && !party.roles.includes('BRAND')) problems.push({ path: 'body/partyId', ...inWords('Not a customer: a repair is made for a customer’s garment.', 'Non è un cliente: si ripara il capo di un cliente.') })
  if (!line && party.status === 'ARCHIVED') problems.push({ path: 'body/partyId', ...inWords(`${party.legalName} is archived.`, `${party.legalName} è archiviato.`) })

  // The repairing site: named, else the RMA's, else the company's only active plant.
  let siteCode = ''
  if (body.siteId) {
    const site = isUuid(body.siteId) ? await db.site.findUnique({ where: { id: body.siteId }, select: { id: true, code: true, companyId: true, status: true } }) : null
    if (!site || site.companyId !== companyId || site.status !== 'ACTIVE') problems.push({ path: 'body/siteId', ...inWords('An active site of the company.', 'Uno stabilimento attivo dell’azienda.') })
    else if (line && site.id !== line.rma.siteId) problems.push({ path: 'body/siteId', ...inWords(`The garment of ${lineLabel} came back to another site: the repair is made there.`, `Il capo di ${lineLabel} è tornato in un altro stabilimento: si ripara lì.`) })
    else {
      siteId = site.id
      siteCode = site.code
    }
  } else if (siteId) {
    siteCode = (await db.site.findUniqueOrThrow({ where: { id: siteId }, select: { code: true } })).code
  } else {
    const plants = await db.site.findMany({ where: { companyId, status: 'ACTIVE', kind: 'PLANT' }, select: { id: true, code: true } })
    if (plants.length === 1) {
      siteId = plants[0]!.id
      siteCode = plants[0]!.code
    } else problems.push({ path: 'body/siteId', ...inWords('Name the site that repairs it.', 'Indica lo stabilimento che lo ripara.') })
  }
  if (siteId && !mayOn(context, SALES_REPAIRS_MANAGE, { companyId, siteId, partyId })) problems.push({ path: 'body/siteId', ...inWords('Your role does not reach this site.', 'Il tuo ruolo non arriva a questo stabilimento.') })

  // The garment: what the body names, else the line's or the complaint's, checked against our serials.
  const lineStyle = line?.salesOrderLine ?? line?.invoiceLine?.salesOrderLine ?? null
  const actor = actorOf(context)
  const garment = await planGarment(
    db,
    {
      serial: blank(body.serial) ?? blank(line?.serial) ?? blank(complaint?.serial),
      styleId: body.styleId ?? lineStyle?.styleId ?? complaint?.styleId ?? null,
      colourwayId: body.colourwayId ?? lineStyle?.colourwayId ?? null,
      size: blank(body.size) ?? blank(line?.size) ?? blank(complaint?.size),
    },
    partyId,
    problems,
    warnings,
    { actor, permission: SALES_REPAIRS_VIEW },
  )
  // PR-1d (the brand wall, a hard stop): a garment of another customer's private-label style is repaired for a person who works for
  // that customer (./access.ts officeRepair walls the record); the preview then shows no garment, its draft or its history.
  // FR-1 (review B1): every style named — the body's, the line's or the complaint's, and the one the serial really is, also when
  // garmentFor hid its facts (own collection: a warning, and on). A typed own style does not get a private-label serial past it.
  const walled = !(await reachesStyleBrands(db, actor, SALES_REPAIRS_VIEW, garment.namedStyleIds))
  if (walled) problems.push({ path: 'body/styleId', message: WALLED_STYLE_WORDS })
  if (garment.serial && !walled) {
    const words = await openRepairWords(db, actor, garment.serial, null)
    if (words) conflicts.push(words)
  }

  // What is wrong is said in the customer's words (their page and link show them: ../repairs-depth/own-words.ts). What our own people found when the
  // goods came back is for the office alone: it goes into the internal note.
  const problem = blank(body.problem) ?? blank(line?.reasonNote) ?? blank(complaint?.description) ?? null
  const found = blank(line?.conditionNote)
  const typed = blank(body.internalNote)
  const both = [typed, found ? `Found when it came back: ${found}` : null].filter((part) => part !== null).join('\n')
  if (!problem) problems.push({ path: 'body/problem', ...inWords("Say what is wrong, in the customer's words.", 'Scrivi che cosa non va, con le parole del cliente.') })
  else if (problem.length > REPAIR_LIMITS.problem) problems.push({ path: 'body/problem', ...inWords(`At most ${REPAIR_LIMITS.problem} characters.`, `Al massimo ${REPAIR_LIMITS.problem} caratteri.`) })
  if (tooLong(body.internalNote, REPAIR_LIMITS.internalNote)) problems.push({ path: 'body/internalNote', ...inWords(`At most ${REPAIR_LIMITS.internalNote} characters.`, `Al massimo ${REPAIR_LIMITS.internalNote} caratteri.`) })
  if (tooLong(body.workWanted, REPAIR_LIMITS.problem)) problems.push({ path: 'body/workWanted', ...inWords(`At most ${REPAIR_LIMITS.problem} characters.`, `Al massimo ${REPAIR_LIMITS.problem} caratteri.`) })
  const ownerId = body.ownerId ?? context.actorId
  if (body.ownerId) {
    const owner = isUuid(body.ownerId) ? await db.user.findUnique({ where: { id: body.ownerId }, select: { status: true } }) : null
    if (!owner || owner.status !== 'ACTIVE') problems.push({ path: 'body/ownerId', ...inWords('An active person of the office.', 'Una persona attiva dell’ufficio.') })
  }

  // The arrival: the RMA line's (its receipt's DDT), or with the customer now, or later (AWAITING_GOODS).
  let stage: RepairStage = 'AWAITING_GOODS'
  let receivedAt: Date | null = null
  let inboundDdtNumber: string | null = null
  let inboundDdtDate: BusinessDate | null = null
  if (line) {
    stage = 'RECEIVED'
    receivedAt = line.receivedAt ?? line.rma.receivedAt ?? now
    inboundDdtNumber = blank(body.received?.inboundDdtNumber) ?? line.receipt?.customerDdtNumber ?? null
    inboundDdtDate = body.received?.inboundDdtDate ?? (line.receipt?.customerDdtDate ? line.receipt.customerDdtDate.toISOString().slice(0, 10) : null)
  } else if (body.received) {
    stage = 'RECEIVED'
    receivedAt = body.received.at ? parseInstant(body.received.at) : now
    inboundDdtNumber = blank(body.received.inboundDdtNumber)
    inboundDdtDate = body.received.inboundDdtDate ?? null
  }
  // The line's arrival is the dock's record; only what the body types is checked.
  if (!line && receivedAt) arrivalProblems(receivedAt, inboundDdtNumber, inboundDdtDate, now, 'body/received', problems, await companyZone(db, companyId))
  if (stage === 'RECEIVED' && !inboundDdtNumber) warnings.push({ path: 'body/received/inboundDdtNumber', message: NO_INBOUND_DDT_WORDS })

  if (problems.length > 0 || !siteId || !problem) return { plan: null, problems, conflicts }
  return {
    plan: {
      companyId,
      siteId,
      siteCode,
      partyId,
      kind: body.kind ?? 'REPAIR',
      stage,
      serial: garment.serial,
      styleId: garment.styleId,
      colourwayId: garment.colourwayId,
      size: garment.size,
      problem,
      safetyCheckRequired: garment.safetyCheckRequired,
      receivedAt,
      inboundDdtNumber,
      inboundDdtDate,
      returnLineId: line?.id ?? null,
      returnLabel: lineLabel,
      complaintId: complaint?.id ?? null,
      complaintNumber: complaint?.number ?? null,
      ownerId,
      // The line keeps what was found in any case; a note that is full already stays as it was typed.
      internalNote: both.length > REPAIR_LIMITS.internalNote ? typed : blank(both),
      garment: garment.garment,
      garmentHidden: garment.hidden,
      warnings,
    },
    problems,
    conflicts,
  }
}

/** The repair scope the caller must reach before anything is read: the body's company and customer (or its source's). */
function mayStart(context: OfficeContext, body: CreateBody): boolean {
  // A source is checked when it is read; without the company or the customer the plan only says what is missing.
  if (body.returnLineId || body.complaintId || !body.companyId || !body.partyId) return true
  return mayOn(context, SALES_REPAIRS_MANAGE, { companyId: body.companyId, partyId: body.partyId })
}

/** POST /sales/repairs/preview: the repair the body would make (its garment, problems, warnings). Writes nothing. */
export async function previewRepair(caller: CommandCaller, body: CreateBody) {
  const context = officeOf(caller)
  if (!mayStart(context, body)) throw new NotFoundError('Customer not found.')
  return caller.withClient(async (client) => {
    const now = serverClock.now()
    const { plan, problems, conflicts } = await planRepair(client, context, body, now)
    if (plan && !mayOn(context, SALES_REPAIRS_MANAGE, plan)) throw new NotFoundError('Customer not found.')
    const numbering = plan ? await canNumber(client, plan.companyId, REPAIR_NUMBER_KIND) : false
    const all = [...problems, ...conflicts.map((message) => ({ path: 'conflict', message })), ...(plan && !numbering ? [{ path: 'company/numbering', ...inWords('The company has no active REPAIR number series: an administrator adds one under Numbering.', 'L’azienda non ha una numerazione attiva per le riparazioni: la aggiunge un amministratore in Numerazione.') }] : [])]
    // FR-1: the serial's repairs the person may see (each its own customer), our garment's facts only when they reach it.
    const history = plan?.serial ? await historyOf(client, actorOf(context), plan.serial, null) : []
    return {
      ok: plan !== null && all.length === 0,
      problems: all,
      warnings: plan?.warnings ?? [],
      draft: plan
        ? {
            companyId: plan.companyId,
            siteId: plan.siteId,
            partyId: plan.partyId,
            kind: plan.kind,
            stage: plan.stage,
            serial: plan.serial,
            styleId: plan.styleId,
            colourwayId: plan.colourwayId,
            size: plan.size,
            problem: plan.problem,
            safetyCheckRequired: plan.safetyCheckRequired,
            receivedAt: plan.receivedAt ? toUtcIso(plan.receivedAt) : null,
            inboundDdt: plan.inboundDdtNumber ? { number: plan.inboundDdtNumber, date: plan.inboundDdtDate } : null,
            returnLineId: plan.returnLineId,
            complaintId: plan.complaintId,
          }
        : null,
      garment: plan?.garment ? { madeOn: plan.garment.madeOn, workOrderNumber: plan.garment.workOrderNumber, batchNumber: plan.garment.batchNumber, forThisCustomer: plan.garment.partyId === null || plan.garment.partyId === plan.partyId } : null,
      garmentHidden: plan?.garmentHidden ?? null,
      history: history.map((row) => ({ id: row.id, number: row.number, stage: row.stage, createdAt: toUtcIso(row.createdAt) })),
    }
  })
}

const tenantOf = (tools: Pick<CommandTools, 'context'>): string => {
  const context = tools.context
  if (!('tenantId' in context) || !context.tenantId) throw new Error('a repair command needs a tenant context')
  return context.tenantId
}

/** The audit's picture of a repair's garment and arrival. */
export const garmentAudit = (row: { readonly serial: string | null; readonly styleId: string | null; readonly colourwayId: string | null; readonly size: string | null }) => ({ serial: row.serial, styleId: row.styleId, colourwayId: row.colourwayId, size: row.size })

/** POST /sales/repairs: the repair, numbered, in its first stage with its first stage event. */
export async function createRepair(caller: CommandCaller, body: CreateBody, idempotencyKey?: string): Promise<{ repair: RepairView; warnings: Issue[] }> {
  const context = officeOf(caller)
  if (!mayStart(context, body)) throw new NotFoundError('Customer not found.')
  const { result } = await command(caller, { name: 'repairs.create', idempotencyKey, input: body }, async (tools) => {
    const made = await createRepairInCommand(tools, context, body)
    return { repairId: made.repairId, warnings: made.warnings }
  })
  return { repair: await recordOf(caller, result.repairId), warnings: result.warnings }
}

/**
 * The repair made inside the caller's command (POST /sales/repairs above; B-W2b-345: a service case opens one and links it
 * in the same command). The caller checked who may start it (mayStart); the plan checks the rest.
 */
export async function createRepairInCommand(tools: CommandTools, context: OfficeContext, body: CreateBody): Promise<{ repairId: string; number: string; warnings: Issue[] }> {
    const { tx, now } = tools
    const tenantId = tenantOf(tools)
    // The line's row and the serial first: what the checks below count holds until the commit.
    if (body.returnLineId && isUuid(body.returnLineId)) await tx.$queryRaw`SELECT "id" FROM "ReturnLine" WHERE "id" = ${body.returnLineId}::uuid FOR UPDATE`
    const serial = blank(body.serial)
    if (serial) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.repair-serial', ${tenantId}::text, ${serial}::text), 0))`
    const { plan, problems, conflicts } = await planRepair(tx, context, body, now)
    if (problems.length > 0 || !plan) refuse(problems, 'The repair cannot be made like this.', 'La riparazione non si può fare così.')
    if (!mayOn(context, SALES_REPAIRS_MANAGE, plan!)) throw new NotFoundError('Customer not found.')
    if (conflicts.length > 0) throw conflict(conflicts)
    // A serial found from the line or the complaint (not typed): its lock too, before the row is written.
    if (plan!.serial && plan!.serial !== serial) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.repair-serial', ${tenantId}::text, ${plan!.serial}::text), 0))`
      const words = await openRepairWords(tx, actorOf(context), plan!.serial, null) // FR-1: no number of another customer's repair
      if (words) throw conflict([words])
    }
    const p = plan!
    const id = newId()
    const number = await allocateNumber(tools, { companyId: p.companyId, kind: REPAIR_NUMBER_KIND }, { type: 'RepairOrder', id })
    const madeAt = await repairMadeAt(tx, p, now)
    await tx.repairOrder.create({
      data: {
        id,
        companyId: p.companyId,
        siteId: p.siteId,
        partyId: p.partyId,
        number: number.formatted,
        kind: p.kind,
        returnLineId: p.returnLineId,
        complaintId: p.complaintId,
        serial: p.serial,
        styleId: p.styleId,
        colourwayId: p.colourwayId,
        size: p.size,
        problem: p.problem,
        stage: p.stage,
        receivedAt: p.receivedAt,
        inboundDdtNumber: p.inboundDdtNumber,
        inboundDdtDate: p.inboundDdtDate ? asDay(p.inboundDdtDate) : null,
        safetyCheckRequired: p.safetyCheckRequired,
        ownerId: p.ownerId,
        internalNote: p.internalNote,
        // B-W2b-342 (SAL-384, SAL-391): the work wanted, and the garment of ours its serial names (the garment's history).
        workWanted: blank(body.workWanted),
        garmentSerial: p.garment?.serial ?? null,
        createdAt: madeAt,
        updatedAt: madeAt,
        createdById: context.actorId,
      },
      select: { id: true },
    })
    const note = p.returnLabel ? `Made from ${p.returnLabel}.` : p.complaintNumber ? `Made from complaint ${p.complaintNumber}.` : null
    await tx.repairStageEvent.create({
      data: { id: newId(), siteId: p.siteId, repairId: id, fromStage: null, stage: p.stage, repairVersion: 1, at: now, note, requestId: context.requestId, createdAt: now, createdById: context.actorId },
      select: { id: true },
    })
    tools.audit({
      recordType: 'RepairOrder',
      recordId: id,
      companyId: p.companyId,
      siteId: p.siteId,
      after: {
        number: number.formatted,
        partyId: p.partyId,
        kind: p.kind,
        stage: p.stage,
        returnLineId: p.returnLineId,
        complaintId: p.complaintId,
        ...garmentAudit(p),
        safetyCheckRequired: p.safetyCheckRequired,
        receivedAt: p.receivedAt ? toUtcIso(p.receivedAt) : null,
        inboundDdtNumber: p.inboundDdtNumber,
        inboundDdtDate: p.inboundDdtDate,
        ownerId: p.ownerId,
        // Written for the customer, as the window said (../repairs-depth/own-words.ts).
        customerReads: (body.customerReads ?? []).filter((field) => blank(body[field])),
      },
    })
    tools.emit({
      type: 'repair.created',
      subject: id,
      companyId: p.companyId,
      siteId: p.siteId,
      payload: { repairId: id, number: number.formatted, partyId: p.partyId, kind: p.kind, stage: p.stage, returnLineId: p.returnLineId, complaintId: p.complaintId, safetyCheckRequired: p.safetyCheckRequired },
    })
    return { repairId: id, number: number.formatted, warnings: p.warnings }
}

export async function recordOf(caller: CommandCaller, repairId: string): Promise<RepairView> {
  const context = officeOf(caller)
  return caller.withClient(async (client) => {
    const repair = await readRepair(client, repairId)
    if (!repair) throw new NotFoundError('Repair not found.')
    return repairView(client, repair, context)
  })
}
