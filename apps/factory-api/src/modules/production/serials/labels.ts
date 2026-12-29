import type { RenderedLabel } from '@nexus/factory-domain/compliance/labels/render'
import { garmentLabelZpl, onPrinter } from '@nexus/factory-domain/compliance/labels/zpl'
import { inWords, DomainError, NotFoundError, ValidationError, said } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { basketsOfLook } from '@nexus/factory-domain/production/serials/looks'
import { basketsOfPrint, labelsOfBasket, releasedAsTheyLeft, standingOf, type OfBasket } from '@nexus/factory-domain/production/serials/owed'
import { PRODUCTION_SERIALS } from '@nexus/factory-domain/production/serials/permissions'
import {
  assignBundles,
  batchReprintRefusal,
  gateRefusal,
  planLabels,
  serialReprintRefusal,
  voidRefusal,
  type GarmentSerialStatus,
  type GarmentTracking,
  type LabelRefusal,
  type FinishedBundle,
} from '@nexus/factory-domain/production/serials/rules'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import type { PrintJobView } from '../../../platform/print/contract'
import { queueModuleLabel } from '../../../platform/print/jobs'
import { holdOnLabels } from '../../quality/holds/checks'
import { workStationOf, scanWorkOrderLock } from '../scans/store'
import { floorRecordSubjectFor } from '../settings/subject'
import {
  assertFloorReady,
  batchIdentification,
  floorOf,
  labelFacts,
  isPdf,
  labelPrinter,
  labelSize,
  labelWorkOrder,
  type ForWhom,
  dpiOf,
  forWhomOf,
  mayLabel,
  printDay,
  probeIdentification,
  refuse,
  renderCell,
  serialIdentification,
  serialsPerBundle,
  stockHolds,
  workerOf,
  type CellFacts,
  type LabelTarget,
  type Worker,
} from './facts'
import { jobOfEntry, labelsAfter, labelTallies, payFailedPrints, recordLabelLog, releaseEvents } from './label-log'
import { takeSerials } from './numbers'
import { byBasket } from './parts'
import { lockLabelCells, lockSerial, readCells, readHeader, readSerial, readSerials, type LabelHeader, type SerialRow } from './store'
import { cellStateView, serialView } from './views'
// B-W2b-254 (PRD-272): the one compliance gate at label print (QHS-051 as a requirement); refusals become GateEvents.
import { labelPrintGate, type LabelGate } from '../../compliance/gates/at-steps'
import { withGateRecords } from '../../compliance/gates/gate'
import { LabelRefusedError } from './facts'

/**
 * Batch or serial at the final operation, and the garment labels behind the certificate gate (B-W1-44; MES-076,
 * PRD-348, QHS-051, PRD-331; PLAN §4.7 stage 13a-labels "batch number and garment label; refused with an expired
 * certificate"; Q31; A2 SCR-096 floor.labels). Each write is ONE command() with its audit rows and events; the rules
 * are factory-domain production/serials/rules; a refusal is a 409 with `refusal/<CODE>` and its fix; the GarmentSerial
 * trigger (…_quality_shipping_guards) stays the last word.
 *
 *   print    the floor (production.serials at its own site, an Idempotency-Key): per cell (or "Print all"), the
 *            finished garments without a label. Lock order: the work order's issue lock SHARED (scans'
 *            scanWorkOrderLock: a complete, close or cancel waits) → the cells' label locks (sorted) → the trigger's
 *            serial-cell lock at the insert. Then: who it names (production/settings floorRecordSubjectFor: at a station
 *            site nobody) → the facts (finished from the scans, labelled from the serials or the label log) → planLabels
 *            (never more than finished) → each cell's label rendered on the day with the work order's FROZEN label
 *            template and revision (garmentLabelFor, the certificate gate inside): a cell the gate refuses is refused in
 *            its words and the others print; none prints → 409 with every refusal. A BATCH style: one GarmentLabelPrint
 *            entry per cell (the batch number). A SERIAL style: the tenant's GARMENT_SERIAL scan ids (numbers.ts,
 *            platform/numbering allocateScanIds: its counter's lock last), the GarmentSerial rows MADE with their bundle
 *            (assignBundles → GarmentSerial.bundleId), then an entry per cell naming them (its trigger checks them).
 *   reprint  floor or office: a BATCH cell's labels (at most those printed) or one serial's label, the same batch or
 *            serial, a reason, the certificate gate again; an entry REPRINT (the floor: named by the site's rules).
 *   void     floor or office: a MADE serial with a reason (the row locked FOR UPDATE first); a RELEASED one only through
 *            its release's reversal (B-W1-45), never a SHIPPED one.
 * After the command each label is rendered again (the gate on the day) and queued on the label printer (platform/print
 * queueModuleLabel, label kind GARMENT): a BATCH cell as one job of `count` copies (record WorkOrderSize, id = the batch
 * number), a serial as one job each (record GarmentSerial, id = the serial), under a key made of the log entry, so a
 * resent request queues no label twice. Floor print and reprint first need the site's floor to be ready (platform/privacy
 * floorReadinessFor, read as the tenant's system caller). Printing PPE labels is NOT a signing act (the release is,
 * B-W1-45): no floor step-up is asked, so a size prints in 2 taps.
 */

