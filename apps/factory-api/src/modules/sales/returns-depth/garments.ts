import { inWords, DomainError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { SALES_RETURNS_MANAGE, SALES_RETURNS_RECEIVE, SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import { OPEN_RETURN_STATUSES, RECEIVING_STATUSES } from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { asTenantSystem } from '../../production/bundles/codes'
import { dockReturn, dockSight, officeReturn, returnSight } from '../returns/access'
import { lockReturn, touchReturn } from '../returns/rma'
import { FLOOR_LINE_COLUMNS, LINE_RECORD, lineKeyOf, soldFactsOf, type FloorLineRow, type Reader } from '../returns/store'
import { garmentFor, hiddenFor, hiddenIssue, hiddenLinksOf, hiddenSaid, NOT_ITS_BATCH, OWNER_WORK_ORDER, ownersOf, serialLabel, wallLinks, workOrderOwners, type GarmentHidden, type Sight } from '../service/store'

/**
 * Serial, size and lot on every return line (B-W2b-341; SAL-336 "batch traceability exists through the work order"; design
 * rma.lines "Serial or lot", floor.returnsin "Scan each garment's serial or batch label to match a line"): the garment of
 * ours a line takes back, from what shipped. A line's lot is the batch of the work order that made the garments shipped on
 * its order line and size (ReturnLine.garmentBatch → WorkOrder.batchNumber); its serial a GarmentSerial that shipped on
 * them (garmentSerial; a serial names one garment, so only a one-piece line takes one). The size is the line's own (W2a).
 * W2a's typed `serial` / `batchNumber` stay as the customer or the dock read them.
 *
 *   GET  …/:returnId/lines/:lineId/garments  (sales.returns.view) the batches and serials that shipped on the line's order
 *                                            line and size to this customer; the one to name when only one shipped
 *   PUT  …/:returnId/lines/:lineId/garment   (sales.returns.manage) the serial and lot named (or cleared) while the RMA is
 *                                            open: a serial that shipped on the line, its own batch
 *   POST …/:returnId/garments/fill           (sales.returns.manage) every line without a lot gets it where only one batch
 *                                            shipped on it (and its serial where one garment came of one serial)
 *   POST …/:returnId/garments/scan           (sales.returns.receive: office, and the dock at its own site) a garment's
 *                                            serial label scanned: its line gets the lot (and the serial, a one-piece line)
 */

export interface Shipped {
  readonly batches: { readonly batchNumber: string; readonly workOrderId: string; readonly pieces: number }[]
  readonly serials: { readonly serial: string; readonly batchNumber: string | null; readonly status: string }[]
}

type LineKey = Pick<FloorLineRow, 'salesOrderLineId' | 'invoiceLineId' | 'size'>

/** The order line and size a line takes back (an invoice line's own when it names no order line). */
async function orderLineOf(db: Reader, line: LineKey): Promise<{ orderLineId: string; size: string | null } | null> {
  if (line.salesOrderLineId) return { orderLineId: line.salesOrderLineId, size: line.size }
  if (!line.invoiceLineId) return null
  const billed = await db.invoiceLine.findUnique({ where: { id: line.invoiceLineId }, select: { salesOrderLineId: true, size: true } })
  return billed?.salesOrderLineId ? { orderLineId: billed.salesOrderLineId, size: billed.size } : null
}

/**
 * What shipped, as it is (`all`: a named serial and lot are checked against it) and as the person may see it (`seen`: what is shown,
 * suggested and filled). FR-1h (the brand wall, as review S-R1 for the cases): a batch whose work order the person does not reach
 * is left out with its work order; a garment of a work order of no customer that left for the person's customer is shown as that
 * customer's (service/store garmentFor), without its batch; a garment the person does not reach at all is left out (`hidden`: why,
 * by serial).
 */
export interface ShippedFor {
  readonly all: Shipped
  readonly seen: Shipped
  readonly hidden: ReadonlyMap<string, GarmentHidden>
}

const NOTHING_SHIPPED: ShippedFor = Object.freeze({ all: { batches: [], serials: [] }, seen: { batches: [], serials: [] }, hidden: new Map() })

/** What shipped of a line's order line and size to the customer: the batches with their pieces, the serials. */
export async function shippedOf(db: Reader, rma: { readonly companyId: string; readonly partyId: string }, line: LineKey, sight: Sight): Promise<ShippedFor> {
  const sold = await orderLineOf(db, line)
  if (!sold) return NOTHING_SHIPPED
  const rows = await db.shipmentLine.findMany({
    where: { salesOrderLineId: sold.orderLineId, partyId: rma.partyId, ...(sold.size ? { size: sold.size } : {}), shipment: { companyId: rma.companyId, status: { in: ['SHIPPED', 'DELIVERED'] } } },
    select: { id: true, workOrderId: true, quantity: true },
  })
  if (rows.length === 0) return NOTHING_SHIPPED
  const serials = await db.garmentSerial.findMany({
    where: { shipmentLineId: { in: rows.map((row) => row.id) } },
    // FR-1h: whom each garment is of (its cell's customer, the shipment it left on), for the person's sight.
    select: { serial: true, workOrderId: true, status: true, workOrderSize: { select: { partyId: true } }, shipmentLine: { select: { shipment: { select: { companyId: true, partyId: true, status: true } } } } },
    orderBy: [{ serial: 'asc' }],
  })
  const orders = await db.workOrder.findMany({ where: { id: { in: [...new Set([...rows, ...serials].map((row) => row.workOrderId))] } }, select: { id: true, batchNumber: true, ...OWNER_WORK_ORDER } })
  const orderOf = new Map(orders.map((order) => [order.id, order]))
  const pieces = new Map<string, number>()
  for (const row of rows) pieces.set(row.workOrderId, (pieces.get(row.workOrderId) ?? 0) + row.quantity)
  const batches = [...pieces.entries()]
    .flatMap(([workOrderId, count]) => {
      const order = orderOf.get(workOrderId)
      return order?.batchNumber ? [{ entry: { batchNumber: order.batchNumber, workOrderId, pieces: count }, order }] : []
    })
    .sort((a, b) => a.entry.batchNumber.localeCompare(b.entry.batchNumber))
  const all: Shipped = { batches: batches.map(({ entry }) => entry), serials: serials.map((row) => ({ serial: row.serial, batchNumber: orderOf.get(row.workOrderId)?.batchNumber ?? null, status: row.status })) }
  const seenSerials: Shipped['serials'][number][] = []
  const hidden = new Map<string, GarmentHidden>()
  for (const row of serials) {
    const order = orderOf.get(row.workOrderId)
    if (!order) {
      hidden.set(row.serial, 'OTHER_CUSTOMER') // its work order not read: nothing of it is shown (fail closed)
      continue
    }
    const seen = garmentFor(sight, { owners: ownersOf({ workOrderSize: { partyId: row.workOrderSize.partyId, workOrder: order }, shipmentLine: row.shipmentLine }), batchNumber: order.batchNumber, workOrderNumber: null })
    if (seen.garment) seenSerials.push({ serial: row.serial, batchNumber: seen.garment.batchNumber, status: row.status })
    else hidden.set(row.serial, seen.hidden ?? 'OTHER_CUSTOMER')
  }
  return { all, seen: { batches: batches.filter(({ order }) => hiddenFor(sight, workOrderOwners(order)) === null).map(({ entry }) => entry), serials: seenSerials }, hidden }
}

/**
 * The serial and lot to name when the shipment says it alone (one batch; one serial for a one-piece line). FR-1h: only from what the
 * person sees, and only when nothing that shipped is left out for them (the one they see may not be the line's).
 */
export function suggestedOf(shipped: ShippedFor, quantity: number): { garmentBatch: string | null; garmentSerial: string | null } {
  const { all, seen } = shipped
  const serial = quantity === 1 && seen.serials.length === 1 && all.serials.length === 1 ? seen.serials[0]! : null
  const batch = seen.batches.length === 1 && all.batches.length === 1 ? seen.batches[0]!.batchNumber : null
  return { garmentBatch: serial?.batchNumber ?? batch, garmentSerial: serial?.serial ?? null }
}

async function lineOf(db: Reader, returnId: string, lineId: string): Promise<FloorLineRow> {
  // s4 (N28, review #11): a taken-out row names no garment (it is not at the dock).
  const line = isUuid(lineId) ? await db.returnLine.findFirst({ where: { id: lineId, returnId, removedAt: null }, select: FLOOR_LINE_COLUMNS }) : null
  if (!line) throw new NotFoundError('Return line not found.')
  return line
}

/** GET /sales/returns/:returnId/lines/:lineId/garments */
export async function lineGarments(caller: CommandCaller, returnId: string, lineId: string) {
  const { context, rma } = await officeReturn(caller, returnId, SALES_RETURNS_VIEW)
  const sight = returnSight(context) // FR-1h
  return caller.withClient(async (client) => {
    const line = await lineOf(client, rma.id, lineId)
    const shipped = await shippedOf(client, rma, line, sight)
    const links = wallLinks(line, await hiddenLinksOf(client, sight, [line]))
    return {
      line: { id: line.id, seq: line.seq, size: line.size, quantity: line.quantity, serial: line.serial, batchNumber: links.batchNumber, garmentSerial: links.garmentSerial, garmentBatch: links.garmentBatch },
      shipped: shipped.seen,
      suggested: suggestedOf(shipped, line.quantity),
    }
  })
}

/** FR-1h: the garment and lot named on a line as the person may see them (a serial or batch of ours they do not reach left out). */
async function seenLinks<L extends { readonly garmentSerial: string | null; readonly garmentBatch: string | null }>(db: Reader, sight: Sight, links: readonly L[]): Promise<L[]> {
  const hidden = await hiddenLinksOf(db, sight, links)
  return links.map((link) => {
    const walled = wallLinks({ ...link, batchNumber: null }, hidden)
    return { ...link, garmentSerial: walled.garmentSerial, garmentBatch: walled.garmentBatch }
  })
}

/**
 * The problems of naming `serial` and `batch` on a line, from what shipped (each at its field). FR-1h (as review S-R2's label check):
 * checked against what really shipped, worded with what the person sees: a serial they do not reach gets the neutral words; a serial
 * whose batch is hidden from them and is not the batch named gets words that name neither batch; a list of what shipped is given
 * only when nothing in it is left out for them.
 */
export function garmentProblems(line: Pick<FloorLineRow, 'seq' | 'quantity'>, shipped: ShippedFor, serial: string | null, batch: string | null): Issue[] {
  const { all, seen } = shipped
  const problems: Issue[] = []
  const found = serial ? all.serials.find((entry) => entry.serial === serial) : undefined
  const hidden = serial ? shipped.hidden.get(serial) : undefined
  if (serial) {
    if (!found) problems.push({ path: 'body/garmentSerial', ...inWords(`Serial ${serial} did not ship to this customer on line ${line.seq}'s order line and size.`, `Il capo ${serial} non è stato spedito a questo cliente con la riga d’ordine e la taglia della riga ${line.seq}.`) })
    else if (hidden) problems.push(hiddenIssue('body/garmentSerial', hidden, serialLabel(serial)))
    else if (line.quantity !== 1) problems.push({ path: 'body/garmentSerial', ...inWords(`A serial names one garment: line ${line.seq} takes back ${line.quantity} pieces. Name its lot.`, `Un numero di serie è di un capo solo, e la riga ${line.seq} ne fa tornare ${line.quantity}: indica il lotto.`) })
  }
  if (batch) {
    const whole = seen.batches.length === all.batches.length
    if (!all.batches.some((entry) => entry.batchNumber === batch)) problems.push({ path: 'body/garmentBatch', ...inWords(`Batch ${batch} did not ship to this customer on line ${line.seq}'s order line and size${whole && seen.batches.length > 0 ? ` (shipped: ${seen.batches.map((entry) => entry.batchNumber).join(', ')})` : ''}.`, `Il lotto ${batch} non è stato spedito a questo cliente con la riga d’ordine e la taglia della riga ${line.seq}${whole && seen.batches.length > 0 ? ` (spediti: ${seen.batches.map((entry) => entry.batchNumber).join(', ')})` : ''}.`) })
    else if (found && !hidden && found.batchNumber !== batch) {
      const shown = seen.serials.find((entry) => entry.serial === serial)
      problems.push({ path: 'body/garmentBatch', ...(shown && shown.batchNumber === found.batchNumber ? inWords(`Serial ${serial} is of batch ${found.batchNumber ?? '(none)'}, not of batch ${batch}.`, `Il capo ${serial} è ${found.batchNumber ? `del lotto ${found.batchNumber}` : 'senza lotto'}, non del lotto ${batch}.`) : inWords(NOT_ITS_BATCH.en, NOT_ITS_BATCH.it)) })
    }
  }
  return problems
}

async function writeGarment(tools: CommandTools, rma: { readonly id: string; readonly companyId: string; readonly siteId: string }, line: FloorLineRow, next: { garmentSerial: string | null; garmentBatch: string | null }, via: 'OFFICE' | 'DOCK'): Promise<boolean> {
  if (next.garmentSerial === line.garmentSerial && next.garmentBatch === line.garmentBatch) return false
  await tools.tx.returnLine.update({ where: { id: line.id }, data: { garmentSerial: next.garmentSerial, garmentBatch: next.garmentBatch, updatedAt: tools.now, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: via === 'DOCK' ? 'returnsDepth.scanGarment' : 'returnsDepth.nameGarment', recordType: LINE_RECORD, recordId: line.id, companyId: rma.companyId, siteId: rma.siteId, before: { garmentSerial: line.garmentSerial, garmentBatch: line.garmentBatch }, after: next })
  return true
}

/** PUT /sales/returns/:returnId/lines/:lineId/garment */
export async function nameGarment(caller: CommandCaller, returnId: string, lineId: string, body: { readonly version: number; readonly garmentSerial?: string | null | undefined; readonly garmentBatch?: string | null | undefined }, idempotencyKey?: string) {
  const { context, rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  const sight = returnSight(context) // FR-1h
  const { result } = await command(caller, { name: 'returnsDepth.nameGarment', idempotencyKey, input: { returnId, lineId, ...body } }, async (tools) => {
    const rma = await lockReturn(tools, seen.id, body.version, OPEN_RETURN_STATUSES, 'the garment of a line is named')
    const line = await lineOf(tools.tx, rma.id, lineId)
    const shipped = await shippedOf(tools.tx, rma, line, sight)
    const serial = body.garmentSerial === undefined ? line.garmentSerial : body.garmentSerial?.trim() || null
    const named = serial ? shipped.seen.serials.find((entry) => entry.serial === serial) : undefined
    const real = serial ? shipped.all.serials.find((entry) => entry.serial === serial) : undefined
    // The serial's own batch when the lot is not named with it. FR-1h: a batch the person may not see is never filled from the
    // serial; the line keeps the lot it has only when it is the serial's own (the database refuses a pair that does not agree).
    const ownBatch = (): string | null => {
      if (!named) return line.garmentBatch
      if (named.batchNumber !== null || !real?.batchNumber) return named.batchNumber
      return line.garmentBatch === real.batchNumber ? line.garmentBatch : null
    }
    const batch = body.garmentBatch === undefined ? (body.garmentSerial !== undefined ? ownBatch() : line.garmentBatch) : body.garmentBatch?.trim() || null
    const problems = garmentProblems(line, shipped, serial, batch)
    if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'The garment cannot be named like this.', problems, problems.length === 1 ? undefined : 'Il capo non si può indicare così.')
    const changed = await writeGarment(tools, rma, line, { garmentSerial: serial, garmentBatch: batch }, 'OFFICE')
    if (changed) {
      await touchReturn(tools, rma)
      tools.emit({ type: 'return.garment_named', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, lineIds: [line.id], via: 'OFFICE', partyId: rma.partyId /* B-SA-004b */ } })
    }
    const [shown] = await seenLinks(tools.tx, sight, [{ garmentSerial: serial, garmentBatch: batch }])
    return { line: { id: line.id, seq: line.seq, garmentSerial: shown!.garmentSerial, garmentBatch: shown!.garmentBatch }, changed }
  })
  return result
}

/** POST /sales/returns/:returnId/garments/fill */
export async function fillGarments(caller: CommandCaller, returnId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const { context, rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  const sight = returnSight(context) // FR-1h: fills only from what the person sees
  const { result } = await command(caller, { name: 'returnsDepth.fillGarments', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const rma = await lockReturn(tools, seen.id, body.version, OPEN_RETURN_STATUSES, 'the garments of its lines are named')
    const lines = await tools.tx.returnLine.findMany({ where: { returnId: rma.id, removedAt: null /* s4 (N28) */ }, select: FLOOR_LINE_COLUMNS, orderBy: { seq: 'asc' } })
    const filled: { lineId: string; seq: number; garmentBatch: string | null; garmentSerial: string | null }[] = []
    const toPick: { lineId: string; seq: number; batches: number; serials: number }[] = []
    for (const line of lines) {
      if (line.garmentBatch !== null) continue
      const shipped = await shippedOf(tools.tx, rma, line, sight)
      const suggested = suggestedOf(shipped, line.quantity)
      const counts = { batches: shipped.seen.batches.length, serials: shipped.seen.serials.length }
      if (suggested.garmentBatch === null) {
        toPick.push({ lineId: line.id, seq: line.seq, ...counts })
        continue
      }
      const next = { garmentBatch: suggested.garmentBatch, garmentSerial: line.garmentSerial ?? suggested.garmentSerial }
      if (garmentProblems(line, shipped, next.garmentSerial, next.garmentBatch).length > 0) {
        toPick.push({ lineId: line.id, seq: line.seq, ...counts })
        continue
      }
      if (await writeGarment(tools, rma, line, next, 'OFFICE')) filled.push({ lineId: line.id, seq: line.seq, ...next })
    }
    if (filled.length > 0) {
      await touchReturn(tools, rma)
      tools.emit({ type: 'return.garment_named', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, lineIds: filled.map((entry) => entry.lineId), via: 'OFFICE', partyId: rma.partyId /* B-SA-004b */ } })
    }
    return { filled: await seenLinks(tools.tx, sight, filled), toPick }
  })
  return result
}

/** POST /sales/returns/:returnId/garments/scan */
export async function scanGarment(caller: CommandCaller, returnId: string, body: { readonly version: number; readonly code: string }, idempotencyKey?: string) {
  const { context, rma: seen } = await dockReturn(caller, returnId, SALES_RETURNS_RECEIVE)
  const code = body.code.trim()
  if (code === '' || code.length > 100) throw new ValidationError("Scan the garment's serial label.", [{ path: 'body/code', ...inWords("The serial on the garment's label.", 'Il numero di serie sull’etichetta del capo.') }], 'Leggi con lo scanner l’etichetta con il numero di serie del capo.')
  // The garment and its line, read in the tenant's system scope for the floor (it reads no sales order, shipment or
  // serial): only this RMA's lines are matched, and nothing but their ids, the serial and its batch leaves this read.
  const reader = context.audience === 'floor' ? asTenantSystem(caller, context) : caller
  const sight = dockSight(context, SALES_RETURNS_RECEIVE) // FR-1h: the garment wall, for the dock too
  const match = await reader.withClient(async (client) => {
    const lines = await client.returnLine.findMany({ where: { returnId: seen.id, removedAt: null /* s4 (N28) */ }, select: FLOOR_LINE_COLUMNS, orderBy: { seq: 'asc' } })
    const rma = await client.returnAuthorisation.findUnique({ where: { id: seen.id }, select: { companyId: true, partyId: true } })
    if (!rma) return null
    const sold = await soldFactsOf(client, lines)
    // Two garments of one size are two rows: the row that names this serial already, else the first that names none yet.
    const rank = (line: { readonly garmentSerial: string | null }): number => (line.garmentSerial === code ? 0 : line.garmentSerial === null ? 1 : 2)
    for (const line of [...lines].sort((one, other) => rank(one) - rank(other))) {
      if (!sold.get(lineKeyOf(line))?.orderLine && !line.salesOrderLineId) continue
      const shipped = await shippedOf(client, rma, line, sight)
      const found = shipped.all.serials.find((entry) => entry.serial === code)
      if (!found) continue
      const shown = shipped.seen.serials.find((entry) => entry.serial === code)
      // FR-1h: a garment the person may not see is matched to nothing they may read (the neutral words).
      if (!shown) return { hidden: shipped.hidden.get(code) ?? ('OTHER_CUSTOMER' as const) }
      // What the person may read back of the line's stored links (a link stored after this read is not named).
      const stored = await hiddenLinksOf(client, sight, [line])
      return {
        hidden: null,
        lineId: line.id,
        serial: shown.serial,
        batchNumber: shown.batchNumber,
        realBatch: found.batchNumber,
        stored: { serial: line.garmentSerial, serialShown: !(line.garmentSerial && stored.serials.has(line.garmentSerial)), batch: line.garmentBatch, batchShown: !(line.garmentBatch && stored.batches.has(line.garmentBatch)) },
      }
    }
    return null
  })
  if (!match) throw new NotFoundError(`Serial ${code} is not a garment of this return: put it aside and tell customer service.`, `${code} non è un capo di questo reso: mettilo da parte e avvisa l’ufficio.`)
  if (match.hidden !== null) throw new NotFoundError(hiddenSaid(match.hidden, serialLabel(code)).en, hiddenSaid(match.hidden, serialLabel(code)).it)
  // A value the person may read: the scanned garment's own, or a stored one read above as theirs.
  const said = (value: string | null, scanned: string | null, stored: string | null, storedShown: boolean): string | null => (value === null || value === scanned || (value === stored && storedShown) ? value : null)
  const { result } = await command(caller, { name: 'returnsDepth.scanGarment', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const rma = await lockReturn(tools, seen.id, body.version, RECEIVING_STATUSES, 'a garment is scanned')
    const line = await lineOf(tools.tx, rma.id, match.lineId)
    if (line.garmentSerial !== null && line.garmentSerial !== match.serial) {
      const other = said(line.garmentSerial, null, match.stored.serial, match.stored.serialShown)
      throw new DomainError('conflict', `Line ${line.seq} names ${other ? `serial ${other}` : 'another serial'} already: this garment (${match.serial}) is not the one it takes back.`, undefined, { en: `Line ${line.seq} names ${other ? `serial ${other}` : 'another serial'} already: this garment (${match.serial}) is not the one it takes back.`, it: `La riga ${line.seq} ha già ${other ? `il numero di serie ${other}` : 'un altro numero di serie'}: questo capo (${match.serial}) non è quello che torna.` })
    }
    // FR-1h: the lot the garment gives its line is its batch when the person sees it; else the line keeps its own (the hidden batch
    // is never filled), and a one-piece line only when it is the garment's (the database refuses a pair that does not agree).
    const lot = match.batchNumber ?? (line.quantity !== 1 || match.realBatch === null || line.garmentBatch === match.realBatch ? line.garmentBatch : null)
    const next = { garmentBatch: lot, garmentSerial: line.quantity === 1 ? match.serial : line.garmentSerial }
    const shown = { garmentSerial: said(next.garmentSerial, match.serial, match.stored.serial, match.stored.serialShown), garmentBatch: said(next.garmentBatch, match.batchNumber, match.stored.batch, match.stored.batchShown) }
    const changed = await writeGarment(tools, rma, line, next, 'DOCK')
    let version = rma.version
    if (changed) {
      version = (await touchReturn(tools, rma)).version
      tools.emit({ type: 'return.garment_named', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, lineIds: [line.id], via: 'DOCK', partyId: rma.partyId /* B-SA-004b */ } })
    }
    return {
      line: { id: line.id, seq: line.seq, garmentSerial: shown.garmentSerial, garmentBatch: shown.garmentBatch },
      named: line.quantity === 1 ? ('SERIAL_AND_LOT' as const) : ('LOT_ONLY' as const),
      words: line.quantity === 1 ? `Line ${line.seq}: serial ${match.serial}, batch ${shown.garmentBatch ?? '-'}.` : `Line ${line.seq} takes back ${line.quantity} pieces: its lot is ${shown.garmentBatch ?? '-'}; the serials stay on the garments' labels.`,
      changed,
      version,
    }
  })
  return result
}
