import type { Prisma } from '@nexus/factory-db'
import { said, saidAlways, inWords, DomainError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { SALES_RETURNS_MANAGE } from '@nexus/factory-domain/sales/returns/permissions'
import {
  aboveSoldWords,
  BEFORE_GOODS,
  expectsGoods,
  goodsDueByOf,
  isSafetyReturn,
  LAST_LIVE_ROW_WORDS,
  OPEN_RETURN_STATUSES,
  RETURN_LIMITS,
  RETURN_REASON_LIST,
  takenOutTwinWords,
  type ReturnLineKind,
  type ReturnPolicy,
  type ReturnStatus,
} from '@nexus/factory-domain/sales/returns/rules'
import type { RowWish } from '@nexus/factory-domain/sales/portal-returns/rules'
import { canNumber } from '../../../platform/numbering/first-use'
import { command, StaleVersionError, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { reasonFor } from '../../../platform/reasons/service'
import { mayOn, officeOf, officeReturn, returnSight } from './access'
import { policyOf } from './policy'
import { openSafetyEntries, type SafetyEntry } from './register'
import { lockSold, returnableRows, soldKeyOf, type ReturnableRow, type SoldKey } from './returnable'
import { withdrawInCommand } from './amounts-store'
import { rowRemakeInCommand } from './row-remake'
import { sampleSerialProblems } from './sample-serials'
import { hiddenLinksOf, SYSTEM_SIGHT, wallLinks, type Sight } from '../service/store'
import { asDay, closeWarningsFor, dayOf, LINE_COLUMNS, liveRepairsByLine, readLines, readRecordFacts, readRma, returnView, RMA_COLUMNS, type LineRow, type Reader, type ReturnView, type RmaRow } from './store'
import { companyDay } from '../../../core/zones'

/**
 * The RMA itself (B-W2a-43; SAL-333, SAL-335, SAL-340, SAL-362; design returns.new, rma.lines, returns.close): make it
 * from what the customer was invoiced or shipped, change what comes back before the goods arrive, its header, cancel
 * it, close it. Every write is ONE command(): the RMA row locked first (FOR UPDATE, at the version the screen read, in a
 * state that takes the change), the refusals in words before the …_sales_w2a_guards triggers would refuse the same, the
 * RMA's version bumped by every change (its lines' too), audit rows, events.
 *
 *   make     sales.returns.manage over the company and the customer: the lines resolved against what may come back
 *            (returnable.ts) under the trigger's own advisory locks; a reason of the RETURN list (its note when it asks
 *            one); the site the goods come back to (named, else the site they left from, else the company's only one);
 *            the number from the company's RETURN series; AUTHORISED at once by the maker (REQUESTED is the W2b
 *            portal's), the goods due by the return policy's days; a protective garment returned for a defect opens
 *            its PPE register entry in the same command (register.ts).
 *   lines    add, change (pieces, reason, serial, batch, description) or remove while REQUESTED or AUTHORISED (never the
 *            last line: cancel instead).
 *   header   owner, customer reference, contact, internal note while open; the deadline before the goods arrive.
 *   cancel   REQUESTED or AUTHORISED → CANCELLED with its reason (the goods never came).
 *   close    AUTHORISED, RECEIVED or INSPECTED → CLOSED with its finish reason, once every received line is decided;
 *            what the outcome still waits for (a replacement order, a return DDT) is answered as warnings.
 */

export interface NewLineBody {
  readonly invoiceLineId?: string | null | undefined
  readonly salesOrderLineId?: string | null | undefined
  readonly size?: string | null | undefined
  readonly quantity: number
  readonly reasonCode: string
  readonly reasonNote?: string | null | undefined
  readonly serial?: string | null | undefined
  readonly batchNumber?: string | null | undefined
  readonly description?: string | null | undefined
  /**
   * s4 (N29): SOLD (the default) names what was sold; FREE is a row in the customer's own words (`description`, 1 to 300),
   * nothing sold named (no invoice or order line, size or price) until the office links it to a delivered line (./link.ts).
   */
  readonly kind?: ReturnLineKind | undefined
  /** s4 (N29): what the customer would like for this row (NOTICE_ONLY "Only tell us": no goods back); null: let us decide. */
  readonly wish?: RowWish | null | undefined
}

export interface CreateBody {
  readonly companyId: string
  readonly partyId: string
  readonly siteId?: string | null | undefined
  readonly contactId?: string | null | undefined
  readonly customerRef?: string | null | undefined
  readonly salesOrderId?: string | null | undefined
  readonly ownerId?: string | null | undefined
  readonly internalNote?: string | null | undefined
  /** The last day the goods may arrive; left out: the return policy's days from today. */
  readonly goodsDueBy?: BusinessDate | null | undefined
  /** The parcel lies here already: nobody asks the customer to send anything (portal-returns/goods-here.ts). */
  readonly goodsHere?: boolean | undefined
  readonly lines: readonly NewLineBody[]
}

const blank = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())
const tooLong = (value: string | null | undefined, max: number): boolean => (value ?? '').trim().length > max

export function refuse(problems: readonly Issue[], words: string, it: string): never {
  throw new ValidationError(problems.length === 1 ? problems[0]!.message : words, problems, problems.length === 1 ? undefined : it)
}

export const tenantOf = (tools: Pick<CommandTools, 'context'>): string => {
  const context = tools.context
  if (!('tenantId' in context) || !context.tenantId) throw new Error('a return command needs a tenant context')
  return context.tenantId
}

// ---- lines resolved against what may come back ----------------------------------------------------------------------

export interface PlannedLine {
  /** s4: its place in the body (the rows are written in the body's order, SOLD and FREE alike). */
  readonly index: number
  readonly key: SoldKey
  readonly row: ReturnableRow
  readonly quantity: number
  readonly reasonCode: string
  readonly reasonNote: string | null
  readonly serial: string | null
  readonly batchNumber: string | null
  readonly description: string
  /** s4 (N29): the customer's wish for the row; null: let us decide. */
  readonly wish: RowWish | null
}

/**
 * Each line of the body resolved to a row of what may come back: the problems at `<path>/<i>/<field>` (400) and the
 * quantities above what may come back (409, "with the sold number"), never thrown. B-W2b-192: the portal's and the claim
 * link's return requests (modules/sales/portal-returns) plan their lines here too. s4 (N29): a FREE row names nothing sold
 * (its words, pieces, reason, wish) and comes back in `free`; `planned` keeps the SOLD lines; each says its body `index`.
 * Two garments of one item and size may each have a row of their own (its reason, words and photos): together they never take back
 * more than may come back; `already`: the pieces the return's own live rows take of an item (by soldKeyOf), when rows are added.
 */
export async function planLines(db: Reader, rows: readonly ReturnableRow[], lines: readonly NewLineBody[], path: string, already: ReadonlyMap<string, number> = new Map()): Promise<{ planned: PlannedLine[]; free: PlannedFree[]; problems: Issue[]; aboveSold: Issue[] }> {
  const problems: Issue[] = []
  const aboveSold: Issue[] = []
  const planned: PlannedLine[] = []
  const free: PlannedFree[] = []
  const byKey = new Map(rows.map((row) => [soldKeyOf(row), row]))
  const here = new Map(already)
  const reasons = new Map<string, Awaited<ReturnType<typeof reasonFor>>>()
  for (const [index, line] of lines.entries()) {
    const at = (field?: string) => `${path}/${index}${field ? `/${field}` : ''}`
    let row: ReturnableRow | undefined
    if (line.kind === 'FREE') {
      // s4 (N29): a free row is the customer's words, never a sold item (the office links it to one later).
      if (line.invoiceLineId) problems.push({ path: at('invoiceLineId'), message: FREE_NAMES_NOTHING_WORDS })
      if (line.salesOrderLineId) problems.push({ path: at('salesOrderLineId'), message: FREE_NAMES_NOTHING_WORDS })
      if (blank(line.size)) problems.push({ path: at('size'), ...inWords('A free row has no size of its own: write it in its words.', 'Una riga libera non ha una taglia sua: scrivila nelle sue parole.') })
      if (!blank(line.description)) problems.push({ path: at('description'), ...inWords('Say in your own words what this row is about.', 'Scrivi con parole tue di che cosa si tratta.') })
    } else if (line.invoiceLineId) {
      row = rows.find((entry) => entry.invoiceLineId === line.invoiceLineId)
      if (!row) problems.push({ path: at('invoiceLineId'), ...inWords('Not a line this customer was invoiced by this company.', 'Non è una riga fatturata a questo cliente da questa azienda.') })
      else if (line.salesOrderLineId && row.salesOrderLineId !== line.salesOrderLineId) problems.push({ path: at('salesOrderLineId'), ...inWords('This invoice line bills another order line.', 'Questa riga di fattura è di un’altra riga d’ordine.') })
    } else if (line.salesOrderLineId) {
      row = byKey.get(soldKeyOf({ invoiceLineId: null, salesOrderLineId: line.salesOrderLineId, size: blank(line.size) }))
      if (!row) {
        const invoiced = rows.find((entry) => entry.salesOrderLineId === line.salesOrderLineId && entry.size === blank(line.size) && entry.invoiceLineId)
        problems.push({ path: at('salesOrderLineId'), ...inWords(invoiced ? `These pieces are invoiced: pick the invoice line (${invoiced.invoice?.number ?? 'the invoice'}, line ${invoiced.invoice?.lineSeq}).` : 'Nothing of this order line and size shipped to the customer.', invoiced ? `Questi pezzi sono fatturati: scegli la riga della fattura (${invoiced.invoice?.number ?? 'la fattura'}, riga ${invoiced.invoice?.lineSeq}).` : 'Di questa riga d’ordine e taglia non è stato spedito niente al cliente.') })
      }
    } else {
      problems.push({ path: at('invoiceLineId'), ...inWords('Pick what comes back: an invoice line, or an order line and size that shipped.', 'Scegli che cosa torna: una riga di fattura, o una riga d’ordine con la taglia spedita.') })
    }
    if (!Number.isInteger(line.quantity) || line.quantity < 1) problems.push({ path: at('quantity'), ...inWords('One piece or more.', 'Un pezzo o più.') })
    if (tooLong(line.reasonNote, RETURN_LIMITS.reasonNote)) problems.push({ path: at('reasonNote'), ...inWords(`At most ${RETURN_LIMITS.reasonNote} characters.`, `Al massimo ${RETURN_LIMITS.reasonNote} caratteri.`) })
    if (tooLong(line.serial, RETURN_LIMITS.serial)) problems.push({ path: at('serial'), ...inWords(`At most ${RETURN_LIMITS.serial} characters.`, `Al massimo ${RETURN_LIMITS.serial} caratteri.`) })
    if (tooLong(line.batchNumber, RETURN_LIMITS.batchNumber)) problems.push({ path: at('batchNumber'), ...inWords(`At most ${RETURN_LIMITS.batchNumber} characters.`, `Al massimo ${RETURN_LIMITS.batchNumber} caratteri.`) })
    if (tooLong(line.description, RETURN_LIMITS.description)) problems.push({ path: at('description'), ...inWords(`At most ${RETURN_LIMITS.description} characters.`, `Al massimo ${RETURN_LIMITS.description} caratteri.`) })
    if (!reasons.has(line.reasonCode)) reasons.set(line.reasonCode, await reasonFor(db, RETURN_REASON_LIST, line.reasonCode))
    const reason = reasons.get(line.reasonCode)
    if (!reason || !reason.active) problems.push({ path: at('reasonCode'), ...inWords('Pick an active reason of the return list.', 'Scegli un motivo attivo dall’elenco dei resi.') })
    else if (reason.needsDetail && !blank(line.reasonNote)) problems.push({ path: at('reasonNote'), ...inWords(`${reason.labelEn} needs a note: say what is wrong.`, `“${reason.labelIt}” chiede una nota: scrivi che cosa non va.`) })
    if (line.kind === 'FREE') {
      free.push({ index, quantity: line.quantity, reasonCode: line.reasonCode, reasonNote: blank(line.reasonNote), serial: blank(line.serial), batchNumber: blank(line.batchNumber), description: blank(line.description) ?? '', wish: line.wish ?? null })
      continue
    }
    if (!row) continue
    const key = soldKeyOf(row)
    const whole = Number.isInteger(line.quantity) && line.quantity >= 1
    const before = already.get(key) ?? 0 // these are in the row's own sums (returnableRows counts every live return)
    const words = whole ? aboveSoldWords(line.quantity, { sold: row.sold, taken: row.taken - before, shippedLeft: row.shippedLeft === null ? null : row.shippedLeft + before, here: here.get(key) ?? 0 }) : null
    if (words) aboveSold.push({ path: at('quantity'), message: words })
    here.set(key, (here.get(key) ?? 0) + (whole ? line.quantity : 0))
    planned.push({
      index,
      wish: line.wish ?? null,
      key: { invoiceLineId: row.invoiceLineId, salesOrderLineId: row.salesOrderLineId, size: row.size },
      row,
      quantity: line.quantity,
      reasonCode: line.reasonCode,
      reasonNote: blank(line.reasonNote),
      serial: blank(line.serial),
      batchNumber: blank(line.batchNumber) ?? (row.batchNumbers.length === 1 ? row.batchNumbers[0]! : null),
      description: blank(line.description) ?? row.description,
    })
  }
  const currencies = new Set(planned.map((line) => line.row.currency))
  if (currencies.size > 1) problems.push({ path, ...inWords(`One return credits in one currency: these lines were sold in ${[...currencies].join(' and ')}. Make one return per currency.`, `Un reso accredita in una sola valuta, e queste righe sono state vendute in ${[...currencies].join(' e ')}: fai un reso per ogni valuta.`) })
  // B-W2b-284: a serial of a sample made for no order line was never sold.
  problems.push(...(await sampleSerialProblems(db, lines.map((line, index) => ({ serial: line.serial, path: `${path}/${index}/serial` })))))
  return { planned, free, problems, aboveSold }
}

const FREE_NAMES_NOTHING_WORDS = saidAlways('A free row names nothing sold: link it to a delivered line once it is known.', 'Una riga libera non dice che cosa è stato venduto: collegala a una riga consegnata appena si sa.')

/** s4 (N29): a FREE row of the body, checked (its words, pieces, reason, wish): nothing sold named, no price. */
export interface PlannedFree {
  readonly index: number
  readonly quantity: number
  readonly reasonCode: string
  readonly reasonNote: string | null
  readonly serial: string | null
  readonly batchNumber: string | null
  readonly description: string
  readonly wish: RowWish | null
}

/** s4 (N29): a FREE row as the table keeps it (kind FREE; no invoice or order line, size or price until it is linked). */
export function freeLineData(line: PlannedFree, rma: { readonly id: string; readonly siteId: string; readonly partyId: string }, id: string, seq: number, stamp: { readonly createdAt: Date; readonly updatedAt: Date; readonly createdById: string | null }): Prisma.ReturnLineUncheckedCreateInput {
  return {
    id,
    siteId: rma.siteId,
    partyId: rma.partyId,
    returnId: rma.id,
    seq,
    kind: 'FREE',
    salesOrderLineId: null,
    size: null,
    invoiceLineId: null,
    description: line.description,
    serial: line.serial,
    batchNumber: line.batchNumber,
    quantity: line.quantity,
    reasonCode: line.reasonCode,
    reasonNote: line.reasonNote,
    outcomeWanted: line.wish,
    unitPrice: null,
    discountPct: null,
    ...stamp,
  }
}

/** s4: a planned row of either kind. */
export type PlannedRow = { readonly kind: 'SOLD'; readonly line: PlannedLine } | { readonly kind: 'FREE'; readonly line: PlannedFree }

/** s4: the rows of a body in its order (SOLD and FREE alike: the seq and the answer's lineIds follow the body). */
export const inBodyOrder = (planned: readonly PlannedLine[], free: readonly PlannedFree[]): PlannedRow[] =>
  [...planned.map((line) => ({ kind: 'SOLD' as const, line })), ...free.map((line) => ({ kind: 'FREE' as const, line }))].sort((a, b) => a.line.index - b.line.index)

export const discountOf = (value: string | null): string | null => (value === null || value === '0' || /^0(\.0+)?$/.test(value) ? null : value)

function lineData(line: PlannedLine, rma: { readonly id: string; readonly siteId: string; readonly partyId: string }, seq: number, now: Date, actorId: string | null): Prisma.ReturnLineUncheckedCreateInput {
  return {
    id: newId(),
    siteId: rma.siteId,
    partyId: rma.partyId,
    returnId: rma.id,
    seq,
    salesOrderLineId: line.key.salesOrderLineId,
    size: line.key.salesOrderLineId ? line.key.size : null,
    invoiceLineId: line.key.invoiceLineId,
    description: line.description,
    serial: line.serial,
    batchNumber: line.batchNumber,
    quantity: line.quantity,
    reasonCode: line.reasonCode,
    reasonNote: line.reasonNote,
    outcomeWanted: line.wish,
    unitPrice: line.row.unitPrice,
    discountPct: discountOf(line.row.discountPct),
    createdAt: now,
    updatedAt: now,
    createdById: actorId,
  }
}

/** s4: a planned row of either kind as the table keeps it. */
function writeRowData(entry: PlannedRow, rma: { readonly id: string; readonly siteId: string; readonly partyId: string }, seq: number, now: Date, actorId: string | null): Prisma.ReturnLineUncheckedCreateInput {
  return entry.kind === 'SOLD' ? lineData(entry.line, rma, seq, now, actorId) : freeLineData(entry.line, rma, newId(), seq, { createdAt: now, updatedAt: now, createdById: actorId })
}

/** s4: a planned row's `returns.addLine` audit (the price of a SOLD line marked money; a FREE row has none). */
export function rowAudit(entry: PlannedRow, seq: number) {
  return entry.kind === 'SOLD'
    ? lineAudit({ ...entry.line.key, seq, kind: 'SOLD', outcomeWanted: entry.line.wish, quantity: entry.line.quantity, reasonCode: entry.line.reasonCode, reasonNote: entry.line.reasonNote, serial: entry.line.serial, batchNumber: entry.line.batchNumber, description: entry.line.description, unitPrice: entry.line.row.unitPrice })
    : lineAudit({ invoiceLineId: null, salesOrderLineId: null, size: null, seq, kind: 'FREE', outcomeWanted: entry.line.wish, quantity: entry.line.quantity, reasonCode: entry.line.reasonCode, reasonNote: entry.line.reasonNote, serial: entry.line.serial, batchNumber: entry.line.batchNumber, description: entry.line.description })
}

const lineAudit = (line: Pick<LineRow, 'seq' | 'invoiceLineId' | 'salesOrderLineId' | 'size' | 'quantity' | 'reasonCode' | 'reasonNote' | 'serial' | 'batchNumber' | 'description'> & { readonly unitPrice?: unknown; readonly kind?: string | undefined; readonly outcomeWanted?: string | null | undefined }) => ({
  seq: line.seq,
  // s4 (N29): a free row and the customer's wish for the row, in the history too.
  ...(line.kind !== undefined ? { kind: line.kind } : {}),
  ...(line.outcomeWanted !== undefined ? { outcomeWanted: line.outcomeWanted } : {}),
  invoiceLineId: line.invoiceLineId,
  salesOrderLineId: line.salesOrderLineId,
  size: line.size,
  quantity: line.quantity,
  reasonCode: line.reasonCode,
  reasonNote: line.reasonNote,
  serial: line.serial,
  batchNumber: line.batchNumber,
  description: line.description,
  ...(line.unitPrice !== undefined ? { unitPrice: markMoney('price', line.unitPrice === null ? null : String(line.unitPrice)) } : {}),
})

// ---- the plan of a new RMA ------------------------------------------------------------------------------------------

interface ReturnPlan {
  readonly siteId: string
  readonly salesOrderId: string | null
  readonly contactId: string | null
  readonly ownerId: string
  readonly goodsDueBy: BusinessDate | null
  readonly policy: ReturnPolicy
  readonly lines: PlannedLine[]
  /** s4 (N29): the FREE rows (the customer's words), written with the SOLD lines in the body's order. */
  readonly free: PlannedFree[]
  readonly warnings: Issue[]
}

async function planReturn(db: Reader, context: OfficeContext, body: CreateBody, now: Date): Promise<{ plan: ReturnPlan | null; problems: Issue[]; aboveSold: Issue[] }> {
  const problems: Issue[] = []
  const company = isUuid(body.companyId) ? await db.company.findUnique({ where: { id: body.companyId }, select: { id: true } }) : null
  if (!company) throw new NotFoundError('Company not found.')
  const today = await companyDay(db, company.id, now)
  const party = isUuid(body.partyId) ? await db.party.findUnique({ where: { id: body.partyId }, select: { id: true, companyId: true, roles: true, status: true, legalName: true } }) : null
  if (!party || (party.companyId !== null && party.companyId !== company.id)) throw new NotFoundError('Customer not found.')
  if (!party.roles.includes('CUSTOMER') && !party.roles.includes('BRAND')) problems.push({ path: 'body/partyId', ...inWords('Not a customer: goods come back only from a customer.', 'Non è un cliente: la merce torna solo da un cliente.') })
  if (party.status === 'ARCHIVED') problems.push({ path: 'body/partyId', ...inWords(`${party.legalName} is archived.`, `${party.legalName} è archiviato.`) })
  if (body.lines.length === 0) problems.push({ path: 'body/lines', ...inWords('Pick at least one line that comes back.', 'Scegli almeno una riga che torna.') })
  if (body.lines.length > RETURN_LIMITS.lines) problems.push({ path: 'body/lines', ...inWords(`At most ${RETURN_LIMITS.lines} lines on one return.`, `Un reso ha al massimo ${RETURN_LIMITS.lines} righe.`) })
  if (tooLong(body.customerRef, RETURN_LIMITS.customerRef)) problems.push({ path: 'body/customerRef', ...inWords(`At most ${RETURN_LIMITS.customerRef} characters.`, `Al massimo ${RETURN_LIMITS.customerRef} caratteri.`) })
  if (tooLong(body.internalNote, RETURN_LIMITS.internalNote)) problems.push({ path: 'body/internalNote', ...inWords(`At most ${RETURN_LIMITS.internalNote} characters.`, `Al massimo ${RETURN_LIMITS.internalNote} caratteri.`) })
  if (body.goodsDueBy && body.goodsDueBy < today) problems.push({ path: 'body/goodsDueBy', ...inWords('The deadline for the goods is today or later.', 'Il termine per la merce è oggi o più avanti.') })

  const policy = await policyOf(db, company.id)
  const rows = await returnableRows(db, { companyId: company.id, partyId: party.id }, policy, now, returnSight(context))
  const { planned, free, problems: lineProblems, aboveSold } = await planLines(db, rows, body.lines.slice(0, RETURN_LIMITS.lines), 'body/lines')
  problems.push(...lineProblems)

  // The site the goods come back to: named, else the one they left from, else the company's only active site; s4 (review
  // #6): free rows only, the site of the customer's latest shipment (else the company's first active site).
  let siteId: string | null = null
  if (body.siteId) {
    const site = isUuid(body.siteId) ? await db.site.findUnique({ where: { id: body.siteId }, select: { id: true, companyId: true, status: true } }) : null
    if (!site || site.companyId !== company.id || site.status !== 'ACTIVE') problems.push({ path: 'body/siteId', ...inWords('An active site of the company.', 'Uno stabilimento attivo dell’azienda.') })
    else siteId = site.id
  } else {
    siteId = planned.find((line) => line.row.siteId)?.row.siteId ?? null
    if (!siteId && planned.length === 0 && free.length > 0) siteId = await freeRowsSiteOf(db, company.id, party.id)
    if (!siteId) {
      const sites = await db.site.findMany({ where: { companyId: company.id, status: 'ACTIVE' }, select: { id: true } })
      if (sites.length === 1) siteId = sites[0]!.id
      else problems.push({ path: 'body/siteId', ...inWords('Name the site the goods come back to.', 'Indica lo stabilimento dove torna la merce.') })
    }
  }
  if (siteId && !mayOn(context, SALES_RETURNS_MANAGE, { companyId: company.id, siteId, partyId: party.id })) problems.push({ path: 'body/siteId', ...inWords('Your role does not reach this site.', 'Il tuo ruolo non arriva a questo stabilimento.') })

  // The order the goods were sold on: named (of the company and the customer), else the one every line names.
  let salesOrderId: string | null = null
  if (body.salesOrderId) {
    const order = isUuid(body.salesOrderId) ? await db.salesOrder.findUnique({ where: { id: body.salesOrderId }, select: { id: true, companyId: true, partyId: true } }) : null
    if (!order || order.companyId !== company.id || order.partyId !== party.id) problems.push({ path: 'body/salesOrderId', ...inWords('An order of this customer and company.', 'Un ordine di questo cliente e di questa azienda.') })
    else salesOrderId = order.id
  } else {
    const orders = new Set(planned.map((line) => line.row.order?.id ?? null))
    if (orders.size === 1) salesOrderId = [...orders][0]!
  }
  let contactId: string | null = null
  if (body.contactId) {
    const contact = isUuid(body.contactId) ? await db.partyContact.findUnique({ where: { id: body.contactId }, select: { partyId: true, status: true } }) : null
    if (!contact || contact.partyId !== party.id || contact.status !== 'ACTIVE') problems.push({ path: 'body/contactId', ...inWords('An active contact of this customer.', 'Un contatto attivo di questo cliente.') })
    else contactId = body.contactId
  }
  const ownerId = body.ownerId ?? context.actorId
  if (body.ownerId) {
    const owner = isUuid(body.ownerId) ? await db.user.findUnique({ where: { id: body.ownerId }, select: { status: true } }) : null
    if (!owner || owner.status !== 'ACTIVE') problems.push({ path: 'body/ownerId', ...inWords('An active person of the office.', 'Una persona attiva dell’ufficio.') })
  }
  const warnings: Issue[] = []
  for (const line of planned) {
    const index = line.index // s4: the body's place (FREE rows are not in `planned`)
    if (line.row.warning) warnings.push({ path: `body/lines/${index}`, message: line.row.warning })
    if (isSafetyReturn({ ppe: line.row.ppe, reasonCode: line.reasonCode })) {
      warnings.push({ path: `body/lines/${index}`, ...inWords(line.row.salesOrderLineId ? 'A protective garment returned for a defect: its PPE register entry opens with the return.' : 'A protective garment returned for a defect: no shipment is known for it, so record it in Compliance › PPE register by hand.', line.row.salesOrderLineId ? 'Un capo protettivo che torna per un difetto: la sua voce nel registro DPI si apre con il reso.' : 'Un capo protettivo che torna per un difetto, senza una spedizione nota: registralo a mano in Conformità › Registro DPI.') })
    }
  }
  // s4 (review #10): no deadline for the goods when no row expects goods back (every row "Only tell us").
  const goodsDueBy = body.goodsHere ? null : body.goodsDueBy === undefined ? (noGoodsExpected([...planned, ...free]) ? null : goodsDueByOf(today, policy)) : body.goodsDueBy
  if (problems.length > 0 || !siteId) return { plan: null, problems, aboveSold }
  return { plan: { siteId, salesOrderId, contactId, ownerId, goodsDueBy, policy, lines: planned, free, warnings }, problems, aboveSold }
}

/** s4 (review #10): every row's wish is NOTICE_ONLY ("Only tell us"): no goods are expected back, so no deadline for them. */
export const noGoodsExpected = (rows: readonly { readonly wish: RowWish | null }[]): boolean => rows.length > 0 && rows.every((row) => !expectsGoods({ outcomeWanted: row.wish }))

/**
 * s4 (review #6): the site a return of FREE rows only goes back to (nothing sold named, so no shipment of its own): the site of
 * the customer's latest shipped or delivered shipment of the company, else the company's first active site by code. A request
 * of free rows never fails for its site.
 */
export async function freeRowsSiteOf(db: Reader, companyId: string, partyId: string): Promise<string | null> {
  const shipment = await db.shipment.findFirst({ where: { companyId, partyId, status: { in: ['SHIPPED', 'DELIVERED'] } }, orderBy: [{ shippedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }], select: { siteId: true } })
  const shipped = shipment ? await db.site.findUnique({ where: { id: shipment.siteId }, select: { id: true, companyId: true, status: true } }) : null
  if (shipped && shipped.companyId === companyId && shipped.status === 'ACTIVE') return shipped.id
  const site = await db.site.findFirst({ where: { companyId, status: 'ACTIVE' }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true } })
  return site?.id ?? null
}

