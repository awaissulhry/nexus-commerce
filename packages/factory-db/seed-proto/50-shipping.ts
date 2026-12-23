import { createHash } from 'node:crypto'
import { billToOf } from '@nexus/factory-domain/invoicing/document'
import type { FactoryClient } from '../src/client'
import type { Prisma } from '../src/generated/prisma/client'
import type { ProtoContext } from './_proto'

/**
 * The data pack's SHIPPING (lane S2, plan step 7, handed over by the lead 2026-12-02; BUILD-BRIEF.md, the table
 * build/notes/owr-s2-pack-table.md § 7): the prototype's own warehouses (Milan, Rotterdam), the quality release of the garments of the
 * orders that left or are ready (0101, 0102, 0106, 0109 — P core.js:217-229), and their shipments:
 *   0101 (SEED-SO-0111) delivered: SH-0041 SHIPPED → DELIVERED, its DDT with the TRUE next number of SCA's series, a proof of delivery
 *        in the past; the order SHIPPED → DELIVERED; its TD24 invoice ISSUED (the next number of SCA's INVOICE series).
 *   0102 (SEED-SO-0112) at our Milan warehouse waiting for the customer's label: SH-0042 SHIPPED to the warehouse (its leg arrived, no
 *        label, not sent on — guard 202611280101:1027-1141); the order SHIPPED; its TD24 ISSUED.
 *   0106, 0109: READY (30-orders), their garments released, no shipment (Ready to ship: one customer, one shipment possible).
 * Reads: 30-orders' orders and lines; 40-floor's (S5) work orders `wo:01NN:<n>` (COMPLETED) and cells `wo:01NN:<n>:cell[:<size>]`;
 * 20-products' (S4) certificates `cert:<style>` when a style is PPE; the Owner's A1 floor lead (the inspector — never a maker of these
 * work orders: 40-floor names only P's crew and Sam), Olivia (the releaser), Sam (the shipper), SCA's DDT and INVOICE series.
 * Dates: a new number never carries a date before its series' last one (SCA's DDT series was last dated 30 Oct 2026) — so P's 0101,
 * "delivered in March", leaves in mid-November here (named in the walk list).
 */

const ID = { id: true } as const
const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const OWNER_EMAIL = { sam: 'ot.sales@example.com', olivia: 'ot.owner@example.com' } as const
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const dayOf = (moment: Date) => new Date(Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate()))
const isoDay = (moment: Date) => moment.toISOString().slice(0, 10)
const plus = (moment: Date, ms: number) => new Date(moment.getTime() + ms)
const latest = (...moments: Date[]) => new Date(Math.max(...moments.map((moment) => moment.getTime())))
const must = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`seed-proto 50-shipping: ${what} not found (does the lane before it run first?)`)
  return value
}

/** The orders whose garments are released (P: printed and done), their lines and the style each line is of (S4's key). */
const RELEASED: readonly { readonly order: string; readonly lines: readonly { readonly seq: number; readonly style: string; readonly sizes: readonly string[] | null }[] }[] = [
  { order: '0101', lines: [{ seq: 1, style: 'suit-blueWhite', sizes: null }, { seq: 2, style: 'suit-blueWhite', sizes: null }] },
  { order: '0102', lines: [{ seq: 1, style: 'jacket-jacketBlue', sizes: ['M', 'L', 'XL'] }] },
  { order: '0106', lines: [{ seq: 1, style: 'gloves', sizes: ['8', '9', '10'] }] },
  { order: '0109', lines: [{ seq: 1, style: 'jacket-jacketBlue', sizes: ['M', 'L'] }] },
]
/** P's own warehouses (P office.js:53 "Our warehouses"): made-up addresses. */
const WAREHOUSES = [
  { key: 'site:milan', code: 'PROTO-WH-MI', name: 'Milan warehouse', address: { line1: 'Via del Magazzino 1 (made-up)', postalCode: '20100', city: 'Milano', province: 'MI', country: 'IT' } },
  { key: 'site:rotterdam', code: 'PROTO-WH-RT', name: 'Rotterdam warehouse', address: { line1: 'Havenweg 1 (made-up)', postalCode: '3011', city: 'Rotterdam', province: null, country: 'NL' } },
] as const