const postedBy = (context: Worker) => (context.audience === 'floor' ? 'FLOOR' : 'OFFICE')
const scopeOf = (header: LabelHeader) => ({ companyId: header.companyId, siteId: header.siteId })
const deviceOf = (context: Worker): string | null => (context.audience === 'floor' ? context.deviceId : null)

/**
 * Who a label log entry names: the office user; on the floor the worker where the site names workers and the worker
 * acknowledged the notice (production/settings floorRecordSubjectFor: 409 in words otherwise), nobody at a station site.
 */
export async function namedBy(tools: CommandTools, siteId: string): Promise<string | null> {
  const context = tools.context as Worker
  if (context.audience === 'office') return context.actorId
  const subject = await floorRecordSubjectFor(tools.tx, { siteId, workerId: context.actorId, stationId: await workStationOf(tools.tx, context.deviceId) })
  return subject.workerId ? context.actorId : null
}

// ---- printing after the command ------------------------------------------------------------------------------------------------

export interface PrintedSerial {
  readonly id: string
  readonly serial: string
  readonly bundleId: string | null
}

/** One cell's labels as the command decided them (kept in the receipt: a resend queues the same jobs). */
export interface PrintedLine {
  readonly entryId: string
  readonly workOrderSizeId: string
  readonly colourwayCode: string
  readonly size: string
  readonly count: number
  readonly batchNumber: string
  /** BATCH: the basket the labels are for; null: none that is known. */
  readonly bundleId?: string | null
  /** SERIAL: one label each. */
  readonly serials: readonly PrintedSerial[]
}

export interface QueuedLabel {
  readonly job: PrintJobView | null
  /** Why no job was queued (the gate refused on the day, the printer refused …). */
  readonly problem: string | null
}

async function queueLabel(caller: CommandCaller, printer: LabelTarget, label: RenderedLabel, job: { recordType: string; recordId: string; copies: number; scanId: string; jobId?: string }, key: string): Promise<QueuedLabel> {
  // As a PDF: nothing waits at a printer; the page fetches the file right after the press (./garment-pdf.ts).
  if (isPdf(printer)) return { job: null, problem: null }
  const size = label.fit ? labelSize(label.fit) : null
  try {
    const queued = await queueModuleLabel(
      caller,
      {
        printerId: printer.id,
        recordType: job.recordType,
        recordId: job.recordId,
        ...(job.jobId ? { jobId: job.jobId } : {}),
        copies: job.copies,
        labelKind: 'GARMENT',
        scanId: job.scanId,
        zplFor: (stock) => {
          if (!size || !stockHolds({ labelWidthMm: stock.widthMm, labelHeightMm: stock.heightMm }, size)) {
            throw new ValidationError(`This printer holds ${stock.widthMm} × ${stock.heightMm} mm labels; the garment label is ${label.fit?.widthMm ?? '?'} × ${label.fit?.heightMm ?? '?'} mm.`, [{ path: 'body/printerId', ...inWords('Pick a printer whose label stock holds the garment label.', 'Scegli una stampante con etichette adatte a quella del capo.') }], `Questa stampante ha etichette di ${stock.widthMm} × ${stock.heightMm} mm; l’etichetta del capo è di ${label.fit?.widthMm ?? '?'} × ${label.fit?.heightMm ?? '?'} mm.`)
          }
          return garmentLabelZpl(label, stock.dpi, job.copies)
        },
      },
      key,
    )
    return { job: queued, problem: null }
  } catch (error) {
    // The labels stand in the log; they are printed again later (reprint). Only the print module's refusals are words.
    if (!(error instanceof DomainError)) throw error
    return { job: null, problem: error.message }
  }
}

/**
 * Queues the labels of the lines: each label rendered again with the caller's client on today's date (the certificate
 * gate on the day: a label the gate now refuses is not queued, its words are the problem), a serial no longer live is
 * never printed. A label that went to no printer is noted as missing: its garment is owed one still (./owed.ts).
 */
export async function printLines(caller: CommandCaller, header: LabelHeader, printer: LabelTarget, lines: readonly PrintedLine[]) {
  const answers = await queueLines(caller, header, printer, lines)
  const problems = answers.flatMap((line) => line.serials.filter((serial) => serial.problem !== null && serial.job === null))
  // A garment whose serial was voided meanwhile, or that has left, is owed nothing here.
  const live = problems.length === 0 ? new Set<string>() : new Set((await caller.withClient((client) => client.garmentSerial.findMany({ where: { id: { in: problems.map((serial) => serial.id) }, status: { notIn: ['VOID', 'SHIPPED'] } }, select: { id: true } }))).map((serial) => serial.id))
  for (const line of answers) {
    const serials = line.serials.filter((serial) => serial.problem !== null && serial.job === null && live.has(serial.id))
    const quantity = line.serials.length > 0 ? serials.length : line.problem !== null ? line.count : 0
    if (quantity === 0) continue
    const why = (line.serials.length > 0 ? serials[0]!.problem : line.problem)!
    await command(caller, { name: 'production.labelsNotPrinted', idempotencyKey: `labels-not-printed:${line.entryId}`, input: { entryId: line.entryId, quantity } }, async (tools) => {
      await recordLabelLog(tools, {
        id: newId(),
        kind: 'MISSING',
        tracking: line.serials.length > 0 ? 'SERIAL' : 'BATCH',
        ...scopeOf(header),
        workOrderId: header.id,
        cellId: line.workOrderSizeId,
        quantity,
        batchNumber: line.batchNumber,
        bundleId: line.bundleId ?? null,
        serialIds: serials.map((serial) => serial.id),
        printerId: printer.id,
        deviceId: deviceOf(tools.context as Worker),
        createdById: await namedBy(tools, header.siteId),
        reason: `Not printed: ${why}`,
      })
      return { quantity }
    })
  }
  return answers
}