export const aboveSoldError = (issues: readonly Issue[]): DomainError =>
  new DomainError('conflict', issues.length === 1 ? issues[0]!.message : 'Some lines take back more than was sold.', issues, issues.length === 1 ? undefined : { en: 'Some lines take back more than was sold.', it: 'Alcune righe fanno tornare più di quanto è stato venduto.' })

/** POST /sales/returns/preview: the RMA the body would make (its lines, problems, warnings, deadline). Writes nothing. */
export async function previewReturn(caller: CommandCaller, body: CreateBody) {
  const context = officeOf(caller)
  if (!mayOn(context, SALES_RETURNS_MANAGE, { companyId: body.companyId, partyId: body.partyId })) throw new NotFoundError('Customer not found.')
  return caller.withClient(async (client) => {
    const now = serverClock.now()
    const { plan, problems, aboveSold } = await planReturn(client, context, body, now)
    const numbered = await canNumber(client, body.companyId, 'RETURN')
    return {
      ok: plan !== null && aboveSold.length === 0 && numbered,
      problems: [...problems, ...aboveSold, ...(numbered ? [] : [{ path: 'company/numbering', ...inWords('The company has no active RETURN number series: an administrator adds one under Numbering.', 'L’azienda non ha una numerazione attiva per i resi: la aggiunge un amministratore in Numerazione.') }])],
      warnings: plan?.warnings ?? [],
      goodsDueBy: plan?.goodsDueBy ?? null,
      siteId: plan?.siteId ?? null,
      salesOrderId: plan?.salesOrderId ?? null,
      lines: inBodyOrder(plan?.lines ?? [], plan?.free ?? []).map((entry) =>
        entry.kind === 'SOLD'
          ? { kind: entry.kind, invoiceLineId: entry.line.key.invoiceLineId, salesOrderLineId: entry.line.key.salesOrderLineId, size: entry.line.key.size, quantity: entry.line.quantity, left: entry.line.row.left, description: entry.line.description, batchNumber: entry.line.batchNumber, ppe: entry.line.row.ppe, wish: entry.line.wish }
          : { kind: entry.kind, invoiceLineId: null, salesOrderLineId: null, size: null, quantity: entry.line.quantity, left: entry.line.quantity, description: entry.line.description, batchNumber: entry.line.batchNumber, ppe: false, wish: entry.line.wish },
      ),
    }
  })
}