export interface Who {
  readonly sam: string
  readonly olivia: string
  readonly inspector: string
}
interface Cell {
  readonly id: string
  readonly workOrderId: string
  readonly salesOrderLineId: string
  readonly size: string
  readonly quantity: number
  readonly colourwayId: string
}

export async function run(ctx: ProtoContext): Promise<void> {
  const who = await ctx.inTenant(async (client): Promise<Who> => {
    const byEmail = async (email: string) => must((await client.user.findFirst({ where: { email }, select: ID }))?.id, `the person ${email}`)
    return { sam: await byEmail(OWNER_EMAIL.sam), olivia: await byEmail(OWNER_EMAIL.olivia), inspector: ctx.base('worker:A1:lead') }
  })
  await ctx.inTenant((client) => warehouses(ctx, client, who), who.olivia)
  // The releases first (a shipment line ships only released garments), as Olivia (the office; four eyes with the inspector).
  for (const order of RELEASED) await ctx.inTenant((client) => release(ctx, client, who, order), who.olivia)
  await ctx.inTenant((client) => shipDelivered0101(ctx, client, who), who.sam)
  await ctx.inTenant((client) => shipToWarehouse0102(ctx, client, who), who.sam)
}

async function warehouses(ctx: ProtoContext, client: FactoryClient, who: Who): Promise<void> {
  const at = ctx.ago({ days: 200 })
  for (const site of WAREHOUSES)
    await ctx.put(client, 'Site', site.key, (id) =>
      client.site.create({ data: { id, companyId: ctx.companyA, code: site.code, name: site.name, kind: 'WAREHOUSE', address: { ...site.address }, createdAt: at, updatedAt: at, createdById: who.olivia }, select: ID }),
    )
}

/** The cells of one line's work order (40-floor's keys): one cell for a made-to-measure line, one per size otherwise. */
async function cellsOf(ctx: ProtoContext, client: FactoryClient, order: string, seq: number, sizes: readonly string[] | null): Promise<Cell[]> {
  const keys = sizes === null ? [`wo:${order}:${seq}:cell`] : sizes.map((size) => `wo:${order}:${seq}:cell:${size}`)
  const cells: Cell[] = []
  for (const key of keys) {
    const cell = must(await client.workOrderSize.findUnique({ where: { id: ctx.key(key) }, select: { id: true, workOrderId: true, salesOrderLineId: true, size: true, quantity: true, colourwayId: true } }), `${key} (40-floor)`)
    cells.push({ ...cell, salesOrderLineId: must(cell.salesOrderLineId, `${key}'s order line`) })
  }
  return cells
}