/** Said only when it is so: the label is too short for all its languages. */
export const once = (saysOnce: boolean): { readonly saysOnce?: boolean } => (saysOnce ? { saysOnce } : {})

async function queueLines(caller: CommandCaller, header: LabelHeader, printer: LabelTarget, lines: readonly PrintedLine[]) {
  const cells = new Map((await caller.withClient((client) => readCells(client, header.id))).map((cell) => [cell.id, cell]))
  const forWhom = await forWhomOf(caller, header, [...cells.values()])
  const date = printDay(serverClock.now())
  const statusOf = new Map<string, GarmentSerialStatus>()
  const serialIds = lines.flatMap((line) => line.serials.map((serial) => serial.id))
  if (serialIds.length > 0) {
    for (const row of await caller.withClient((client) => client.garmentSerial.findMany({ where: { id: { in: serialIds } }, select: { id: true, status: true } }))) statusOf.set(row.id, row.status as GarmentSerialStatus)
  }
  const answers = []
  for (const line of lines) {
    const cell = cells.get(line.workOrderSizeId)!
    if (line.serials.length === 0) {
      const label = await caller.withClient((client) => renderCell(client, header, cell, batchIdentification(header), date, forWhom))
      const refusal = gateRefusal({ cellId: cell.id, colourwayCode: line.colourwayCode, size: line.size }, onPrinter(label, dpiOf(printer)))
      const queued = refusal ? { job: null, problem: refusal.message } : await queueLabel(caller, printer, label, { recordType: 'WorkOrderSize', recordId: cell.id, copies: line.count, scanId: line.batchNumber, jobId: jobOfEntry(line.entryId) }, `garment-labels:${line.entryId}`)
      answers.push({ ...line, serials: [], ...queued, ...once(Boolean(label.saysOnce)) })
      continue
    }
    const serials = []
    let saysOnce = false
    for (const serial of line.serials) {
      const status = statusOf.get(serial.id)
      if (status === undefined || status === 'VOID' || status === 'SHIPPED') {
        serials.push({ ...serial, job: null, problem: `Serial ${serial.serial} is ${status === undefined ? 'not found' : status.toLowerCase()}: its label is not printed.` })
        continue
      }
      const label = await caller.withClient((client) => renderCell(client, header, cell, serialIdentification(header, serial), date, forWhom))
      const refusal = gateRefusal({ cellId: cell.id, colourwayCode: line.colourwayCode, size: line.size }, onPrinter(label, dpiOf(printer)))
      const queued = refusal ? { job: null, problem: refusal.message } : await queueLabel(caller, printer, label, { recordType: 'GarmentSerial', recordId: serial.id, copies: 1, scanId: serial.serial }, `garment-label:${serial.id}:${line.entryId}`)
      serials.push({ ...serial, ...queued })
      saysOnce ||= Boolean(label.saysOnce)
    }
    answers.push({ ...line, serials, job: null, problem: serials.every((serial) => serial.problem === null) ? null : 'Some labels were not queued: see each serial.', ...once(saysOnce) })
  }
  return answers
}

/** The log entries whose labels the page prints itself, as one PDF; none: they went to a printer. */
export const pdfOf = (printer: LabelTarget, lines: readonly { readonly entryId: string; readonly problem: string | null; readonly serials: readonly { readonly problem: string | null }[] }[]): string[] =>
  isPdf(printer) ? lines.filter((line) => (line.serials.length > 0 ? line.serials.some((serial) => serial.problem === null) : line.problem === null)).map((line) => line.entryId) : []

// ---- print ----------------------------------------------------------------------------------------------------------------------

export interface PrintInput {
  /** Per cell, with a count (default: all the cell's finished garments without a label); absent: "Print all". */
  readonly cells?: readonly { readonly workOrderSizeId: string; readonly count?: number | undefined }[] | undefined
  /** The label printer; absent: the site's only ACTIVE label printer that holds the label. */
  readonly printerId?: string | undefined
}

/**
 * Labels printed by a command that checked its own rights: the press that passes and releases ONE basket (baskets/check-once.ts; new serials
 * are that basket's), or the labels that released garments are owed (./owed.ts, of no basket).
 */
export interface ForBasket {
  readonly bundleId: string | null
  /** The garments of that basket that are released with this print. */
  readonly garments?: number
  /** What leaves now with this print, of a size: the garments that lack theirs, by basket. */
  readonly leaves?: (cellId: string) => ReadonlyMap<string, number>
  /** The shipment these labels are printed for. */
  readonly shipmentId?: string
  /** Where it lies in a warehouse of ours: its garments of a size that have none, by basket. The labels are for those, and for no others. */
  readonly bare?: (cellId: string) => ReadonlyMap<string, number>
  /** The labels released garments are owed: printed also after the work order was closed. */
  readonly owed?: boolean
}