/** POST /sales/returns: the RMA, AUTHORISED, numbered, with its lines (and a PPE register entry for a safety return). */
export async function createReturn(caller: CommandCaller, body: CreateBody, idempotencyKey?: string): Promise<{ return: ReturnView; warnings: Issue[]; registerEntries: SafetyEntry[] }> {
  const context = officeOf(caller)
  if (!mayOn(context, SALES_RETURNS_MANAGE, { companyId: body.companyId, partyId: body.partyId })) throw new NotFoundError('Customer not found.')
  const { result } = await command(caller, { name: 'returns.create', idempotencyKey, input: body }, async (tools) => {
    const made = await createReturnInCommand(tools, context, body)
    return { returnId: made.returnId, warnings: made.warnings, registerEntries: made.registerEntries }
  })
  return { return: await recordOf(caller, result.returnId), warnings: result.warnings, registerEntries: result.registerEntries }
}

/**
 * The RMA made inside the caller's command (POST /sales/returns above; B-W2b-345: a service case opens one for the goods, a
 * remake or a credit and links it in the same command). The caller checked sales.returns.manage over the company and customer.
 */
export async function createReturnInCommand(
  tools: CommandTools,
  context: OfficeContext,
  body: CreateBody,
): Promise<{ returnId: string; number: string; siteId: string; lineIds: string[]; warnings: Issue[]; registerEntries: SafetyEntry[] }> {
    const { tx, now } = tools
    const tenantId = tenantOf(tools)
    // The trigger's advisory locks of what the lines name, first: the sums read below hold until the commit.
    await lockSold(tx, tenantId, body.lines.map((line) => ({ invoiceLineId: line.invoiceLineId ?? null, salesOrderLineId: line.salesOrderLineId ?? null, size: blank(line.size) })))
    const { plan, problems, aboveSold } = await planReturn(tx, context, body, now)
    if (problems.length > 0 || !plan) refuse(problems, 'The return cannot be made like this.', 'Il reso non si può fare così.')
    if (aboveSold.length > 0) throw aboveSoldError(aboveSold)
    // Lines that name an invoice line also count against its order line and size: lock those too.
    await lockSold(tx, tenantId, plan!.lines.map((line) => line.key))
    const id = newId()
    const number = await allocateNumber(tools, { companyId: body.companyId, kind: 'RETURN' }, { type: 'ReturnAuthorisation', id })
    const stamp = { createdAt: now, updatedAt: now, createdById: context.actorId }
    const rma = await tx.returnAuthorisation.create({
      data: {
        id,
        companyId: body.companyId,
        siteId: plan!.siteId,
        partyId: body.partyId,
        number: number.formatted,
        contactId: plan!.contactId,
        customerRef: blank(body.customerRef),
        salesOrderId: plan!.salesOrderId,
        status: 'AUTHORISED',
        requestedAt: now,
        authorisedAt: now,
        authorisedById: context.actorId,
        goodsDueBy: plan!.goodsDueBy ? asDay(plan!.goodsDueBy) : null,
        ownerId: plan!.ownerId,
        internalNote: blank(body.internalNote),
        ...stamp,
      },
      select: RMA_COLUMNS,
    })
    const lineIds: string[] = []
    // s4 (N29): SOLD lines and FREE rows in the body's order (seq and lineIds follow it).
    for (const [index, entry] of inBodyOrder(plan!.lines, plan!.free).entries()) {
      const data = writeRowData(entry, rma, (index + 1) * 10, now, context.actorId)
      await tx.returnLine.create({ data, select: { id: true } })
      lineIds.push(data.id!)
      tools.audit({ action: 'returns.addLine', recordType: 'ReturnLine', recordId: data.id!, companyId: rma.companyId, siteId: rma.siteId, after: rowAudit(entry, data.seq) })
    }
    tools.audit({
      recordType: 'ReturnAuthorisation',
      recordId: id,
      companyId: rma.companyId,
      siteId: rma.siteId,
      after: { number: rma.number, partyId: rma.partyId, siteId: rma.siteId, salesOrderId: rma.salesOrderId, status: 'AUTHORISED', goodsDueBy: plan!.goodsDueBy, ...(body.goodsHere ? { goodsHere: true } : {}), ownerId: rma.ownerId, contactId: rma.contactId, customerRef: rma.customerRef, lines: lineIds.length, pieces: [...plan!.lines, ...plan!.free].reduce((sum, line) => sum + line.quantity, 0) },
    })
    // s4 (review #17): a row whose wish is REMAKE asks the remake as the office's remake door does (once per return).
    await rowRemakeInCommand(tools, id, 'OFFICE')
    tools.emit({ type: 'return.authorised', subject: id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: id, number: rma.number, partyId: rma.partyId, salesOrderId: rma.salesOrderId, lineIds, goodsDueBy: plan!.goodsDueBy } })
    const registerEntries = await openSafetyEntries(tools, rma, await tx.returnLine.findMany({ where: { returnId: id, removedAt: null }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } }))
    return { returnId: id, number: rma.number, siteId: rma.siteId, lineIds, warnings: plan!.warnings, registerEntries }
}