/** One inspection a work order (PASSED by the A1 floor lead), then one release a cell (Olivia, under the style's certificate if PPE). */
export async function release(ctx: ProtoContext, client: FactoryClient, who: Who, spec: (typeof RELEASED)[number]): Promise<void> {
  const model = must(await client.inspection.findUnique({ where: { id: ctx.base('quality:inspection:WO-0001:2') }, select: { inspectionLevel: true, aqlMajor: true, aqlMinor: true, checklist: true } }), "the Owner's model inspection (seed/quality.ts:384)")
  const checklist = (Array.isArray(model.checklist) ? model.checklist : []).map((item) => ({ ...(item as Record<string, unknown>), ok: true, note: null })) as Prisma.InputJsonValue
  const days = spec.order === '0101' ? 24 : spec.order === '0102' ? 11 : spec.order === '0106' ? 5 : 4
  for (const line of spec.lines) {
    const workOrderId = ctx.key(`wo:${spec.order}:${line.seq}`)
    const workOrder = must(await client.workOrder.findUnique({ where: { id: workOrderId }, select: { id: true, siteId: true, styleId: true, status: true } }), `wo:${spec.order}:${line.seq} (40-floor)`)
    const lot = (await client.workOrderSize.findMany({ where: { workOrderId }, select: { quantity: true } })).reduce((sum, cell) => sum + cell.quantity, 0)
    const inspectedAt = ctx.ago({ days, hours: 6 })
    const { id: inspectionId } = await ctx.put(client, 'Inspection', `insp:${spec.order}:${line.seq}`, (id) =>
      client.inspection.create({
        data: { id, companyId: ctx.companyA, siteId: workOrder.siteId, workOrderId, number: `PROTO-INS-${spec.order}-${line.seq}`, lotSize: lot, sampleSize: lot, inspectionLevel: model.inspectionLevel, aqlMajor: model.aqlMajor, aqlMinor: model.aqlMinor, acceptMajor: 0, acceptMinor: 0, inspectorWorkerId: who.inspector, createdAt: inspectedAt, updatedAt: inspectedAt, createdById: who.olivia },
        select: ID,
      }),
    )
    const decidedAt = plus(inspectedAt, HOUR_MS)
    await client.inspection.updateMany({ where: { id: inspectionId, status: 'OPEN' }, data: { checklist, status: 'PASSED', decidedAt, signatureSha256: sha(`proto inspection ${inspectionId}`), updatedAt: decidedAt } })

    const style = must(await client.style.findUnique({ where: { id: workOrder.styleId }, select: { ppeCategory: true } }), `the style of wo:${spec.order}:${line.seq}`)
    const certificateIds = style.ppeCategory === 'NOT_PPE' ? [] : [must(await client.certificate.findUnique({ where: { id: ctx.key(`cert:${line.style}`) }, select: ID }), `cert:${line.style} (20-products)`).id]
    const releasedAt = plus(decidedAt, 2 * HOUR_MS)
    for (const cell of await cellsOf(ctx, client, spec.order, line.seq, line.sizes)) {
      const key = line.sizes === null ? `release:${spec.order}:${line.seq}` : `release:${spec.order}:${line.seq}:${cell.size}`
      await ctx.put(client, 'QualityRelease', key, (id) =>
        client.qualityRelease.create({
          data: { id, number: `PROTO-REL-${spec.order}-${line.seq}${line.sizes === null ? '' : `-${cell.size}`}`, companyId: ctx.companyA, siteId: workOrder.siteId, workOrderId, workOrderSizeId: cell.id, inspectionId, quantity: cell.quantity, certificateIds, releasedById: who.olivia, releasedAt, signatureSha256: sha(`proto release ${id}`), createdAt: releasedAt, createdById: who.olivia },
          select: ID,
        }),
      )
    }
  }
}

/** Company A's sender (as its own DDTs name it) and seller (as its issued invoices do), read from the Owner's documents. */
async function companyFacts(ctx: ProtoContext, client: FactoryClient) {
  const ddt = must(await client.ddt.findFirst({ where: { companyId: ctx.companyA }, orderBy: { issuedAt: 'desc' }, select: { sender: true } }), "a DDT of company A (the Owner's)")
  const invoice = must(await client.invoice.findFirst({ where: { companyId: ctx.companyA, status: { not: 'DRAFT' }, docType: 'TD24' }, orderBy: { issuedAt: 'desc' }, select: { seller: true } }), "an issued TD24 of company A (the Owner's)")
  return { sender: ddt.sender as Prisma.InputJsonObject, seller: invoice.seller as Prisma.InputJsonValue }
}

interface Leaving {
  readonly order: string
  readonly shipmentKey: string
  readonly number: string
  /** The moment the goods leave (its DDT's date). */
  readonly leftAt: Date
  readonly shipTo: Prisma.InputJsonValue
  readonly recipient: Prisma.InputJsonValue
  readonly destination: Prisma.InputJsonValue | null
  readonly reason: 'SALE' | 'TRANSFER'
  readonly warehouseSiteId: string | null
}