export interface PrintResult {
  readonly workOrder: { readonly id: string; readonly number: string; readonly status: LabelHeader['status']; readonly batchNumber: string }
  readonly tracking: GarmentTracking
  readonly printed: PrintedLine[]
  readonly refused: LabelRefusal[]
}

/** The baskets of a cell as a print shares its labels out: finished (the oldest first) or released, each with the labels it has. */
async function basketsOfCell(tx: CommandTx, cellId: string, finished: readonly FinishedBundle[], left: ForWhom['left']) {
  const tally = (await labelTallies(tx, [cellId])).get(cellId)!
  const released = (await releaseEvents(tx, [cellId])).get(cellId)!
  const leavings = left.get(cellId) ?? []
  const gone = byBasket(leavings)
  const stand = standingOf({ tally, released: releasedAsTheyLeft(released, leavings), leavings })
  const bareGone = (basketId: string) => [...stand.leftOn.keys()].reduce((total, shipmentId) => total + (stand.bareOn(shipmentId).get(basketId) ?? 0), 0)
  const sum = (events: readonly OfBasket[], basketId: string) => events.filter((event) => event.basketId === basketId).reduce((total, event) => total + event.quantity, 0)
  const ids = [...new Set([...finished.map((bundle) => bundle.bundleId), ...released.flatMap((event) => event.basketId ?? [])])]
  return ids.map((basketId) => ({ basketId, finished: finished.find((bundle) => bundle.bundleId === basketId)?.finished ?? 0, released: sum(released, basketId), labelled: labelsOfBasket(tally, basketId) + bareGone(basketId), gone: gone.get(basketId) ?? 0 }))
}

/** B-W2b-254: the work order as the compliance gate reads it (its frozen label template). */
export const gatedLabel = (header: LabelHeader) => ({ id: header.id, number: header.number, companyId: header.companyId, siteId: header.siteId, styleId: header.styleId, labelTemplateId: header.labelTemplateId })

/**
 * B-W2a-F1 hook (quality/holds checks.ts): garment labels of a work order ON_HOLD are neither printed nor printed again,
 * in the hold's words (wave 5's GarmentLabelPrint_awaits_hold refuses the same).
 */
async function refuseHeldLabels(tools: CommandTools, workOrderId: string): Promise<void> {
  const held = await holdOnLabels(tools.tx, tools.context, { workOrderId })
  if (held) refuse({ code: 'WORK_ORDER_NOT_OPEN', message: held, fix: said('Quality lifts the hold in the office (Quality › Holds); then print the labels.', 'La qualità toglie il blocco in ufficio (Qualità › Blocchi); poi stampa le etichette.'), cellId: null })
}

/**
 * The labels INSIDE their command. `forBasket`: part of the release of one basket — who may check and release it prints its labels (the
 * command checked those rights; no production.serials asked), on the floor or in the office, and new serials are that basket's.
 */