// ---- the RMA row, locked --------------------------------------------------------------------------------------------

/**
 * command()'s record guard by hand on an RMA: its row FOR UPDATE, in one of `states` (else 409 in words: a closed one
 * would refuse even a version bump), at the version the caller read.
 */
export async function lockReturn(tools: Pick<CommandTools, 'tx'>, returnId: string, expectedVersion: number | undefined, states: readonly ReturnStatus[], doing: string): Promise<RmaRow> {
  const [locked] = await tools.tx.$queryRaw<{ version: number; status: ReturnStatus; number: string }[]>`SELECT "version", "status"::text AS "status", "number" FROM "ReturnAuthorisation" WHERE "id" = ${returnId}::uuid FOR UPDATE`
  if (!locked) throw new NotFoundError('Return not found.')
  if (!states.includes(locked.status)) throw new InvalidStateError(`Return ${locked.number} is ${locked.status.toLowerCase()}: ${doing} only while it is ${states.map((state) => state.toLowerCase()).join(' or ')}.`, `In questo stato del reso ${locked.number} non si può più fare.`)
  if (expectedVersion !== undefined && locked.version !== expectedVersion) throw new StaleVersionError('ReturnAuthorisation', returnId, locked.version, expectedVersion)
  return (await readRma(tools.tx, returnId))!
}