/** A shipment of one order's released garments: DRAFT (+ the warehouse leg) → parcel + lines → PACKED → its DDT → SHIPPED → order SHIPPED. */
async function ship(ctx: ProtoContext, client: FactoryClient, who: Who, leaving: Leaving, lines: readonly { readonly seq: number; readonly sizes: readonly string[] | null }[]): Promise<{ readonly shipmentId: string; readonly ddtId: string }> {
  const order = must(await client.salesOrder.findUnique({ where: { id: ctx.key(`order:${leaving.order}`) }, select: { id: true, partyId: true, number: true, customerRef: true, orderDate: true } }), `order:${leaving.order} (30-orders)`)
  const draftAt = plus(leaving.leftAt, -6 * HOUR_MS)
  const { id: shipmentId } = await ctx.put(client, 'Shipment', leaving.shipmentKey, (id) =>
    client.shipment.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, partyId: order.partyId, salesOrderId: order.id, number: leaving.number, shipTo: leaving.shipTo, transportBy: 'SENDER', createdAt: draftAt, updatedAt: draftAt, createdById: who.sam }, select: ID }),
  )
  if (leaving.warehouseSiteId) {
    const warehouseSiteId = leaving.warehouseSiteId
    await ctx.put(client, 'ShipmentWarehouseLeg', `${leaving.shipmentKey}:leg`, (id) =>
      client.shipmentWarehouseLeg.create({ data: { id, companyId: ctx.companyA, siteId: ctx.siteA1, partyId: order.partyId, shipmentId, warehouseSiteId, createdAt: draftAt, updatedAt: draftAt, createdById: who.sam }, select: ID }),
    )
  }
  const cells = (await Promise.all(lines.map((line) => cellsOf(ctx, client, leaving.order, line.seq, line.sizes)))).flat()
  const pieces = cells.reduce((sum, cell) => sum + cell.quantity, 0)
  const gross = (1.5 * pieces + 0.5).toFixed(4)
  const net = (1.2 * pieces).toFixed(4)
  const { id: parcelId } = await ctx.put(client, 'Parcel', `${leaving.shipmentKey}:parcel:1`, (id) =>
    client.parcel.create({ data: { id, siteId: ctx.siteA1, partyId: order.partyId, shipmentId, seq: 1, grossWeightKg: gross, lengthCm: '60.00', widthCm: '40.00', heightCm: '25.00', createdAt: draftAt, updatedAt: draftAt, createdById: who.sam }, select: ID }),
  )
  for (const [index, cell] of cells.entries())
    await ctx.put(client, 'ShipmentLine', `${leaving.shipmentKey}:line:${index + 1}`, (id) =>
      client.shipmentLine.create({ data: { id, siteId: ctx.siteA1, partyId: order.partyId, shipmentId, parcelId, workOrderId: cell.workOrderId, workOrderSizeId: cell.id, salesOrderLineId: cell.salesOrderLineId, size: cell.size, quantity: cell.quantity, createdAt: draftAt, updatedAt: draftAt, createdById: who.sam }, select: ID }),
    )
  const packedAt = plus(leaving.leftAt, -2 * HOUR_MS)
  await client.shipment.updateMany({ where: { id: shipmentId, status: 'DRAFT' }, data: { status: 'PACKED', packedAt, updatedAt: packedAt } })

  // Its DDT: the TRUE next number of SCA's DDT series (the series row moves on — BUILD-BRIEF rule 9), recorded as allocateNumber does.
  const { sender } = await companyFacts(ctx, client)
  const seriesId = ctx.base('series:A:DDT:MAIN:2026')
  const styles = new Map((await client.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true, style: { select: { code: true, name: true } } } })).map((row) => [row.id, row.style] as const))
  const ddtLines = cells.map((cell, index) => ({ seq: index + 1, description: `${styles.get(cell.salesOrderLineId)?.name ?? 'Garment'} ${styles.get(cell.salesOrderLineId)?.code ?? ''}, size ${cell.size} (made-up test data)`.replace(/\s+,/, ','), quantity: String(cell.quantity), uom: 'PCS', salesOrderLineId: cell.salesOrderLineId, size: cell.size, serials: [] }))
  const ddtKey = `${leaving.shipmentKey}:ddt`
  const { id: ddtId } = await ctx.put(client, 'Ddt', ddtKey, async (id) => {
    const series = must(await client.numberSeries.findUnique({ where: { id: seriesId }, select: { lastIssuedDate: true } }), "SCA's DDT series")
    const documentDate = dayOf(latest(leaving.leftAt, series.lastIssuedDate ?? leaving.leftAt))
    const { nextValue } = await client.numberSeries.update({ where: { id: seriesId }, data: { nextValue: { increment: 1 }, lastIssuedDate: documentDate, version: { increment: 1 }, updatedAt: leaving.leftAt }, select: { nextValue: true } })
    const value = nextValue - 1
    const number = `${value}/${documentDate.getUTCFullYear()}`
    await client.ddt.create({
      data: {
        id, companyId: ctx.companyA, siteId: ctx.siteA1, partyId: order.partyId, shipmentId, numberSeriesId: seriesId, number, documentDate, reason: leaving.reason, transportBy: 'SENDER', language: 'it', transportMode: 'ROAD',
        startAt: leaving.leftAt, appearance: 'A cardboard box (made-up)', packages: 1, grossWeightKg: gross, netWeightKg: net, freight: 'FREE', sender, recipient: leaving.recipient, ...(leaving.destination ? { destination: leaving.destination } : {}),
        lines: ddtLines, documentRefs: [{ kind: 'CUSTOMER_ORDER', number: order.customerRef ?? order.number, date: isoDay(order.orderDate) }], issuedAt: leaving.leftAt, createdById: who.sam,
      },
      select: ID,
    })
    await ctx.put(client, 'NumberAllocation', `${ddtKey}:number`, (allocationId) =>
      client.numberAllocation.create({ data: { id: allocationId, companyId: ctx.companyA, seriesId, kind: 'DDT', value, formatted: number, documentDate, recordType: 'Ddt', recordId: id, allocatedAt: leaving.leftAt, allocatedById: who.sam, requestId: `proto-${ddtKey}` }, select: ID }),
    )
  })
  await client.shipment.updateMany({ where: { id: shipmentId, status: 'PACKED' }, data: { status: 'SHIPPED', shippedAt: leaving.leftAt, updatedAt: leaving.leftAt, transportMode: 'ROAD' } })
  // All its goods left: the order is SHIPPED (the API's followMoves — a shipment to our warehouse counts as left).
  await client.salesOrder.updateMany({ where: { id: order.id, status: 'READY' }, data: { status: 'SHIPPED', updatedAt: leaving.leftAt, version: { increment: 1 } } })
  return { shipmentId, ddtId }
}