export async function printInCommand(tools: CommandTools, workOrderId: string, body: PrintInput, forWhom: ForWhom, compliance?: LabelGate, forBasket?: ForBasket): Promise<PrintResult> {
  const context = tools.context as Worker
  const { tx } = tools
  await scanWorkOrderLock(tx, context.tenantId, workOrderId)
  const header = await readHeader(tx, workOrderId)
  if (!header || !(forBasket || mayLabel(context, PRODUCTION_SERIALS, header))) throw new NotFoundError('Work order not found.')
  await refuseHeldLabels(tools, header.id)
  const cellIds = (await readCells(tx, header.id)).map((cell) => cell.id)
  await lockLabelCells(tx, context.tenantId, header.siteId, body.cells ? body.cells.map((cell) => cell.workOrderSizeId).filter((id) => cellIds.includes(id)) : cellIds)
  // Who the serials name: the site's floor rules (409 in words; at a station site nobody).
  const createdById = await namedBy(tools, header.siteId)

  const facts = await labelFacts(tx, header)
  const tracking = facts.style.tracking
  // A garment that is released, now or before, is there, also where its last step was never reported: its label asks nothing of the reports.
  const asked = new Map((forBasket ? (body.cells ?? []) : []).map((cell) => [cell.workOrderSizeId, cell.count ?? 0]))
  const cells = facts.cells.map((cell) => (asked.has(cell.cellId) ? { ...cell, finished: Math.max(cell.finished ?? 0, cell.labelled + asked.get(cell.cellId)!) } : cell))
  const plan = planLabels({ workOrder: facts.workOrder, tracking, cells, asks: body.cells ? body.cells.map((cell) => ({ cellId: cell.workOrderSizeId, count: cell.count })) : null, ...(forBasket?.owed ? { owed: true } : {}) })
  if (!plan.ok) return refuse(plan.refusal)

  // The certificate gate per cell, on the day, with the work order's frozen label: a refused size does not stop the others.
  const date = printDay(tools.now)
  const byId = new Map(facts.cells.map((cell) => [cell.cellId, cell]))
  // Its bars and QR are made of the dots of the printer that is named (none: a PDF): what has no room there is refused before a number is given.
  const dpi = body.printerId === undefined ? null : ((await tx.printer.findUnique({ where: { id: body.printerId }, select: { dpi: true } }))?.dpi ?? null)
  const printable: { cell: CellFacts; count: number }[] = []
  const refused: LabelRefusal[] = []
  for (const line of plan.lines) {
    const cell = byId.get(line.cellId)!
    const identification = tracking === 'BATCH' ? batchIdentification(header) : probeIdentification(header, context.tenantId)
    // B-W2b-254: W1's certificate gate first (its words), then the requirements that block label print.
    const refusal = gateRefusal(cell, onPrinter(await renderCell(tx, header, cell, identification, date, forWhom), dpi)) ?? compliance?.refusalFor(cell.cellId) ?? null
    if (refusal) refused.push(refusal)
    else printable.push({ cell, count: line.count })
  }
  if (printable.length === 0) return refuse(refused[0]!, refused.slice(1))

  const scope = scopeOf(header)
  const printed: PrintedLine[] = []
  if (tracking === 'SERIAL') {
    const total = printable.reduce((sum, { count }) => sum + count, 0)
    const codes = await takeSerials(tools, total)
    const held = serialsPerBundle(await readSerials(tx, header.id))
    let next = 0
    for (const { cell, count } of printable) {
      const bundles = forBasket?.bundleId ? Array.from({ length: count }, () => forBasket.bundleId) : assignBundles(facts.bundles.get(cell.cellId) ?? [], held, count)
      const serials: PrintedSerial[] = bundles.map((bundleId) => {
        const index = next++
        if (bundleId) held.set(bundleId, (held.get(bundleId) ?? 0) + 1)
        return { id: newId(), serial: codes[index]!, bundleId }
      })
      await tx.garmentSerial.createMany({
        data: serials.map((serial) => ({ id: serial.id, siteId: header.siteId, workOrderId: header.id, workOrderSizeId: cell.cellId, serial: serial.serial, bundleId: serial.bundleId, createdAt: tools.now, updatedAt: tools.now, createdById })),
      })
      for (const serial of serials) {
        tools.audit({ recordType: 'GarmentSerial', recordId: serial.id, ...scope, after: { serial: serial.serial, status: 'MADE', workOrderId: header.id, workOrderSizeId: cell.cellId, bundleId: serial.bundleId } })
      }
      printed.push({ entryId: newId(), workOrderSizeId: cell.cellId, colourwayCode: cell.colourwayCode, size: cell.size, count, batchNumber: header.batchNumber!, serials })
    }
  } else {
    for (const { cell, count } of printable) {
      // Each basket's labels are an entry of their own (and a job of their own): a label is on the basket it was printed for.
      const bare = forBasket?.bare?.(cell.cellId)
      const parts = bare
        ? basketsOfLook(count, [...bare].map(([basketId, most]) => ({ basketId, most }))).map(({ basketId, quantity }) => ({ basketId, count: quantity }))
        : basketsOfPrint({
            count,
            press: forBasket?.bundleId ? { basketId: forBasket.bundleId, garments: forBasket.garments ?? 0 } : null,
            ...(forBasket?.leaves ? { leaves: forBasket.leaves(cell.cellId) } : {}),
            baskets: await basketsOfCell(tx, cell.cellId, facts.bundles.get(cell.cellId) ?? [], forWhom.left),
          })
      for (const part of parts) printed.push({ entryId: newId(), workOrderSizeId: cell.cellId, colourwayCode: cell.colourwayCode, size: cell.size, count: part.count, batchNumber: header.batchNumber!, bundleId: part.basketId, serials: [] })
    }
    for (const { cell } of printable) await payFailedPrints(tools, { ...scope, workOrderId: header.id, cellId: cell.cellId, batchNumber: header.batchNumber!, printerId: body.printerId ?? null, deviceId: deviceOf(context), createdById })
  }

  for (const line of printed) {
    await recordLabelLog(tools, {
      id: line.entryId,
      kind: 'PRINT',
      tracking,
      ...scope,
      workOrderId: header.id,
      cellId: line.workOrderSizeId,
      quantity: line.count,
      batchNumber: line.batchNumber,
      bundleId: line.bundleId ?? null,
      ...(tracking === 'BATCH' ? { shipmentId: forBasket?.shipmentId ?? null } : {}),
      serialIds: line.serials.map((serial) => serial.id),
      printerId: body.printerId ?? null,
      deviceId: deviceOf(context),
      createdById,
      reason: null,
    })
    tools.emit({
      type: 'production.garment_labels_printed',
      subject: header.id,
      ...scope,
      payload: { workOrderId: header.id, number: header.number, workOrderSizeId: line.workOrderSizeId, tracking, quantity: line.count, batchNumber: line.batchNumber, serialIds: line.serials.map((serial) => serial.id), postedBy: postedBy(context) },
    })
  }
  tools.audit({
    recordType: 'WorkOrder',
    recordId: header.id,
    ...scope,
    after: { garmentLabels: printed.map((line) => ({ entryId: line.entryId, workOrderSizeId: line.workOrderSizeId, count: line.count, serials: line.serials.map((serial) => serial.serial) })), refused: refused.map((entry) => ({ workOrderSizeId: entry.cellId, code: entry.code })) },
  })
  return { workOrder: { id: header.id, number: header.number, status: header.status, batchNumber: header.batchNumber! }, tracking, printed, refused }
}