/** Bumps the RMA's version (every change of it or its lines), with other columns when given. */
export async function touchReturn(tools: Pick<CommandTools, 'tx' | 'now'>, rma: Pick<RmaRow, 'id'>, data: Prisma.ReturnAuthorisationUncheckedUpdateInput = {}): Promise<RmaRow> {
  return tools.tx.returnAuthorisation.update({ where: { id: rma.id }, data: { ...data, updatedAt: tools.now, version: { increment: 1 } }, select: RMA_COLUMNS })
}

export async function recordOf(caller: CommandCaller, returnId: string): Promise<ReturnView> {
  const sight = returnSight(officeOf(caller))
  return caller.withClient(async (client) => {
    const rma = await readRma(client, returnId)
    if (!rma) throw new NotFoundError('Return not found.')
    const facts = await readRecordFacts(client, rma)
    // FR-1h (the brand wall): the lines' links to our garments as the person may see them (service/store wallLinks).
    const hidden = await hiddenLinksOf(client, sight, facts.lines)
    return returnView({ ...facts, lines: facts.lines.map((line) => ({ ...line, ...wallLinks(line, hidden) })) }, await companyDay(client, rma.companyId, serverClock.now()))
  })
}

/** GET /sales/returns/:returnId */
export async function getReturn(caller: CommandCaller, returnId: string): Promise<{ return: ReturnView }> {
  const { rma } = await officeReturn(caller, returnId)
  return { return: await recordOf(caller, rma.id) }
}

// ---- lines before the goods arrive ----------------------------------------------------------------------------------

