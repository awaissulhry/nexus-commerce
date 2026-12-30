import type { Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { type BusinessDate } from '@nexus/factory-domain/core/time'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { splitNotAcceptedWords, splitReasonWords } from '@nexus/factory-domain/sales/amendments/reasons' // s2-lines-tabs
import { asksItself, linesToAccept } from '@nexus/factory-domain/sales/amendments/waiting' // s2-lines-tabs
import { addressUseSaid } from '@nexus/factory-domain/parties/address-approval'
import { planSplit, ORDERS_DEPTH_LIMITS, SPLIT_OFF_ACTION, type SplitLineInput, type SplitPlan } from '@nexus/factory-domain/sales/orders-depth/rules'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { MAX_TEXT, priceBasisOf, priceText, type SizeRow } from '@nexus/factory-domain/sales/quotes/quotes'
import { shipToSnapshot } from '@nexus/factory-domain/sales/quotes/send'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { amendInCommand } from '../orders/amend'
import { officeContextOf } from '../orders/access'
import { askAgainStep } from '../orders/ask-again' // s2-lines-tabs
import { officeOrder, recordAfter } from '../orders/moves'
import { PRICE_TO_FOLLOW, priceLines, scaledCost, type LineDraft } from '../orders/pricing'
import { makeScheduleInCommand } from '../orders/schedule'
import { asDay, hasOrderSeries, lockOrder, readLines, readOrder, type LineRecord } from '../orders/store'
import { waitingWithPrices } from '../orders/waiting-changes' // s2-lines-tabs
import { treatmentOfStored } from '../quotes/store'
// B-CP-024 (customer page plan C3; review G5): the customer's prices follow the lines that move.
import { carryBrandPricesOnSplit, type SplitCarry } from '../brand-prices/store'
import { moveFilesInCommand } from '../../../platform/files/move-record' // s2-lines-tabs
// owr-s2-ov2b (BLOCKS A11, A13): a line's pieces still to follow stay on the order split, never dropped.
import { piecesToFollow } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import { companyDay } from '../../../core/zones'

/**
 * Several orders from one quote (B-W2b-303; SAL-201 "splitting one quote into several orders"; plan "Several orders from one
 * accepted version, each with its lines, deliveries and ship-to"). The acceptance makes ONE order of the accepted version
 * (W1, unchanged); the office splits parts of it off into orders of their own — same customer, quote version, terms, prices,
 * Incoterm, season and priority — each with its own delivery address, PO number and dates. ONE command (orders.manage):
 *
 *   1. the order's row at the version read; its lines planned (factory-domain planSplit: whole lines or some sizes; a line
 *      with a delivery schedule or options moves whole; fee lines, made-to-measure units and lines closed short stay; the
 *      order keeps at least one piece)
 *   2. each part: a new order numbered from the company's SALES_ORDER series, CONFIRMED, quoteVersionId the same, its lines
 *      at the order's unit and size prices with their waterfalls (priced on the order's basis and VAT, each line its cost per
 *      piece), a whole line's delivery schedule copied (the days still ahead), its payment schedule from the terms (no deposit:
 *      the accepted version's deposit stays with the first order), audit and sales_order.created
 *   3. the order keeps the rest: W2a's amendment (orders/amend.ts amendInCommand, its next revision with both snapshots, its
 *      totals, its OPEN payment steps made again; a line left with nothing is removed only when nothing refers to it), without
 *      a re-acceptance (the customer's whole stays the same; s2-lines-tabs: what it had still to accept is asked on this version, or the
 *      wait ends when nothing of it stays here: orders/ask-again.ts), then sales_order.split. owr-s2-ov2b (BLOCKS A11, A13): a line whose
 *      sizes are still to follow moves only sizes; its pieces to follow stay on this order (the amendment's `keptCounts`), with no
 *      size row when every known size moved — never dropped
 *   B-CP-024: between 2 and 3, the customer's prices follow the lines (brand-prices/store.ts carryBrandPricesOnSplit): a unit price
 *      moves with a whole line or is copied to a part of one; a line total of a line that moved or changed, and the order's own
 *      total, are removed (the customer gives them again); each audited under OrderBrandPrice
 */

export interface SplitPartBody {
  readonly lines: readonly SplitLineInput[]
  readonly shipToAddressId?: string | null | undefined
  readonly customerRef?: string | null | undefined
  readonly requestedDate?: BusinessDate | null | undefined
  readonly promiseDate?: BusinessDate | null | undefined
}

export interface SplitBody {
  readonly version: number
  readonly reason?: string | null | undefined
  readonly parts: readonly SplitPartBody[]
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)
const blank = (value: string | null | undefined): string | null => (value === null || value === undefined || value.trim() === '' ? null : value.trim())
const invalid = (issues: Issue[]) => new ValidationError(issues.length === 1 ? issues[0]!.message : 'The order cannot be split like this.', issues, issues.length === 1 ? undefined : 'L’ordine non si può dividere così.')
const priceOf = (value: { toString(): string } | null): string | null => (value === null ? null : priceText(value.toString()))

const HEADER_COLUMNS = {
  incoterm: true,
  incotermPlace: true,
  shipComplete: true,
  priorityLevel: true,
  urgentReason: true,
  seasonId: true,
} as const satisfies Prisma.SalesOrderSelect

/** The delivery address a part names: an ACTIVE address of the customer we approved, as a snapshot. */
async function shipToOf(tools: CommandTools, partyId: string, addressId: string, at: string): Promise<unknown> {
  const row = await tools.tx.partyAddress.findUnique({ where: { id: addressId }, select: { partyId: true, status: true, approvalStatus: true, name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true, contactName: true, phone: true } })
  if (!row || row.partyId !== partyId || row.status !== 'ACTIVE') throw invalid([{ path: at, ...inWords('Not an active delivery address of this customer.', 'Non è un indirizzo di consegna attivo di questo cliente.') }])
  const problem = addressUseSaid(row.approvalStatus)
  if (problem) throw invalid([{ path: at, ...problem }])
  return shipToSnapshot({ name: row.name, line1: row.line1, line2: row.line2, postalCode: row.postalCode, city: row.city, province: row.province, country: row.country, contactName: row.contactName, phone: row.phone })
}

/** The source's lines as the plan reads them (deliveries and options by line). */
async function sourceOf(tools: CommandTools, lines: readonly LineRecord[]) {
  const ids = lines.map((line) => line.id)
  const deliveries = ids.length === 0 ? [] : await tools.tx.salesOrderLineDelivery.findMany({ where: { lineId: { in: ids } }, select: { lineId: true, deliveryDate: true, sizeQuantities: true, quantity: true, note: true }, orderBy: [{ deliveryDate: 'asc' }, { id: 'asc' }] })
  const options = ids.length === 0 ? [] : await tools.tx.salesOrderLineOption.findMany({ where: { lineId: { in: ids } }, select: { lineId: true } })
  const steps = new Map((ids.length === 0 ? [] : await tools.tx.salesOrderLine.findMany({ where: { id: { in: ids } }, select: { id: true, priceSteps: true, priceSource: true, agreedUnitPrice: true } })).map((row) => [row.id, row]))
  return { deliveries, options: new Set(options.map((row) => row.lineId)), steps }
}

/** POST /sales/orders/:orderId/split (see the module's head). */
export async function splitOrder(caller: CommandCaller, orderId: string, body: SplitBody, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const reason = blank(body.reason)
  if (reason !== null && reason.length > ORDERS_DEPTH_LIMITS.splitReason) throw invalid([{ path: 'body/reason', ...inWords(`At most ${ORDERS_DEPTH_LIMITS.splitReason} characters.`, `Al massimo ${ORDERS_DEPTH_LIMITS.splitReason} caratteri.`) }])
  for (const [index, part] of body.parts.entries()) {
    if (part.customerRef && part.customerRef.trim().length > MAX_TEXT.customerRef) throw invalid([{ path: `body/parts/${index}/customerRef`, ...inWords(`At most ${MAX_TEXT.customerRef} characters.`, `Al massimo ${MAX_TEXT.customerRef} caratteri.`) }])
  }
  const askAgain = await askAgainStep(caller, context, order, 'WINDOW') // s2-lines-tabs
  const { result } = await command(caller, { name: 'orders.split', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
    const { tx, now } = tools
    const today = await companyDay(tx, order.companyId, now)
    const locked = await lockOrder(tx, order.id, body.version)
    if (!['CONFIRMED', 'IN_PRODUCTION', 'READY'].includes(locked.status)) throw new ConflictError(`${order.number} is ${locked.status}: an order is split while it is confirmed, in production or ready.`, `${order.number} non si può più dividere: un ordine si divide mentre è confermato, in produzione o pronto.`)
    if (!(await hasOrderSeries(tx, order.companyId))) throw new ConflictError('The company has no active SALES_ORDER number series: an administrator adds one under Numbering, then the order can be split.', 'L’azienda non ha una numerazione attiva per gli ordini: la aggiunge un amministratore in Numerazione, poi l’ordine si può dividere.')
    const fresh = (await readOrder(tx, order.id))!
    const header = await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: HEADER_COLUMNS })
    const lines = await readLines(tx, order.id)
    const facts = await sourceOf(tools, lines)
    const plan = planSplit(
      lines.map((line) => ({ id: line.id, seq: line.seq, kind: line.kind, closedShort: line.closedShortQuantity !== null, takenOut: line.takenOut /* R6 */, sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity })), hasDeliveries: facts.deliveries.some((row) => row.lineId === line.id), hasOptions: facts.options.has(line.id), toFollow: piecesToFollow(line) /* owr-s2-ov2b */ })),
      body.parts.map((part) => ({ lines: part.lines })),
    )
    if (Array.isArray(plan)) throw invalid(plan)
    for (const [index, part] of body.parts.entries()) {
      if (part.promiseDate && part.promiseDate < today) throw invalid([{ path: `body/parts/${index}/promiseDate`, ...inWords('The promise date is today or later.', 'La data promessa è oggi o più avanti.') }])
      if (part.requestedDate && part.requestedDate < today) throw invalid([{ path: `body/parts/${index}/requestedDate`, ...inWords('The requested date is today or later.', 'La data richiesta è oggi o più avanti.') }])
    }
    const open = fresh.reapprovalNeededAt === null ? null : await waitingWithPrices(tx, fresh) // s2-lines-tabs: read before its prices move
    const byId = new Map(lines.map((line) => [line.id, line]))
    const treatment = treatmentOfStored(lines[0]!)
    const actorId = actorIdOf(tools)
    const stamp = { createdAt: now, updatedAt: now, createdById: actorId }
    const made: { id: string; number: string }[] = []
    const carries: SplitCarry[] = [] // B-CP-024

    const toFollow = lines.filter((line) => line.priceToFollow && (plan as SplitPlan).parts.some((part) => part.some((entry) => entry.lineId === line.id)))
    if (toFollow.length > 0) await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY[${PRICE_TO_FOLLOW}]::text[], ${`Split from ${fresh.number}: its price is still to come.`}) AS ok`

    // 2. the new orders.
    for (const [index, part] of body.parts.entries()) {
      const planned = (plan as SplitPlan).parts[index]!
      const drafts: LineDraft[] = planned.map((entry) => {
        const line = byId.get(entry.lineId)!
        const own = new Map(line.sizes.map((size) => [size.size, priceOf(size.unitPrice)]))
        const sizes: SizeRow[] = entry.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: own.get(size.size) ?? null }))
        const pieces = entry.sizes.reduce((sum, size) => sum + size.quantity, 0)
        const unitCost = priceOf(line.unitCost)
        return {
          id: null,
          seq: line.seq,
          kind: 'SIZE_GRID',
          styleId: line.styleId,
          styleRevisionId: line.styleRevisionId,
          colourwayId: line.colourwayId,
          measurementProfileId: null,
          baseSize: line.baseSize,
          description: line.description,
          note: line.note,
          unitPrice: priceText(line.unitPrice.toString()),
          sizes,
          unitCost,
          costAmount: entry.whole ? line.costAmount : scaledCost(unitCost, pieces, fresh.currency),
          changed: true,
        }
      })
      const priced = priceLines(priceBasisOf(fresh.taxMode), fresh.currency, treatment, drafts)
      const id = newId()
      const number = await allocateNumber(tools, { companyId: fresh.companyId, kind: 'SALES_ORDER' }, { type: 'SalesOrder', id })
      const shipTo = part.shipToAddressId ? await shipToOf(tools, fresh.partyId, part.shipToAddressId, `body/parts/${index}/shipToAddressId`) : fresh.shipTo
      const promise = part.promiseDate === undefined ? fresh.promiseDate : part.promiseDate === null ? null : asDay(part.promiseDate)
      await tx.salesOrder.create({
        data: {
          id,
          companyId: fresh.companyId,
          partyId: fresh.partyId,
          number: number.formatted,
          quoteVersionId: fresh.quoteVersionId,
          customerRef: part.customerRef === undefined ? fresh.customerRef : blank(part.customerRef),
          status: 'CONFIRMED',
          orderDate: asDay(today),
          currency: fresh.currency,
          language: fresh.language,
          taxMode: fresh.taxMode,
          billTo: fresh.billTo as Prisma.InputJsonValue,
          shipTo: (shipTo ?? {}) as Prisma.InputJsonValue, // owr-s2-ov3 (BLOCKS A18): to follow → JSON null just below
          incoterm: header.incoterm,
          incotermPlace: header.incotermPlace,
          shipComplete: header.shipComplete,
          paymentTerms: fresh.paymentTerms,
          paymentTermsId: fresh.paymentTermsId,
          requestedDate: part.requestedDate === undefined ? fresh.requestedDate : part.requestedDate === null ? null : asDay(part.requestedDate),
          promiseDate: promise,
          originalPromiseDate: promise,
          priority: fresh.priority,
          priorityLevel: header.priorityLevel,
          urgentReason: header.urgentReason,
          seasonId: header.seasonId,
          noWithdrawal: fresh.noWithdrawal,
          depositRequired: false,
          netAmount: priced.netAmount,
          vatAmount: priced.vatAmount,
          grossAmount: priced.grossAmount,
          costAmount: priced.costAmount,
          internalNote: `Split from ${fresh.number}.${reason ? ` ${reason}` : ''}`.slice(0, MAX_TEXT.internalNote),
          ...stamp,
        },
        select: { id: true },
      })
      // owr-s2-ov3 (BLOCKS A18): the order's delivery address is still to follow and the part names none — so is the part's (JSON null;
      // factory-db exports Prisma's types, not its runtime JsonNull: written in SQL, as a JSON column is cleared elsewhere).
      if (shipTo === null) await tx.$executeRaw`UPDATE "SalesOrder" SET "shipTo" = 'null'::jsonb WHERE "id" = ${id}::uuid`
      for (const [lineIndex, line] of priced.lines.entries()) {
        const source = byId.get(planned[lineIndex]!.lineId)!
        const lineId = newId()
        const { priceSteps: steps, priceSource, agreedUnitPrice } = facts.steps.get(source.id)!
        await tx.salesOrderLine.create({
          data: {
            id: lineId,
            companyId: fresh.companyId,
            orderId: id,
            partyId: fresh.partyId,
            seq: line.seq,
            kind: 'SIZE_GRID',
            quoteLineId: source.quoteLineId,
            styleId: line.styleId,
            styleRevisionId: line.styleRevisionId,
            colourwayId: line.colourwayId,
            baseSize: line.baseSize,
            description: line.description,
            note: line.note,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            // Its price goes with it as it stands: one that is still to come stays to come, never a price of 0.
            priceToFollow: source.priceToFollow,
            priceSource,
            agreedUnitPrice,
            netAmount: line.netAmount,
            vatRatePct: line.vatRatePct,
            vatNature: line.vatNature,
            vatAmount: line.vatAmount,
            unitCost: line.unitCost,
            costAmount: line.costAmount,
            // B-W2b-330: the waterfall goes with the same unit price.
            ...(Array.isArray(steps) ? { priceSteps: steps as Prisma.InputJsonValue } : {}),
            // s2-lines-tabs: what the customer wrote on the line and its own address go with it.
            customerNote: source.customerNote,
            materialText: source.materialText,
            sizeText: source.sizeText,
            ...(source.shipTo === null ? {} : { shipTo: source.shipTo as Prisma.InputJsonValue, shipToAddressId: source.shipToAddressId }),
            ...stamp,
          },
          select: { id: true },
        })
        await tx.salesOrderLineSize.createMany({ data: line.sizes.map((size) => ({ id: newId(), lineId, partyId: fresh.partyId, size: size.size, quantity: size.quantity, unitPrice: size.unitPrice, ...stamp })) })
        carries.push({ fromLineId: source.id, toOrderId: id, toLineId: lineId, whole: planned[lineIndex]!.whole }) // B-CP-024
        // A whole line's delivery schedule goes with it (the days still ahead: B-W2b-294's carry).
        if (planned[lineIndex]!.whole) {
          for (const delivery of facts.deliveries.filter((row) => row.lineId === source.id && row.deliveryDate.toISOString().slice(0, 10) >= today)) {
            await tx.salesOrderLineDelivery.create({ data: { id: newId(), lineId, partyId: fresh.partyId, deliveryDate: delivery.deliveryDate, ...(delivery.sizeQuantities === null ? {} : { sizeQuantities: delivery.sizeQuantities as Prisma.InputJsonValue }), quantity: delivery.quantity, note: delivery.note, createdById: actorId }, select: { id: true } })
          }
        }
      }
      const steps = await makeScheduleInCommand(tools, { id, number: number.formatted, companyId: fresh.companyId, partyId: fresh.partyId, currency: fresh.currency, grossAmount: priced.grossAmount, promiseDate: promise, paymentTermsId: fresh.paymentTermsId }, null)
      tools.audit({
        action: SPLIT_OFF_ACTION,
        recordType: 'SalesOrder',
        recordId: id,
        companyId: fresh.companyId,
        after: { number: number.formatted, splitFrom: fresh.id, splitFromNumber: fresh.number, lineFrom: carries.filter((carry) => carry.toOrderId === id).map((carry) => ({ from: carry.fromLineId, to: carry.toLineId })), quoteVersionId: fresh.quoteVersionId, status: 'CONFIRMED', lines: priced.lines.length, pieces: priced.lines.reduce((sum, line) => sum + line.quantity, 0), netAmount: markMoney('price', priced.netAmount), grossAmount: markMoney('price', priced.grossAmount), costAmount: markMoney('cost', priced.costAmount), milestoneIds: steps },
      })
      const quoteId = fresh.quoteVersionId ? ((await tx.quoteVersion.findUnique({ where: { id: fresh.quoteVersionId }, select: { quoteId: true } }))?.quoteId ?? null) : null
      tools.emit({ type: 'sales_order.created', subject: id, companyId: fresh.companyId, payload: { orderId: id, number: number.formatted, quoteId, versionId: fresh.quoteVersionId, partyId: fresh.partyId, depositRequestIds: [] } })
      made.push({ id, number: number.formatted })
    }

    // B-CP-024: the customer's prices follow the lines that moved (a unit price moves or is copied; a line total, and the order's
    // total, are given again), before the order keeps the rest (the amendment deletes a line left with nothing, and its price).
    await carryBrandPricesOnSplit(tools, fresh, carries)
    // s2-lines-tabs: the files of a line that moved whole go with it (the same files, their category kept); a line moved in part keeps them.
    const moved = await moveFilesInCommand(tools, carries.filter((carry) => carry.whole).map((carry) => ({ from: { recordType: 'SalesOrderLine', recordIds: [carry.fromLineId] }, to: { recordType: 'SalesOrderLine', recordId: carry.toLineId } })))
    if (moved.length > 0) tools.audit({ action: 'orders.splitFiles', recordType: 'SalesOrder', recordId: fresh.id, companyId: fresh.companyId, after: { files: moved.map((file) => ({ fileId: file.fileId, category: file.category, fromLineId: file.from.recordId, toLineId: file.to.recordId })) } })

    // 3. the order keeps the rest (W2a's amendment, no re-acceptance).
    const remaining = (plan as SplitPlan).remaining
    const touched = new Set((plan as SplitPlan).parts.flatMap((part) => part.map((entry) => entry.lineId)))
    // owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes follow, some of its sizes moved, keeps its sizes left and every piece to follow.
    const keptCounts = Object.fromEntries(
      lines.flatMap((line) => {
        const toFollow = piecesToFollow(line)
        const kept = remaining.get(line.id) ?? []
        return touched.has(line.id) && toFollow > 0 ? [[line.id, { pieces: kept.reduce((sum, size) => sum + size.quantity, 0) + toFollow, noSizes: kept.length === 0 }] as const] : []
      }),
    )
    const amendment = await amendInCommand(
      tools,
      context.tenantId,
      fresh,
      {
        version: locked.version,
        reason: reason ?? splitReasonWords(made.map((entry) => entry.number)),
        // A line no part names stays as it is; a line some sizes left keeps the rest (owr-s2-ov2b: one that kept only its pieces to follow
        // is named alone, `keptCounts` drops its size rows).
        lines: lines.filter((line) => remaining.has(line.id)).map((line) => (touched.has(line.id) && !keptCounts[line.id]?.noSizes ? { id: line.id, sizes: remaining.get(line.id)!.map((size) => ({ size: size.size, quantity: size.quantity })) } : { id: line.id })),
        ...(Object.keys(keptCounts).length > 0 ? { keptCounts } : {}),
      },
      // B-SA-042: a split changes nothing the customer ordered (its parts move to new orders): it proposes no work-order change.
      { reacceptance: false, workOrders: 'later', leftOutMoved: true },
    )
    const revision = (await tx.salesOrderAmendment.findUniqueOrThrow({ where: { id: amendment.amendmentId }, select: { revision: true } })).revision
    tools.emit({ type: 'sales_order.split', subject: fresh.id, companyId: fresh.companyId, payload: { orderId: fresh.id, number: fresh.number, newOrderIds: made.map((entry) => entry.id), newNumbers: made.map((entry) => entry.number), amendmentId: amendment.amendmentId, revision, partyId: fresh.partyId /* B-SA-001: the order row read under the lock; the parts keep its customer */ } })
    // s2-lines-tabs: the new order has no version to ask about: both orders' history tells the office what the customer has not accepted.
    const unaccepted = new Set(open ? linesToAccept(open.waiting, open.theirs) : [])
    const since = open?.waiting.filter((change) => asksItself(change, open.waiting)).at(-1)?.revision ?? 0
    for (const { id, number } of made.filter((entry) => carries.some((carry) => carry.toOrderId === entry.id && unaccepted.has(carry.fromLineId)))) {
      for (const recordId of [fresh.id, id]) tools.audit({ action: 'orders.splitNotAccepted', recordType: 'SalesOrder', recordId, companyId: fresh.companyId, after: { revision: since, movedTo: id }, reason: splitNotAcceptedWords(since, number) })
    }
    // s2-lines-tabs: an order that waits for the customer's yes is another version now: asked again, or it stops waiting.
    await askAgain?.(tools)
    return { orderId: fresh.id, amendmentId: amendment.amendmentId, revision, made }
  })
  const view = await recordAfter(caller, result.orderId)
  if (!view) throw new NotFoundError('Sales order not found.')
  return { order: view, amendment: { id: result.amendmentId, revision: result.revision }, orders: result.made }
}