/**
 * What ONE basket's garments still need before they are released, printed inside the release's command: a batch style, the labels its
 * cell lacks for them; a serial style, the basket's own serials that are ready (MADE, on no shipment) and new ones for the rest. A
 * refusal (no template, the certificate gate …) prints nothing and is answered in its words: the release then waits for it.
 */
export async function labelBasketInCommand(
  tools: CommandTools,
  work: { readonly workOrderId: string; readonly bundleId: string; readonly cellId: string; readonly garments: number; readonly printer: LabelTarget | null; readonly noPrinter: LabelRefusal | null; readonly forWhom: ForWhom; readonly compliance: LabelGate },
): Promise<{ readonly serialIds: string[]; readonly printed: PrintedLine[]; readonly refusal: LabelRefusal | null }> {
  const { tx } = tools
  const context = tools.context as Worker
  await scanWorkOrderLock(tx, context.tenantId, work.workOrderId)
  const header = await readHeader(tx, work.workOrderId)
  if (!header) throw new NotFoundError('Work order not found.')
  await lockLabelCells(tx, context.tenantId, header.siteId, [work.cellId])
  const facts = await labelFacts(tx, header)
  let ready: string[] = []
  let missing: number
  /** What these garments lack themselves: only that holds their release. */
  let lacks: number
  if (facts.style.tracking === 'SERIAL') {
    const free = (await readSerials(tx, header.id)).filter((serial) => serial.workOrderSizeId === work.cellId && serial.status === 'MADE' && serial.shipmentLineId === null)
    // Its own first; then ones given before any basket was named (printed at a station that names none).
    ready = [...free.filter((serial) => serial.bundleId === work.bundleId), ...free.filter((serial) => serial.bundleId === null)].slice(0, work.garments).map((serial) => serial.id)
    missing = work.garments - ready.length
    lacks = missing
  } else {
    // Its own, and those of the garments of this size that were released without: they can still go on before the goods leave.
    const labels = await labelsAfter(tx, work.cellId, { basketId: work.bundleId, garments: work.garments })
    missing = labels.owed
    lacks = labels.lacks
  }
  if (missing === 0) return { serialIds: ready, printed: [], refusal: null }
  if (!work.printer) return { serialIds: ready, printed: [], refusal: lacks > 0 ? work.noPrinter : null }
  try {
    const { printed } = await printInCommand(tools, header.id, { cells: [{ workOrderSizeId: work.cellId, count: missing }], printerId: work.printer.id ?? undefined }, work.forWhom, work.compliance, { bundleId: work.bundleId, garments: work.garments })
    return { serialIds: [...ready, ...printed.flatMap((line) => line.serials.map((serial) => serial.id))], printed, refusal: null }
  } catch (error) {
    // Refused before anything was written (the plan and the gate come first): the check stands, the release waits.
    if (error instanceof LabelRefusedError) return { serialIds: ready, printed: [], refusal: lacks > 0 ? error.refusal : null }
    throw error
  }
}

/** The floor's "print the labels" at the final operation: one command, then the labels on the printer. */
export async function printLabels(caller: CommandCaller, workOrderId: string, body: PrintInput, idempotencyKey?: string) {
  floorOf(caller)
  const header = await labelWorkOrder(caller, workOrderId, PRODUCTION_SERIALS)
  await assertFloorReady(caller, header.siteId)
  const printer = await labelPrinter(caller, header, body.printerId)
  const forWhom = await forWhomOf(caller, header, await caller.withClient((client) => readCells(client, header.id)))
  // B-W2b-254: decided before the step with the tenant's system client (the floor role reads less); the refused sizes' GateEvents after it.
  const compliance = await labelPrintGate(caller, gatedLabel(header))
  const outcome = await withGateRecords(
    caller,
    idempotencyKey,
    () => command(caller, { name: 'production.printGarmentLabels', idempotencyKey, input: { workOrderId, ...body, printerId: printer.id } }, (tools) => printInCommand(tools, workOrderId, { ...body, printerId: printer.id ?? undefined }, forWhom, compliance)),
    (done) => (done.replayed ? [] : compliance.pendingFor(done.result.refused)),
    (error) => (error instanceof LabelRefusedError ? compliance.pendingFor([error.refusal, ...error.others]) : []),
  )
  const { printed, refused, ...rest } = outcome.result
  const made = await printLines(caller, header, printer, printed)
  return {
    ...rest,
    refused: refused.map((entry) => ({ code: entry.code, message: entry.message, fix: entry.fix, workOrderSizeId: entry.cellId })),
    printerId: printer.id,
    printed: made,
    pdf: pdfOf(printer, made),
    cells: await cellStateView(caller, header),
    replayed: outcome.replayed,
  }
}

// ---- reprint --------------------------------------------------------------------------------------------------------------------

export interface ReprintCellInput {
  readonly workOrderSizeId: string
  readonly count: number
  readonly reason: string
  readonly printerId?: string | undefined
}