/** The order's goods invoice (TD24 on its DDT), ISSUED with the next number of SCA's INVOICE series. */
async function invoice(ctx: ProtoContext, client: FactoryClient, who: Who, orderKey: string, ddtId: string, issuedAt: Date): Promise<void> {
  const order = must(await client.salesOrder.findUnique({ where: { id: ctx.key(orderKey) }, select: { id: true, partyId: true, taxMode: true, paymentTermsId: true } }), `${orderKey} (30-orders)`)
  const party = must(await client.party.findUnique({ where: { id: order.partyId }, select: { legalName: true } }), 'the order\'s customer')
  const identity = await client.partyTaxIdentity.findFirst({ where: { partyId: order.partyId }, orderBy: { validFrom: 'desc' }, select: { country: true, taxMode: true, vatNumber: true, fiscalCode: true, sdiRecipientCode: true, pec: true } })
  const seat = await client.partyAddress.findFirst({ where: { partyId: order.partyId, status: 'ACTIVE', kinds: { hasSome: ['REGISTERED', 'BILL_TO'] } }, orderBy: { createdAt: 'asc' }, select: { line1: true, line2: true, postalCode: true, city: true, province: true, country: true } })
  const { billTo, issues } = billToOf({ legalName: party.legalName, identity, address: seat })
  if (!billTo) throw new Error(`seed-proto 50-shipping: ${orderKey} cannot be invoiced: ${issues.map((issue) => issue.message).join('; ')}`)
  const shipped = await client.shipmentLine.findMany({ where: { shipment: { salesOrderId: order.id } }, orderBy: { createdAt: 'asc' }, select: { salesOrderLineId: true, size: true, quantity: true } })
  const lines = await client.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true, unitPrice: true, vatRatePct: true, vatNature: true, style: { select: { code: true, name: true } } } })
  const it = order.taxMode === 'IT_B2B'
  const legalRef = it ? null : 'Art. 41 D.L. 331/1993 (made-up test data)'
  const invoiceLines = shipped.map((row, index) => {
    const line = must(lines.find((entry) => entry.id === row.salesOrderLineId), 'the shipped line')
    const net = Math.round(Number(line.unitPrice) * 100) * row.quantity
    return { seq: index + 1, line, size: row.size, quantity: row.quantity, net, vat: Math.round((net * Number(line.vatRatePct)) / 100) }
  })
  const netTotal = invoiceLines.reduce((sum, row) => sum + row.net, 0)
  const vatTotal = invoiceLines.reduce((sum, row) => sum + row.vat, 0)
  const rate = it ? '22.00' : '0.00'
  const terms = order.paymentTermsId ? await client.paymentTerms.findUnique({ where: { id: order.paymentTermsId }, select: { id: true, code: true, instalments: true } }) : null
  const days = (Array.isArray(terms?.instalments) ? (terms!.instalments as { from?: string; days?: number }[]) : []).find((step) => step.from === 'INVOICE')?.days ?? 30
  const key = `invoice:${orderKey.replace('order:', '')}`
  const { id: invoiceId } = await ctx.put(client, 'Invoice', key, (id) =>
    client.invoice.create({
      data: {
        id, companyId: ctx.companyA, buyerPartyId: order.partyId, docType: 'TD24', priceBasis: 'NET', billTo: billTo as unknown as Prisma.InputJsonValue, netTotal, vatTotal, grossTotal: netTotal + vatTotal,
        vatSummary: [{ rate, nature: it ? null : 'N3.2', legalRef, taxable: netTotal, vat: vatTotal, rounding: 0 }],
        paymentTerms: { condition: 'TP02', installments: [{ method: 'MP05', amount: netTotal + vatTotal, dueDate: isoDay(plus(issuedAt, days * DAY_MS)) }], ...(terms ? { source: { kind: 'TERMS', termsId: terms.id, code: terms.code } } : {}) },
        salesOrderId: order.id, createdAt: issuedAt, updatedAt: issuedAt, createdById: who.olivia,
      },
      select: ID,
    }),
  )
  for (const row of invoiceLines)
    await ctx.put(client, 'InvoiceLine', `${key}:line:${row.seq}`, (id) =>
      client.invoiceLine.create({
        data: { id, invoiceId, buyerPartyId: order.partyId, seq: row.seq, kind: 'GOODS', description: `${row.line.style.name} ${row.line.style.code}, size ${row.size} (made-up test data)`, itemCode: row.line.style.code, quantity: row.quantity.toFixed(4), uom: 'PZ', unitPrice: String(row.line.unitPrice), netAmount: row.net, vatRatePct: rate, ...(it ? {} : { vatNature: 'N3.2', vatLegalRef: legalRef }), salesOrderLineId: row.line.id, size: row.size, ddtId, createdAt: issuedAt, updatedAt: issuedAt, createdById: who.olivia },
        select: ID,
      }),
    )
  // The number (as allocateNumber takes it) and the issue — once: a second run finds it ISSUED.
  const draft = await client.invoice.findUnique({ where: { id: invoiceId }, select: { status: true } })
  if (draft?.status !== 'DRAFT') return
  const seriesId = ctx.base('series:A:INVOICE:MAIN:2026')
  const series = must(await client.numberSeries.findUnique({ where: { id: seriesId }, select: { lastIssuedDate: true } }), "SCA's INVOICE series")
  const issueDate = dayOf(latest(issuedAt, series.lastIssuedDate ?? issuedAt))
  const { nextValue } = await client.numberSeries.update({ where: { id: seriesId }, data: { nextValue: { increment: 1 }, lastIssuedDate: issueDate, version: { increment: 1 }, updatedAt: issuedAt }, select: { nextValue: true } })
  const value = nextValue - 1
  const number = `FT-${issueDate.getUTCFullYear()}-${String(value).padStart(5, '0')}`
  await ctx.put(client, 'NumberAllocation', `${key}:number`, (id) =>
    client.numberAllocation.create({ data: { id, companyId: ctx.companyA, seriesId, kind: 'INVOICE', value, formatted: number, documentDate: issueDate, recordType: 'Invoice', recordId: invoiceId, allocatedAt: issuedAt, allocatedById: who.olivia, requestId: `proto-${key}` }, select: ID }),
  )
  const { seller } = await companyFacts(ctx, client)
  await client.invoice.updateMany({ where: { id: invoiceId, status: 'DRAFT' }, data: { status: 'ISSUED', numberSeriesId: seriesId, number, year: issueDate.getUTCFullYear(), issueDate, issuedAt, issuedById: who.olivia, partyId: order.partyId, seller, version: 2, updatedAt: issuedAt } })
}