export async function addLines(caller: CommandCaller, returnId: string, body: { readonly version: number; readonly lines: readonly NewLineBody[] }, idempotencyKey?: string): Promise<{ return: ReturnView; lineIds: string[] }> {
  const { context, rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  if (body.lines.length === 0) refuse([{ path: 'body/lines', ...inWords('Pick at least one line.', 'Scegli almeno una riga.') }], 'Nothing to add.', 'Non c’è niente da aggiungere.')
  const { result } = await command(caller, { name: 'returns.addLines', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const { tx } = tools
    const tenantId = tenantOf(tools)
    await lockSold(tx, tenantId, body.lines.map((line) => ({ invoiceLineId: line.invoiceLineId ?? null, salesOrderLineId: line.salesOrderLineId ?? null, size: blank(line.size) })))
    const rma = await lockReturn(tools, seen.id, body.version, BEFORE_GOODS, 'lines are added')
    const { planned, free, problems, aboveSold } = await planAddedRows(tools, rma, body.lines, returnSight(context))
    if (problems.length > 0) refuse(problems, 'These lines cannot be added.', 'Queste righe non si possono aggiungere.')
    if (aboveSold.length > 0) throw aboveSoldError(aboveSold)
    await lockSold(tx, tenantId, planned.map((line) => line.key))
    const lineIds = await writeAddedRows(tools, rma, planned, free, context.actorId)
    await rowRemakeInCommand(tools, rma.id, 'OFFICE') // s4 (review #17)
    await touchReturn(tools, rma)
    tools.emit({ type: 'return.lines_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, change: 'ADDED', lineIds, partyId: rma.partyId /* B-SA-004b */ } })
    const registerEntries = await openSafetyEntries(tools, rma, await tx.returnLine.findMany({ where: { id: { in: lineIds } }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } }))
    return { lineIds, registerEntries: registerEntries.length }
  })
  return { return: await recordOf(caller, seen.id), lineIds: result.lineIds }
}

/**
 * s4 (N28, N29; review #4): the rows a body adds to a return, checked: the limit counts the LIVE rows; a SOLD line may stand beside
 * another row of the same item (two garments, each with its own fault), never above what may come back; the very same row asked again
 * after it was taken out (its item, reason and note) says "put it back" (takenOutTwinWords), and what the factory took out the customer
 * does not ask again (the portal's `twinOutWords`); FREE rows have no twin. Shared by the office's add and the portal's (portal-returns/rows.ts).
 */
export async function planAddedRows(tools: Pick<CommandTools, 'tx' | 'now'>, rma: Pick<RmaRow, 'id' | 'companyId' | 'partyId'>, lines: readonly NewLineBody[], sight: Sight, twinOutWords?: (twinId: string) => string | null): Promise<{ planned: PlannedLine[]; free: PlannedFree[]; problems: Issue[]; aboveSold: Issue[] }> {
  const { tx, now } = tools
  const existing = await tx.returnLine.findMany({ where: { returnId: rma.id }, select: { id: true, seq: true, kind: true, invoiceLineId: true, salesOrderLineId: true, size: true, quantity: true, reasonCode: true, reasonNote: true, removedAt: true } })
  const live = existing.filter((line) => line.removedAt === null)
  if (live.length + lines.length > RETURN_LIMITS.lines) refuse([{ path: 'body/lines', ...inWords(`At most ${RETURN_LIMITS.lines} lines on one return.`, `Un reso ha al massimo ${RETURN_LIMITS.lines} righe.`) }], 'Too many lines.', 'Le righe sono troppe.')
  const policy = await policyOf(tx, rma.companyId)
  const rows = await returnableRows(tx, { companyId: rma.companyId, partyId: rma.partyId }, policy, now, sight) // FR-1h: a lot is filled only from a batch the person sees
  const already = new Map<string, number>()
  for (const line of live) if (line.kind === 'SOLD') already.set(soldKeyOf(line), (already.get(soldKeyOf(line)) ?? 0) + line.quantity)
  const { planned, free, problems, aboveSold } = await planLines(tx, rows, lines, 'body/lines', already)
  for (const line of planned) {
    const out = existing.filter((entry) => entry.kind === 'SOLD' && entry.removedAt !== null && soldKeyOf(entry) === soldKeyOf(line.key))
    const theirs = out.map((entry) => twinOutWords?.(entry.id)).find((words) => !!words)
    const again = out.find((entry) => entry.reasonCode === line.reasonCode && (entry.reasonNote ?? null) === line.reasonNote)
    if (theirs || again) problems.push({ path: `body/lines/${line.index}`, message: theirs ?? takenOutTwinWords(again!.seq).en })
  }
  return { planned, free, problems, aboveSold }
}

/**
 * s4: the checked rows written after the return's last seq (taken-out rows keep their seq: the next one counts them too), in the
 * body's order; each audited `returns.addLine` (byPartner from the portal). Answers the new rows' ids in the body's order.
 */
export async function writeAddedRows(tools: CommandTools, rma: Pick<RmaRow, 'id' | 'companyId' | 'siteId' | 'partyId'>, planned: readonly PlannedLine[], free: readonly PlannedFree[], actorId: string | null, who: { readonly byPartner?: boolean } = {}): Promise<string[]> {
  const { tx, now } = tools
  const seqs = await tx.returnLine.findMany({ where: { returnId: rma.id }, select: { seq: true } })
  let seq = Math.max(0, ...seqs.map((line) => line.seq))
  const lineIds: string[] = []
  for (const entry of inBodyOrder(planned, free)) {
    seq += 10
    const data = writeRowData(entry, rma, seq, now, actorId)
    await tx.returnLine.create({ data, select: { id: true } })
    lineIds.push(data.id!)
    tools.audit({ action: 'returns.addLine', recordType: 'ReturnLine', recordId: data.id!, companyId: rma.companyId, siteId: rma.siteId, after: { ...rowAudit(entry, seq), ...(who.byPartner ? { byPartner: true } : {}) } })
  }
  return lineIds
}

export interface LineChange {
  readonly version: number
  readonly quantity?: number | undefined
  readonly reasonCode?: string | undefined
  readonly reasonNote?: string | null | undefined
  readonly serial?: string | null | undefined
  readonly batchNumber?: string | null | undefined
  readonly description?: string | undefined
  /** s4 (N29): the customer's wish for the row (null: let us decide). */
  readonly wish?: RowWish | null | undefined
}

/** s4 (N28): a taken-out row changes no more until it is put back. */
export const takenOutWords = (seq: number): readonly [en: string, it: string] => [`Line ${seq} is taken out: put it back first.`, `La riga ${seq} è tolta: prima rimettila.`]

export async function changeLine(caller: CommandCaller, returnId: string, lineId: string, body: LineChange, idempotencyKey?: string): Promise<{ return: ReturnView }> {
  const { rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  await command(caller, { name: 'returns.changeLine', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const { tx } = tools
    const tenantId = tenantOf(tools)
    const current = isUuid(lineId) ? await tx.returnLine.findFirst({ where: { id: lineId, returnId: seen.id }, select: LINE_COLUMNS }) : null
    if (!current) throw new NotFoundError('Return line not found.')
    if (current.kind === 'SOLD') await lockSold(tx, tenantId, [{ invoiceLineId: current.invoiceLineId, salesOrderLineId: current.salesOrderLineId, size: current.size }])
    const rma = await lockReturn(tools, seen.id, body.version, BEFORE_GOODS, 'what comes back changes')
    await changeRowInCommand(tools, rma, current, body, { via: 'OFFICE' })
    await touchReturn(tools, rma)
    tools.emit({ type: 'return.lines_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, change: 'CHANGED', lineIds: [current.id], partyId: rma.partyId /* B-SA-004b */ } })
    return { lineId: current.id }
  })
  return { return: await recordOf(caller, seen.id) }
}

/**
 * A row changed inside the caller's command (the caller took lockSold of a SOLD row's sold line, then locked the RMA; it bumps the
 * RMA and says the event): pieces (a SOLD row never above what may come back; nothing caps a FREE row until it is linked), reason
 * and note, serial, batch, words, s4 (N29) the customer's wish. A taken-out row changes no more until it is put back. Audited
 * `returns.changeLine` before / after (byPartner from the portal); a reason changed opens the PPE register entry as at the insert;
 * a wish REMAKE asks the remake as an added row would (review #17).
 */
export async function changeRowInCommand(tools: CommandTools, rma: Pick<RmaRow, 'id' | 'number' | 'companyId' | 'siteId' | 'partyId' | 'requestedAt'>, current: LineRow, body: Omit<LineChange, 'version'>, who: { readonly via: 'OFFICE' | 'PORTAL'; readonly byPartner?: boolean | undefined }): Promise<LineRow> {
  const { tx, now } = tools
  if (current.removedAt !== null) throw new InvalidStateError(...takenOutWords(current.seq))
  const problems: Issue[] = []
  const reasonCode = body.reasonCode ?? current.reasonCode
  const reasonNote = body.reasonNote === undefined ? current.reasonNote : blank(body.reasonNote)
  if (body.reasonCode !== undefined || body.reasonNote !== undefined) {
    const reason = await reasonFor(tx, RETURN_REASON_LIST, reasonCode)
    if (!reason || (!reason.active && reasonCode !== current.reasonCode)) problems.push({ path: 'body/reasonCode', ...inWords('Pick an active reason of the return list.', 'Scegli un motivo attivo dall’elenco dei resi.') })
    else if (reason.needsDetail && !reasonNote) problems.push({ path: 'body/reasonNote', ...inWords(`${reason.labelEn} needs a note: say what is wrong.`, `“${reason.labelIt}” chiede una nota: scrivi che cosa non va.`) })
  }
  if (body.quantity !== undefined && (!Number.isInteger(body.quantity) || body.quantity < 1)) problems.push({ path: 'body/quantity', ...inWords('One piece or more.', 'Un pezzo o più.') })
  if (body.description !== undefined && (body.description.trim() === '' || tooLong(body.description, RETURN_LIMITS.description))) problems.push({ path: 'body/description', ...inWords(`Say what comes back (at most ${RETURN_LIMITS.description} characters).`, `Scrivi che cosa torna (al massimo ${RETURN_LIMITS.description} caratteri).`) })
  if (tooLong(body.reasonNote, RETURN_LIMITS.reasonNote)) problems.push({ path: 'body/reasonNote', ...inWords(`At most ${RETURN_LIMITS.reasonNote} characters.`, `Al massimo ${RETURN_LIMITS.reasonNote} caratteri.`) })
  if (tooLong(body.serial, RETURN_LIMITS.serial)) problems.push({ path: 'body/serial', ...inWords(`At most ${RETURN_LIMITS.serial} characters.`, `Al massimo ${RETURN_LIMITS.serial} caratteri.`) })
  if (tooLong(body.batchNumber, RETURN_LIMITS.batchNumber)) problems.push({ path: 'body/batchNumber', ...inWords(`At most ${RETURN_LIMITS.batchNumber} characters.`, `Al massimo ${RETURN_LIMITS.batchNumber} caratteri.`) })
  // B-W2b-284: a serial of a sample made for no order line was never sold.
  if (body.serial !== undefined) problems.push(...(await sampleSerialProblems(tx, [{ serial: body.serial, path: 'body/serial' }])))
  if (problems.length > 0) refuse(problems, 'The line cannot be changed like this.', 'La riga non si può cambiare così.')
  // s4: a FREE row names nothing sold: nothing caps its pieces until it is linked (./link.ts checks them then).
  if (body.quantity !== undefined && body.quantity !== current.quantity && current.kind === 'SOLD') {
    const policy = await policyOf(tx, rma.companyId)
    const rows = await returnableRows(tx, { companyId: rma.companyId, partyId: rma.partyId, exceptLineIds: [current.id] }, policy, now, SYSTEM_SIGHT) // the pieces alone
    const row = rows.find((entry) => soldKeyOf(entry) === soldKeyOf({ invoiceLineId: current.invoiceLineId, salesOrderLineId: current.salesOrderLineId, size: current.size }))
    const words = row ? aboveSoldWords(body.quantity, row) : said('Nothing of it can come back any more.', 'Di questo non può più tornare niente.')
    if (words) throw aboveSoldError([{ path: 'body/quantity', message: words }])
  }
  const after = await tx.returnLine.update({
    where: { id: current.id },
    data: {
      ...(body.quantity !== undefined ? { quantity: body.quantity } : {}),
      reasonCode,
      reasonNote,
      ...(body.serial !== undefined ? { serial: blank(body.serial) } : {}),
      ...(body.batchNumber !== undefined ? { batchNumber: blank(body.batchNumber) } : {}),
      ...(body.description !== undefined ? { description: body.description.trim() } : {}),
      ...(body.wish !== undefined ? { outcomeWanted: body.wish } : {}),
      updatedAt: now,
      version: { increment: 1 },
    },
    select: LINE_COLUMNS,
  })
  if (body.wish === 'REMAKE') await rowRemakeInCommand(tools, rma.id, who.via) // s4 (review #17)
  tools.audit({ action: 'returns.changeLine', recordType: 'ReturnLine', recordId: current.id, companyId: rma.companyId, siteId: rma.siteId, before: lineAudit(current), after: { ...lineAudit(after), ...(who.byPartner ? { byPartner: true } : {}) } })
  if (body.reasonCode !== undefined) await openSafetyEntries(tools, rma, [after])
  return after
}

// ---- s4 (N28): a row taken out and put back (never deleted) -----------------------------------------------------------

/** Who takes a row out or puts it back: the office user, or the portal person (its audits say byPartner). */
export interface RowWho {
  readonly actorId: string
  readonly byPartner?: boolean | undefined
}

/**
 * A row taken out inside the caller's command (the RMA locked by the caller, in a state that takes it): never deleted — when,
 * by whom and why (the reason, at most 500, may be left out) are kept and it can be put back. Refused in words: the last live
 * row (`lastRowWords`: cancel instead), a row with pieces received, decided or credited without the goods, or waiting for a yes
 * to be credited without the goods (review #11). Its amounts in force are withdrawn first with the fixed words (report-A 2;
 * amounts-store.ts withdrawInCommand, act ROW_TAKEN_OUT): the guard refuses a taken-out row with an amount in force.
 */
export async function takeOutInCommand(tools: CommandTools, rma: Pick<RmaRow, 'id' | 'companyId' | 'siteId' | 'partyId'>, lineId: string, reason: string | null, who: RowWho & { readonly lastRowWords: string }): Promise<LineRow> {
  const { tx, now } = tools
  const lines = await readLines(tx, rma.id, { removed: true })
  const current = lines.find((line) => line.id === lineId)
  if (!current) throw new NotFoundError('Return line not found.')
  if (current.removedAt !== null) throw new InvalidStateError(`Line ${current.seq} is taken out already.`, `La riga ${current.seq} è già tolta.`)
  if (!lines.some((line) => line.removedAt === null && line.id !== current.id)) throw new InvalidStateError(who.lastRowWords)
  if (current.disposition !== null) throw new InvalidStateError(`Line ${current.seq} is decided already: it stays on the return.`, `La riga ${current.seq} è già decisa: resta nel reso.`)
  if (current.receivedQuantity > 0) throw new InvalidStateError(`Pieces of line ${current.seq} arrived: it stays on the return.`, `Dei pezzi della riga ${current.seq} sono arrivati: resta nel reso.`)
  if (current.creditWithoutReturn) throw new InvalidStateError(`Line ${current.seq} was credited without the goods: it stays on the return.`, `La riga ${current.seq} è stata accreditata senza la merce: resta nel reso.`)
  const waiting = await tx.approvalTask.findFirst({ where: { kind: 'CREDIT_WITHOUT_RETURN', recordType: 'ReturnLine', recordId: current.id, status: 'PENDING' }, select: { id: true } })
  if (waiting) throw new InvalidStateError(`Line ${current.seq} waits for a yes to be credited without the goods: it is not taken out while it waits.`, `La riga ${current.seq} aspetta un sì per l’accredito senza la merce: mentre aspetta non si toglie.`)
  if (reason !== null && reason.length > TAKE_OUT_REASON_MAX) refuse([{ path: 'body/reason', ...inWords(`At most ${TAKE_OUT_REASON_MAX} characters.`, `Al massimo ${TAKE_OUT_REASON_MAX} caratteri.`) }], 'The line cannot be taken out like this.', 'La riga non si può togliere così.')
  await withdrawInCommand(tools, rma, current.id, { act: 'ROW_TAKEN_OUT', byPartner: who.byPartner })
  const after = await tx.returnLine.update({ where: { id: current.id }, data: { removedAt: now, removedById: who.actorId, removeReason: reason, updatedAt: now, version: { increment: 1 } }, select: LINE_COLUMNS })
  tools.audit({
    action: 'returns.removeLine',
    recordType: 'ReturnLine',
    recordId: current.id,
    companyId: rma.companyId,
    siteId: rma.siteId,
    before: lineAudit(current),
    after: { seq: current.seq, removedAt: toUtcIso(now), ...(who.byPartner ? { byPartner: true } : {}) },
    ...(reason ? { reason } : {}),
  })
  return after
}

/** The longest reason a row is taken out with (the guard's 1–500). */
export const TAKE_OUT_REASON_MAX = 500

/**
 * A taken-out row put back inside the caller's command (review #12: the caller took lockSold of what a SOLD row names FIRST,
 * then locked the RMA): the guard's sums run again, so a SOLD row is refused in words above what may still come back (another row
 * of the same item counts like any other); the limit counts it. Its PPE register entry opens again as at the insert (openSafetyEntries), and a
 * REMAKE wish asks the remake as an added row would (review #17).
 */
export async function putBackInCommand(tools: CommandTools, rma: Pick<RmaRow, 'id' | 'number' | 'companyId' | 'siteId' | 'partyId' | 'requestedAt'>, current: LineRow, who: RowWho & { readonly via: 'OFFICE' | 'PORTAL' }): Promise<LineRow> {
  const { tx, now } = tools
  if (current.removedAt === null) throw new InvalidStateError(`Line ${current.seq} is not taken out.`, `La riga ${current.seq} non è tolta.`)
  const lines = await readLines(tx, rma.id)
  if (lines.length + 1 > RETURN_LIMITS.lines) refuse([{ path: 'lineId', ...inWords(`At most ${RETURN_LIMITS.lines} lines on one return.`, `Un reso ha al massimo ${RETURN_LIMITS.lines} righe.`) }], 'Too many lines.', 'Le righe sono troppe.')
  if (current.kind === 'SOLD') {
    const key = soldKeyOf({ invoiceLineId: current.invoiceLineId, salesOrderLineId: current.salesOrderLineId, size: current.size })
    const policy = await policyOf(tx, rma.companyId)
    const rows = await returnableRows(tx, { companyId: rma.companyId, partyId: rma.partyId, exceptLineIds: [current.id] }, policy, now, SYSTEM_SIGHT) // the pieces alone
    const row = rows.find((entry) => soldKeyOf(entry) === key)
    const words = row ? aboveSoldWords(current.quantity, row) : said('Nothing of it can come back any more.', 'Di questo non può più tornare niente.')
    if (words) throw aboveSoldError([{ path: 'lineId', message: words }])
  }
  const after = await tx.returnLine.update({ where: { id: current.id }, data: { removedAt: null, removedById: null, removeReason: null, updatedAt: now, version: { increment: 1 } }, select: LINE_COLUMNS })
  tools.audit({ action: 'returns.putBackLine', recordType: 'ReturnLine', recordId: current.id, companyId: rma.companyId, siteId: rma.siteId, before: { seq: current.seq, removedAt: current.removedAt ? toUtcIso(current.removedAt) : null }, after: { ...lineAudit(after), ...(who.byPartner ? { byPartner: true } : {}) } })
  await openSafetyEntries(tools, rma, [after])
  if (after.outcomeWanted === 'REMAKE') await rowRemakeInCommand(tools, rma.id, who.via)
  return after
}

/** DELETE /sales/returns/:returnId/lines/:lineId?version=&reason=: s4 (N28) the line is TAKEN OUT (never deleted). */
export async function removeLine(caller: CommandCaller, returnId: string, lineId: string, body: { readonly version: number; readonly reason?: string | null | undefined }, idempotencyKey?: string): Promise<{ return: ReturnView }> {
  const { context, rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  await command(caller, { name: 'returns.removeLine', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const rma = await lockReturn(tools, seen.id, body.version, BEFORE_GOODS, 'lines are taken out')
    const current = await takeOutInCommand(tools, rma, lineId, blank(body.reason), { actorId: context.actorId, lastRowWords: LAST_LIVE_ROW_WORDS.en })
    await touchReturn(tools, rma)
    tools.emit({ type: 'return.lines_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, change: 'REMOVED', lineIds: [current.id], partyId: rma.partyId /* B-SA-004b */ } })
    return { lineId: current.id }
  })
  return { return: await recordOf(caller, seen.id) }
}

/** POST /sales/returns/:returnId/lines/:lineId/put-back: s4 (N28) a taken-out line back on the return (before the goods). */
export async function putBackLine(caller: CommandCaller, returnId: string, lineId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<{ return: ReturnView }> {
  const { context, rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  await command(caller, { name: 'returns.putBackLine', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const { tx } = tools
    const current = isUuid(lineId) ? await tx.returnLine.findFirst({ where: { id: lineId, returnId: seen.id }, select: LINE_COLUMNS }) : null
    if (!current) throw new NotFoundError('Return line not found.')
    // review #12: the advisory locks of what it names first (the sums read below hold until the commit), then the RMA.
    if (current.kind === 'SOLD') await lockSold(tx, tenantOf(tools), [{ invoiceLineId: current.invoiceLineId, salesOrderLineId: current.salesOrderLineId, size: current.size }])
    const rma = await lockReturn(tools, seen.id, body.version, BEFORE_GOODS, 'lines are put back')
    const locked = await tx.returnLine.findUniqueOrThrow({ where: { id: current.id }, select: LINE_COLUMNS })
    await putBackInCommand(tools, rma, locked, { actorId: context.actorId, via: 'OFFICE' })
    await touchReturn(tools, rma)
    tools.emit({ type: 'return.lines_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, change: 'PUT_BACK', lineIds: [current.id], partyId: rma.partyId } })
    return { lineId: current.id }
  })
  return { return: await recordOf(caller, seen.id) }
}

// ---- the header -----------------------------------------------------------------------------------------------------

export interface HeaderChange {
  readonly version: number
  readonly customerRef?: string | null | undefined
  readonly contactId?: string | null | undefined
  readonly ownerId?: string | null | undefined
  readonly internalNote?: string | null | undefined
  readonly goodsDueBy?: BusinessDate | null | undefined
}

export async function changeHeader(caller: CommandCaller, returnId: string, body: HeaderChange, idempotencyKey?: string): Promise<{ return: ReturnView }> {
  const { rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  await command(caller, { name: 'returns.changeHeader', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const rma = await lockReturn(tools, seen.id, body.version, OPEN_RETURN_STATUSES, 'it changes')
    const problems: Issue[] = []
    if (tooLong(body.customerRef, RETURN_LIMITS.customerRef)) problems.push({ path: 'body/customerRef', ...inWords(`At most ${RETURN_LIMITS.customerRef} characters.`, `Al massimo ${RETURN_LIMITS.customerRef} caratteri.`) })
    if (tooLong(body.internalNote, RETURN_LIMITS.internalNote)) problems.push({ path: 'body/internalNote', ...inWords(`At most ${RETURN_LIMITS.internalNote} characters.`, `Al massimo ${RETURN_LIMITS.internalNote} caratteri.`) })
    if (body.goodsDueBy !== undefined) {
      if (!BEFORE_GOODS.includes(rma.status as ReturnStatus)) problems.push({ path: 'body/goodsDueBy', ...inWords('The goods arrived: the deadline no longer changes.', 'La merce è arrivata: il termine non cambia più.') })
      else if (body.goodsDueBy !== null && body.goodsDueBy < (await companyDay(tx, rma.companyId, now))) problems.push({ path: 'body/goodsDueBy', ...inWords('The deadline for the goods is today or later.', 'Il termine per la merce è oggi o più avanti.') })
    }
    if (body.contactId) {
      const contact = isUuid(body.contactId) ? await tx.partyContact.findUnique({ where: { id: body.contactId }, select: { partyId: true, status: true } }) : null
      if (!contact || contact.partyId !== rma.partyId || contact.status !== 'ACTIVE') problems.push({ path: 'body/contactId', ...inWords('An active contact of this customer.', 'Un contatto attivo di questo cliente.') })
    }
    if (body.ownerId) {
      const owner = isUuid(body.ownerId) ? await tx.user.findUnique({ where: { id: body.ownerId }, select: { status: true } }) : null
      if (!owner || owner.status !== 'ACTIVE') problems.push({ path: 'body/ownerId', ...inWords('An active person of the office.', 'Una persona attiva dell’ufficio.') })
    }
    if (problems.length > 0) refuse(problems, 'The return cannot be changed like this.', 'Il reso non si può cambiare così.')
    const data: Prisma.ReturnAuthorisationUncheckedUpdateInput = {}
    const fields: string[] = []
    const set = (field: 'customerRef' | 'contactId' | 'ownerId' | 'internalNote', value: string | null | undefined) => {
      if (value === undefined) return
      const next = field === 'customerRef' || field === 'internalNote' ? blank(value) : value
      if (next === rma[field]) return
      data[field] = next
      fields.push(field)
    }
    set('customerRef', body.customerRef)
    set('contactId', body.contactId)
    set('ownerId', body.ownerId)
    set('internalNote', body.internalNote)
    if (body.goodsDueBy !== undefined && body.goodsDueBy !== (rma.goodsDueBy ? dayOf(rma.goodsDueBy) : null)) {
      data.goodsDueBy = body.goodsDueBy === null ? null : asDay(body.goodsDueBy)
      fields.push('goodsDueBy')
    }
    const after = await touchReturn(tools, rma, data)
    const pick = (row: RmaRow) => Object.fromEntries(fields.map((field) => [field, field === 'goodsDueBy' ? (row.goodsDueBy ? dayOf(row.goodsDueBy) : null) : row[field as keyof RmaRow]]))
    tools.audit({ recordType: 'ReturnAuthorisation', recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, before: pick(rma), after: pick(after) })
    if (fields.length > 0) tools.emit({ type: 'return.changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, fields, partyId: rma.partyId /* B-SA-004b */ } })
    return { fields }
  })
  return { return: await recordOf(caller, seen.id) }
}

// ---- cancel and close -----------------------------------------------------------------------------------------------

function reasonOf(value: string | undefined, what: string): string {
  const reason = (value ?? '').trim()
  if (reason === '' || reason.length > RETURN_LIMITS.statusReason) refuse([{ path: 'body/reason', ...inWords(`Say why the return is ${what} (at most ${RETURN_LIMITS.statusReason} characters).`, `Scrivi il perché (al massimo ${RETURN_LIMITS.statusReason} caratteri).`) }], 'A reason is needed.', 'Serve un motivo.')
  return reason
}

export async function cancelReturn(caller: CommandCaller, returnId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string): Promise<{ return: ReturnView }> {
  const { rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  const reason = reasonOf(body.reason, 'cancelled')
  await command(caller, { name: 'returns.cancel', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    if (seen.status === 'REQUESTED') throw new InvalidStateError(`Return ${seen.number} waits for your answer: say no with Reject, the customer reads why.`, `Il reso ${seen.number} aspetta la tua risposta: di’ di no con Rifiuta, il cliente legge il perché.`)
    const rma = await lockReturn(tools, seen.id, body.version, ['AUTHORISED'], 'it is cancelled (the goods arrived: close it instead)')
    await touchReturn(tools, rma, { status: 'CANCELLED', closedAt: tools.now, statusReason: reason })
    tools.audit({ recordType: 'ReturnAuthorisation', recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, before: { status: rma.status }, after: { status: 'CANCELLED', closedAt: toUtcIso(tools.now) }, reason })
    tools.emit({ type: 'return.status_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, from: rma.status as ReturnStatus, to: 'CANCELLED', partyId: rma.partyId /* B-SA-004b */ } })
    return { status: 'CANCELLED' }
  })
  return { return: await recordOf(caller, seen.id) }
}

export async function closeReturn(caller: CommandCaller, returnId: string, body: { readonly version: number; readonly reason: string }, idempotencyKey?: string): Promise<{ return: ReturnView; warnings: Issue[] }> {
  const { rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  const reason = reasonOf(body.reason, 'closed')
  const { result } = await command(caller, { name: 'returns.close', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const { tx } = tools
    const rma = await lockReturn(tools, seen.id, body.version, ['AUTHORISED', 'RECEIVED', 'INSPECTED'], 'it is closed')
    const lines = await tx.returnLine.findMany({ where: { returnId: rma.id, removedAt: null /* s4 (N28) */ }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } })
    const undecided = lines.filter((line) => line.receivedQuantity > 0 && line.disposition === null)
    if (undecided.length > 0) throw new InvalidStateError(`Decide every received line first (line${undecided.length === 1 ? '' : 's'} ${undecided.map((line) => line.seq).join(', ')}).`, `Prima decidi ogni riga ricevuta (${undecided.length === 1 ? 'riga' : 'righe'} ${undecided.map((line) => line.seq).join(', ')}).`)
    // B-W2b-16: the same warnings the record shows before the click (factory-domain closeWarningsOf), now also the
    // lines decided Repair without a repair order for every garment received.
    const liveDdt = (await tx.ddt.count({ where: { sourceType: 'ReturnAuthorisation', sourceId: rma.id, cancellations: { none: {} } } })) > 0
    const warnings: Issue[] = closeWarningsFor(lines, await liveRepairsByLine(tx, lines.map((line) => line.id)), liveDdt).map((warning) => ({ path: warning.path, message: warning.message }))
    await touchReturn(tools, rma, { status: 'CLOSED', closedAt: tools.now, statusReason: reason })
    tools.audit({ recordType: 'ReturnAuthorisation', recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, before: { status: rma.status }, after: { status: 'CLOSED', closedAt: toUtcIso(tools.now), received: lines.reduce((sum, line) => sum + line.receivedQuantity, 0) }, reason })
    tools.emit({ type: 'return.status_changed', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, from: rma.status as ReturnStatus, to: 'CLOSED', partyId: rma.partyId /* B-SA-004b */ } })
    return { warnings }
  })
  return { return: await recordOf(caller, seen.id), warnings: result.warnings }
}