/** A BATCH cell's labels printed again with the batch number (at most those printed), with a reason. `checked`: the caller checked its own right over the work order (./owed.ts). */
export async function reprintCellLabels(caller: CommandCaller, workOrderId: string, body: ReprintCellInput, idempotencyKey?: string, options: { readonly checked?: boolean; /** The basket whose labels they are. */ readonly bundleId?: string | undefined } = {}) {
  const context = workerOf(caller)
  const header = options.checked ? await caller.withClient((client) => readHeader(client, workOrderId)) : await labelWorkOrder(caller, workOrderId, PRODUCTION_SERIALS)
  if (!header) throw new NotFoundError('Work order not found.')
  if (context.audience === 'floor') await assertFloorReady(caller, header.siteId)
  const printer = await labelPrinter(caller, header, body.printerId)
  const forWhom = await forWhomOf(caller, header, await caller.withClient((client) => readCells(client, header.id)))
  const reason = body.reason.trim()
  // B-W2b-254: a reprint stands before the label gate too.
  const compliance = await labelPrintGate(caller, gatedLabel(header), [body.workOrderSizeId])
  const outcome = await withGateRecords(caller, idempotencyKey, () => command(caller, { name: 'production.reprintGarmentLabels', idempotencyKey, input: { workOrderId, ...body, reason, printerId: printer.id } }, async (tools) => {
    const { tx } = tools
    await scanWorkOrderLock(tx, context.tenantId, workOrderId)
    const current = await readHeader(tx, workOrderId)
    if (!current || !(options.checked || mayLabel(context, PRODUCTION_SERIALS, current))) throw new NotFoundError('Work order not found.')
    await refuseHeldLabels(tools, current.id)
    await lockLabelCells(tx, context.tenantId, current.siteId, [body.workOrderSizeId])
    const createdById = await namedBy(tools, current.siteId)
    const facts = await labelFacts(tx, current)
    const cell = facts.cells.find((row) => row.cellId === body.workOrderSizeId)
    const refusal = batchReprintRefusal({ workOrder: current, tracking: facts.style.tracking, cell, cellId: body.workOrderSizeId, count: body.count })
    if (refusal) refuse(refusal)
    const gate = gateRefusal(cell!, onPrinter(await renderCell(tx, current, cell!, batchIdentification(current), printDay(tools.now), forWhom), dpiOf(printer))) ?? compliance.refusalFor(cell!.cellId)
    if (gate) refuse(gate)
    const scope = scopeOf(current)
    const entryId = newId()
    await recordLabelLog(tools, { id: entryId, kind: 'REPRINT', tracking: 'BATCH', ...scope, workOrderId: current.id, cellId: cell!.cellId, quantity: body.count, batchNumber: current.batchNumber!, bundleId: options.bundleId ?? null, serialIds: [], printerId: printer.id, deviceId: deviceOf(context), createdById, reason })
    tools.audit({ recordType: 'WorkOrder', recordId: current.id, ...scope, after: { garmentLabelsReprinted: { entryId, workOrderSizeId: cell!.cellId, count: body.count } }, reason })
    tools.emit({
      type: 'production.garment_labels_reprinted',
      subject: current.id,
      ...scope,
      payload: { workOrderId: current.id, number: current.number, workOrderSizeId: cell!.cellId, tracking: 'BATCH', quantity: body.count, serialIds: [], postedBy: postedBy(context) },
    })
    const line: PrintedLine = { entryId, workOrderSizeId: cell!.cellId, colourwayCode: cell!.colourwayCode, size: cell!.size, count: body.count, batchNumber: current.batchNumber!, serials: [] }
    return { workOrder: { id: current.id, number: current.number, status: current.status, batchNumber: current.batchNumber! }, reprinted: line }
  }), undefined, (error) => (error instanceof LabelRefusedError ? compliance.pendingFor([error.refusal, ...error.others]) : []))
  const [answer] = await printLines(caller, header, printer, [outcome.result.reprinted])
  return { workOrder: outcome.result.workOrder, printerId: printer.id, pdf: pdfOf(printer, [answer!]), reprinted: answer!, cells: await cellStateView(caller, header), replayed: outcome.replayed }
}

/** The serial a reprint or void names, visible to the caller with the permission (else not found). */
async function namedSerial(caller: CommandCaller, serialId: string, checked = false): Promise<{ serial: SerialRow; header: LabelHeader }> {
  const context = workerOf(caller)
  const serial = await caller.withClient((client) => readSerial(client, serialId))
  const header = serial ? await caller.withClient((client) => readHeader(client, serial.workOrderId)) : null
  if (!serial || !header || !(checked || mayLabel(context, PRODUCTION_SERIALS, header))) throw new NotFoundError('Serial not found.')
  return { serial, header }
}