/** The first moment the pack's next DDT may carry: never before its series' last date (rule: a number never goes back in time). */
async function leaveAt(ctx: ProtoContext, client: FactoryClient, wanted: Date, after: Date | null): Promise<Date> {
  const series = await client.numberSeries.findUnique({ where: { id: ctx.base('series:A:DDT:MAIN:2026') }, select: { lastIssuedDate: true } })
  const floor = series?.lastIssuedDate ? plus(series.lastIssuedDate, 9 * HOUR_MS) : wanted
  return latest(wanted, floor, after ?? wanted)
}

/** 0101 (SEED-SO-0111): SH-0041 to the customer, delivered three days later with a proof of delivery; the order DELIVERED; its TD24. */
async function shipDelivered0101(ctx: ProtoContext, client: FactoryClient, who: Who): Promise<void> {
  const order = must(await client.salesOrder.findUnique({ where: { id: ctx.key('order:0101') }, select: { shipTo: true, billTo: true } }), 'order:0101 (30-orders)')
  const existing = await client.shipment.findUnique({ where: { id: ctx.key('ship:SH-0041') }, select: { shippedAt: true } })
  const leftAt = existing?.shippedAt ?? (await leaveAt(ctx, client, ctx.ago({ days: 20 }), null))
  const deliveredAt = new Date(Math.min(plus(leftAt, 3 * DAY_MS).getTime(), ctx.ago({ hours: 2 }).getTime()))
  const billTo = order.billTo as { legalName?: string; vatNumber?: string | null; address?: Prisma.InputJsonValue }
  const { shipmentId, ddtId } = await ship(
    ctx,
    client,
    who,
    { order: '0101', shipmentKey: 'ship:SH-0041', number: 'SH-0041', leftAt, shipTo: order.shipTo as Prisma.InputJsonValue, recipient: { name: billTo.legalName ?? 'Seed Racing', address: billTo.address ?? null, vatNumber: billTo.vatNumber ?? null }, destination: order.shipTo as Prisma.InputJsonValue, reason: 'SALE', warehouseSiteId: null },
    [{ seq: 1, sizes: null }, { seq: 2, sizes: null }],
  )
  await client.shipment.updateMany({ where: { id: shipmentId, status: 'SHIPPED' }, data: { status: 'DELIVERED', deliveredAt, podSignedBy: 'A made-up receiver', podAt: deliveredAt, updatedAt: deliveredAt } })
  await client.salesOrder.updateMany({ where: { id: ctx.key('order:0101'), status: 'SHIPPED' }, data: { status: 'DELIVERED', deliveredAt, updatedAt: deliveredAt, version: { increment: 1 } } })
  await invoice(ctx, client, who, 'order:0101', ddtId, plus(leftAt, DAY_MS))
}

/** 0102 (SEED-SO-0112): SH-0042 to our Milan warehouse — arrived, no label from the customer, not sent on; the order SHIPPED; its TD24. */
async function shipToWarehouse0102(ctx: ProtoContext, client: FactoryClient, who: Who): Promise<void> {
  const milan = WAREHOUSES[0]
  const warehouseSiteId = ctx.key(milan.key)
  const first = await client.ddt.findUnique({ where: { id: ctx.key('ship:SH-0041:ddt') }, select: { issuedAt: true } })
  const existing = await client.shipment.findUnique({ where: { id: ctx.key('ship:SH-0042') }, select: { shippedAt: true } })
  const leftAt = existing?.shippedAt ?? (await leaveAt(ctx, client, ctx.ago({ days: 8 }), first ? plus(first.issuedAt, HOUR_MS) : null))
  const { sender } = await companyFacts(ctx, client)
  // The API's warehouseShipTo: the warehouse's address; the DDT's recipient is the company itself there (a TRANSFER while not arrived).
  const shipTo = { name: milan.name, ...milan.address }
  const { shipmentId, ddtId } = await ship(
    ctx,
    client,
    who,
    { order: '0102', shipmentKey: 'ship:SH-0042', number: 'SH-0042', leftAt, shipTo, recipient: { ...sender, address: { ...milan.address } }, destination: null, reason: 'TRANSFER', warehouseSiteId },
    [{ seq: 1, sizes: ['M', 'L', 'XL'] }],
  )
  const arrivedAt = new Date(Math.min(plus(leftAt, 2 * DAY_MS).getTime(), ctx.ago({ hours: 3 }).getTime()))
  await client.shipmentWarehouseLeg.updateMany({ where: { shipmentId, arrivedAt: null }, data: { arrivedAt, arrivedById: who.sam, version: { increment: 1 }, updatedAt: arrivedAt } })
  await invoice(ctx, client, who, 'order:0102', ddtId, plus(leftAt, DAY_MS))
}