/** One serial's label printed again (the same serial), with a reason. `checked`: the caller checked its own right over the work order (./owed.ts). */
export async function reprintSerial(caller: CommandCaller, serialId: string, body: { readonly reason: string; readonly printerId?: string | undefined }, idempotencyKey?: string, options: { readonly checked?: boolean } = {}) {
  const context = workerOf(caller)
  const { header } = await namedSerial(caller, serialId, options.checked)
  if (context.audience === 'floor') await assertFloorReady(caller, header.siteId)
  const printer = await labelPrinter(caller, header, body.printerId)
  const forWhom = await forWhomOf(caller, header, await caller.withClient((client) => readCells(client, header.id)))
  const reason = body.reason.trim()
  // B-W2b-254: a reprint stands before the label gate too.
  const compliance = await labelPrintGate(caller, gatedLabel(header))
  const outcome = await withGateRecords(caller, idempotencyKey, () => command(caller, { name: 'production.reprintGarmentSerial', idempotencyKey, input: { serialId, ...body, reason, printerId: printer.id } }, async (tools) => {
    const { tx } = tools
    const serial = await lockSerial(tx, serialId)
    if (!serial) throw new NotFoundError('Serial not found.')
    const current = (await readHeader(tx, serial.workOrderId))!
    await refuseHeldLabels(tools, current.id)
    const refusal = serialReprintRefusal({ workOrder: current, serial: { serial: serial.serial, status: serial.status as GarmentSerialStatus, workOrderSizeId: serial.workOrderSizeId } })
    if (refusal) refuse(refusal)
    const createdById = await namedBy(tools, current.siteId)
    const facts = await labelFacts(tx, current)
    const cell = facts.cells.find((row) => row.cellId === serial.workOrderSizeId)!
    const gate = gateRefusal(cell, onPrinter(await renderCell(tx, current, cell, serialIdentification(current, serial), printDay(tools.now), forWhom), dpiOf(printer))) ?? compliance.refusalFor(cell.cellId)
    if (gate) refuse(gate)
    const scope = scopeOf(current)
    const entryId = newId()
    const printedSerial: PrintedSerial = { id: serial.id, serial: serial.serial, bundleId: serial.bundleId }
    await recordLabelLog(tools, { id: entryId, kind: 'REPRINT', tracking: 'SERIAL', ...scope, workOrderId: current.id, cellId: cell.cellId, quantity: 1, batchNumber: current.batchNumber!, serialIds: [serial.id], printerId: printer.id, deviceId: deviceOf(context), createdById, reason })
    tools.audit({ recordType: 'GarmentSerial', recordId: serial.id, ...scope, after: { labelReprinted: { entryId, serial: serial.serial } }, reason })
    tools.emit({
      type: 'production.garment_labels_reprinted',
      subject: current.id,
      ...scope,
      payload: { workOrderId: current.id, number: current.number, workOrderSizeId: cell.cellId, tracking: 'SERIAL', quantity: 1, serialIds: [serial.id], postedBy: postedBy(context) },
    })
    const line: PrintedLine = { entryId, workOrderSizeId: cell.cellId, colourwayCode: cell.colourwayCode, size: cell.size, count: 1, batchNumber: current.batchNumber!, serials: [printedSerial] }
    return { reprinted: line }
  }), undefined, (error) => (error instanceof LabelRefusedError ? compliance.pendingFor([error.refusal, ...error.others]) : []))
  const [answer] = await printLines(caller, header, printer, [outcome.result.reprinted])
  const serial = (await caller.withClient((client) => readSerial(client, serialId)))!
  return { serial: serialView(serial, null, null), printerId: printer.id, pdf: pdfOf(printer, [answer!]), reprinted: answer!, replayed: outcome.replayed }
}

// ---- void -------------------------------------------------------------------------------------------------------------------------

/** A MADE serial voided (a spoilt label, a garment scrapped), with a reason: its cell has one more garment to label. */
export async function voidSerial(caller: CommandCaller, serialId: string, body: { readonly reason: string }, idempotencyKey?: string) {
  const context = workerOf(caller)
  const { header } = await namedSerial(caller, serialId)
  const reason = body.reason.trim()
  const { result, replayed } = await command(caller, { name: 'production.voidGarmentSerial', idempotencyKey, input: { serialId, reason } }, async (tools) => {
    const { tx } = tools
    // The row locked first: a release, packing or reprint of it that locked it before is committed, and seen here.
    const serial = await lockSerial(tx, serialId)
    if (!serial) throw new NotFoundError('Serial not found.')
    const current = (await readHeader(tx, serial.workOrderId))!
    const refusal = voidRefusal({ serial: serial.serial, status: serial.status as GarmentSerialStatus, workOrderSizeId: serial.workOrderSizeId })
    if (refusal) refuse(refusal)
    await tx.garmentSerial.update({ where: { id: serial.id }, data: { status: 'VOID', voidedAt: tools.now, voidReason: reason, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    const scope = scopeOf(current)
    tools.audit({ recordType: 'GarmentSerial', recordId: serial.id, ...scope, before: { status: serial.status }, after: { status: 'VOID', serial: serial.serial, workOrderSizeId: serial.workOrderSizeId }, reason })
    tools.audit({ recordType: 'WorkOrder', recordId: current.id, ...scope, after: { serialVoided: { serialId: serial.id, serial: serial.serial, workOrderSizeId: serial.workOrderSizeId } }, reason })
    tools.emit({
      type: 'production.garment_serial_voided',
      subject: current.id,
      ...scope,
      payload: { workOrderId: current.id, number: current.number, workOrderSizeId: serial.workOrderSizeId, serialId: serial.id, serial: serial.serial, postedBy: postedBy(context) },
    })
    const after = (await readSerial(tx, serial.id))!
    return { serial: { id: after.id, serial: after.serial, status: after.status, workOrderSizeId: after.workOrderSizeId, voidedAt: after.voidedAt ? toUtcIso(after.voidedAt) : null, voidReason: after.voidReason } }
  })
  const serial = (await caller.withClient((client) => readSerial(client, result.serial.id)))!
  const cells = await cellStateView(caller, header)
  return { serial: serialView(serial, null, null), cell: cells.find((cell) => cell.workOrderSizeId === serial.workOrderSizeId)!, replayed }
}

