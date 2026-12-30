import { said, NotFoundError } from '@nexus/factory-domain/core/errors'
import { fromMinorUnits } from '@nexus/factory-domain/core/money'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { paperLanguageOf } from '@nexus/factory-domain/documents/model'
import type { DocumentParty, DocumentReference, PostalAddress } from '@nexus/factory-domain/documents/model'
import { PAPER_AFTER_YES_WORDS } from '@nexus/factory-domain/sales/order-price/second-first'
import { priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import { incotermWords } from '@nexus/factory-domain/sales/quote-terms/rules'
import { customsDescription, prepaymentLineText, prepaymentNames, purposeOf, treatmentOfStored, type ProformaLineInput, type ProformaRecordType, type ProformaSource } from '@nexus/factory-domain/shipping/proforma/rules'
import { Dec, parseDecimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { sellerAbroadOf } from '../../invoicing/abroad'
import { noDepositInvoiceNow } from '../../invoicing/order-vat/facts'
import { companyBankDetails, transferReferenceOf } from '../../sales/deposits/deposits'
import { priceYesOpen } from '../../sales/orders-depth/approval'
import { buyerOnPaper } from '../buyer-on-paper'
// B-OP-042 (order page N6, lines-derived): the orders a shipment carries, as its papers name them.
import { orderPlaceOf, orderReferencesOf, paperOrdersOf, paymentTermsOf } from '../shipments/orders-of'
import { sizeTimes } from '@nexus/factory-domain/product/styles/to-measure'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * What a proforma says, read from its record (B-W2b-391; LOG-058; factory-domain shipping/proforma/rules.ts): the record's
 * company, site and party (for the caller's can() check), and everything the document needs but its number and day. Every
 * read names its columns; one query at a time (a scoped client's transaction has one connection).
 */

export interface ProformaRecord {
  readonly recordType: ProformaRecordType
  readonly recordId: string
  /**
   * The record's own number as people know it (SH-…, the sample round, the order of a deposit): the office's proforma list only
   * (GET /shipping/proformas is office-only), so the office's number; never printed (Q2 = A: the paper names the customer's own).
   */
  readonly label: string
  readonly companyId: string
  readonly siteId: string | null
  readonly partyId: string
}

export interface ProformaFacts extends ProformaRecord {
  /** Why it may have no proforma now (empty: it may), in words. */
  readonly problems: readonly string[]
  readonly source: Omit<ProformaSource, 'number' | 'date'>
}

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)

function postalOf(value: unknown): (PostalAddress & { name?: string | null }) | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const line1 = str(row.line1)
  const postalCode = str(row.postalCode)
  const city = str(row.city)
  const country = str(row.country)
  if (!line1 || !postalCode || !city || !country) return null
  return { line1, line2: str(row.line2), postalCode, city, province: str(row.province), country, name: str(row.name) }
}

/** The buyer as an order or a quote version keeps it (billTo snapshot). */
function partyOfSnapshot(billTo: unknown, fallbackName: string): DocumentParty {
  const snapshot = (billTo && typeof billTo === 'object' ? billTo : {}) as Record<string, unknown>
  const address = postalOf(snapshot.address)
  return {
    name: str(snapshot.legalName) ?? fallbackName,
    address: address ? { line1: address.line1, line2: address.line2 ?? null, postalCode: address.postalCode, city: address.city, province: address.province ?? null, country: address.country } : null,
    vatNumber: str(snapshot.vatNumber),
    fiscalCode: str(snapshot.fiscalCode),
  }
}

/** What a person may add for samples: the value per piece for customs (a decimal) and its currency. */
export interface SampleValue {
  readonly unitValue?: string | undefined
  readonly currency?: string | undefined
}

/** The words of a record nobody has, and of one beyond the reader's customers: the same. */
export const PROFORMA_GONE: Readonly<Record<ProformaRecordType, string>> = Object.freeze({ Shipment: 'Shipment not found.', SampleShipment: 'Sample shipment not found.', DepositRequest: 'Deposit request not found.' })

/** The proforma facts of a record, or 404 when the caller's scope does not reach it. */
export async function proformaFactsOf(db: CommandTx, recordType: ProformaRecordType, recordId: string, asked: SampleValue = {}): Promise<ProformaFacts> {
  if (!isUuid(recordId)) throw new NotFoundError(PROFORMA_GONE[recordType])
  if (recordType === 'Shipment') return shipmentFacts(db, recordId)
  if (recordType === 'SampleShipment') return sampleFacts(db, recordId, asked)
  return depositFacts(db, recordId)
}

/** A shipment (customs): its goods priced as the order sells them, its parcels, weights and origin. */
async function shipmentFacts(db: CommandTx, shipmentId: string): Promise<ProformaFacts> {
  const shipment = await db.shipment.findUnique({ where: { id: shipmentId }, select: { id: true, companyId: true, siteId: true, partyId: true, salesOrderId: true, number: true, status: true, shipTo: true } })
  if (!shipment) throw new NotFoundError(PROFORMA_GONE.Shipment)
  const order = await db.salesOrder.findUnique({
    where: { id: shipment.salesOrderId },
    select: { companyId: true, partyId: true, billTo: true, language: true, currency: true, taxMode: true, paymentTerms: true, incoterm: true, incotermPlace: true },
  })
  // B-OP-042 (order page N6): every order it carries, the first first (references, payment terms, the lines' order).
  const paperOrders = await paperOrdersOf(db, shipment)
  const party = await db.party.findUnique({ where: { id: shipment.partyId }, select: { legalName: true } })
  const lines = await db.shipmentLine.findMany({
    where: { shipmentId },
    select: { salesOrderLineId: true, size: true, quantity: true, workOrderSize: { select: { colourway: { select: { code: true, name: true } }, workOrder: { select: { style: { select: { code: true, name: true, hsCode: true, originCountry: true, netMassKg: true } } } } } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const orderLineIds = [...new Set(lines.map((line) => line.salesOrderLineId))]
  const orderLines = new Map(
    (orderLineIds.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: orderLineIds } }, select: { id: true, /* B-OP-042 */ orderId: true, seq: true, unitPrice: true, priceToFollow: true, vatRatePct: true, vatNature: true, sizes: { select: { size: true, unitPrice: true } } } })).map((row) => [row.id, row]),
  )
  const parcels = await db.parcel.findMany({ where: { shipmentId }, select: { grossWeightKg: true } })
  const live = await db.ddt.findFirst({ where: { shipmentId, cancellations: { none: {} } }, select: { number: true } })
  const language = paperLanguageOf(order?.language)
  const problems: string[] = []
  if (shipment.status === 'CANCELLED') problems.push(said(`${shipment.number} is cancelled: it has no proforma.`, `${shipment.number} è annullata: non ha una proforma.`))
  // A price our own second person has not said yes to stands on no paper for the customer.
  for (const { id } of paperOrders) {
    const open = await priceYesOpen(db, id)
    if (open && !problems.includes(PAPER_AFTER_YES_WORDS[open].en)) problems.push(PAPER_AFTER_YES_WORDS[open].en)
  }

  const abroad = (await sellerAbroadOf(db, shipment.companyId)) !== null
  // One proforma line per order line and price (a size of its own price is a line of its own), sizes in the description.
  const groups = new Map<string, { orderLineSeq: number; code: string; goods: string; sizes: Map<string, number>; quantity: number; unitPrice: string; treatment: ProformaLineInput['treatment'] | null; customs: { hsCode: string | null; originCountry: string | null } }>()
  let netMass = new Dec(0)
  let massKnown = lines.length > 0
  const origins = new Set<string>()
  for (const line of lines) {
    const orderLine = orderLines.get(line.salesOrderLineId)
    const style = line.workOrderSize.workOrder.style
    const colour = line.workOrderSize.colourway
    if (style.netMassKg === null) massKnown = false
    else netMass = netMass.plus(new Dec(style.netMassKg.toString()).times(line.quantity))
    if (style.originCountry) origins.add(style.originCountry.toUpperCase())
    if (!orderLine) {
      problems.push(`${style.code} ${colour.code} ${sizeShown(line.size)}: no order line prices it.`)
      continue
    }
    if (orderLine.priceToFollow) {
      const words = said(`${style.code} ${colour.code}: its price is still to come. Set the price on the order first.`, `${style.code} ${colour.code}: il prezzo deve ancora arrivare. Prima mettilo sull’ordine.`)
      if (!problems.includes(words)) problems.push(words)
      continue
    }
    const unitPrice = (orderLine.sizes.find((size) => size.size === line.size)?.unitPrice ?? orderLine.unitPrice).toString()
    const key = `${orderLine.id}|${unitPrice}`
    const group = groups.get(key) ?? {
      orderLineSeq: orderPlaceOf(paperOrders, orderLine.orderId) + orderLine.seq, // B-OP-042: by order, then line
      code: `${style.code} ${colour.code}`,
      goods: `${style.name}, ${colour.name}`,
      sizes: new Map<string, number>(),
      quantity: 0,
      unitPrice,
      treatment: treatmentOfStored(orderLine.vatRatePct?.toFixed(2) ?? null, orderLine.vatNature, abroad),
      customs: { hsCode: style.hsCode, originCountry: style.originCountry },
    }
    group.sizes.set(line.size, (group.sizes.get(line.size) ?? 0) + line.quantity)
    group.quantity += line.quantity
    groups.set(key, group)
  }
  const vatLater = order !== null && order.taxMode === null
  const proformaLines: ProformaLineInput[] = []
  for (const group of [...groups.values()].sort((a, b) => a.orderLineSeq - b.orderLineSeq)) {
    // Undecided VAT (no tax details yet): the line prints without VAT and the totals say that VAT is added later.
    if (!group.treatment && !vatLater) {
      problems.push(said(`${group.code}: its order line has a VAT the proforma cannot print.`, `${group.code}: la sua riga d’ordine ha un’IVA che la proforma non può stampare.`))
      continue
    }
    const sizes = [...group.sizes].map(([size, quantity]) => sizeTimes(size, quantity, language)).join(', ')
    proformaLines.push({ code: group.code, description: customsDescription(`${group.goods}, ${sizes}`, group.customs, language), quantity: group.quantity, uom: 'PCS', unitPrice: group.unitPrice, treatment: group.treatment })
  }
  const weighed = parcels.length > 0 && parcels.every((parcel) => parcel.grossWeightKg !== null)
  const gross = weighed ? parcels.reduce((sum, parcel) => sum.plus(new Dec(parcel.grossWeightKg!.toString())), new Dec(0)) : null
  const shipTo = postalOf(shipment.shipTo)
  const references: DocumentReference[] = [
    // B-OP-042: one CUSTOMER_ORDER reference per order it carries (its first order is always one of them).
    ...orderReferencesOf(paperOrders, dayOf),
    ...(live ? [{ kind: 'DDT' as const, number: live.number }] : []),
  ]
  return {
    recordType: 'Shipment',
    recordId: shipment.id,
    label: shipment.number,
    companyId: shipment.companyId,
    siteId: shipment.siteId,
    partyId: shipment.partyId,
    problems,
    source: {
      purpose: purposeOf('Shipment'),
      language,
      currency: order?.currency ?? 'EUR',
      party: partyOfSnapshot(order ? await buyerOnPaper(db, order) : null, party?.legalName ?? ''),
      deliverTo: shipTo,
      references,
      lines: proformaLines,
      basis: order ? priceBasisOf(order.taxMode) : 'NET',
      ...(vatLater ? { vatLater: true } : {}),
      paymentTerms: paymentTermsOf(paperOrders) ?? order?.paymentTerms ?? null, // B-OP-042
      deliveryTerms: order ? incotermWords(order.incoterm, order.incotermPlace, language) : null,
      facts: {
        packages: parcels.length > 0 ? parcels.length : null,
        grossWeightKg: gross && gross.greaterThan(0) ? gross.toFixed(4) : null,
        netWeightKg: massKnown && netMass.greaterThan(0) ? netMass.toFixed(4) : null,
        origin: [...origins].sort(),
      },
    },
  }
}

/** A sample shipment (samples): its round's cells, valued by the person (or by the round's charge), for customs. */
async function sampleFacts(db: CommandTx, sampleShipmentId: string, asked: SampleValue): Promise<ProformaFacts> {
  const shipment = await db.sampleShipment.findUnique({ where: { id: sampleShipmentId }, select: { id: true, roundId: true, partyId: true, direction: true, shipToAddressId: true, sentAt: true, carrierName: true } })
  if (!shipment) throw new NotFoundError(PROFORMA_GONE.SampleShipment)
  const round = await db.sampleRound.findUnique({ where: { id: shipment.roundId }, select: { companyId: true, number: true, styleId: true, cells: true, chargeAmountMinor: true, chargeCurrency: true } })
  if (!round) throw new NotFoundError(PROFORMA_GONE.SampleShipment)
  const style = await db.style.findUnique({ where: { id: round.styleId }, select: { code: true, name: true, hsCode: true, originCountry: true, netMassKg: true } })
  const company = await db.company.findUnique({ where: { id: round.companyId }, select: { currency: true } })
  const party = await db.party.findUnique({ where: { id: shipment.partyId }, select: { legalName: true, language: true } })
  const addressId = shipment.shipToAddressId
  const address = addressId
    ? await db.partyAddress.findUnique({ where: { id: addressId }, select: { name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true } })
    : await db.partyAddress.findFirst({ where: { partyId: shipment.partyId }, select: { name: true, line1: true, line2: true, postalCode: true, city: true, province: true, country: true }, orderBy: [{ isDefaultShipTo: 'desc' }, { isDefaultBillTo: 'desc' }, { id: 'asc' }] })
  const cells = Array.isArray(round.cells) ? (round.cells as { colourwayId?: unknown; size?: unknown; quantity?: unknown }[]) : []
  const colourIds = [...new Set(cells.flatMap((cell) => (typeof cell.colourwayId === 'string' ? [cell.colourwayId] : [])))]
  const colours = new Map((colourIds.length === 0 ? [] : await db.colourway.findMany({ where: { id: { in: colourIds } }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
  const language = paperLanguageOf(party?.language)
  const problems: string[] = []
  if (shipment.direction !== 'OUTBOUND') problems.push(said('This sample shipment comes back to us: a proforma goes with samples we send.', 'Questa spedizione di campioni torna da noi: la proforma va con i campioni che mandiamo.'))
  const pieces = cells.reduce((sum, cell) => sum + (typeof cell.quantity === 'number' ? cell.quantity : 0), 0)
  const charged = round.chargeAmountMinor !== null && round.chargeCurrency !== null && round.chargeAmountMinor > 0
  const currency = asked.currency ?? (charged ? round.chargeCurrency! : (company?.currency ?? 'EUR'))
  // The value per piece: the person's, else the round's charge spread over its pieces.
  const value = asked.unitValue !== undefined ? parseDecimal(asked.unitValue) : charged && pieces > 0 ? fromMinorUnits(round.chargeAmountMinor!, round.chargeCurrency!).dividedBy(pieces).toDecimalPlaces(6) : null
  if (value === null || value.isNegative()) problems.push(charged ? said('Give a value per piece for customs.', 'Indica un valore per capo per la dogana.') : said("Give a value per piece for customs: the round is not charged, so the samples have no price of their own.", 'Indica un valore per capo per la dogana: il giro di campioni non si addebita, quindi i campioni non hanno un prezzo loro.'))
  if (charged && asked.currency !== undefined && asked.currency !== round.chargeCurrency) problems.push(said(`The round is charged in ${round.chargeCurrency}: value the samples in it.`, `Il giro di campioni si addebita in ${round.chargeCurrency}: valuta i campioni in questa valuta.`))
  const lines: ProformaLineInput[] = cells.map((cell) => {
    const colour = typeof cell.colourwayId === 'string' ? colours.get(cell.colourwayId) : undefined
    const goods = [style?.name ?? '', colour?.name, typeof cell.size === 'string' ? sizeShown(cell.size) : null].filter(Boolean).join(', ')
    return {
      code: [style?.code, colour?.code].filter(Boolean).join(' ') || null,
      description: customsDescription(goods, { hsCode: style?.hsCode ?? null, originCountry: style?.originCountry ?? null }, language),
      quantity: typeof cell.quantity === 'number' ? cell.quantity : 0,
      uom: 'PCS',
      unitPrice: (value ?? new Dec(0)).toFixed(),
      treatment: null,
    }
  })
  const mass = style?.netMassKg ? new Dec(style.netMassKg.toString()).times(pieces) : null
  return {
    recordType: 'SampleShipment',
    recordId: shipment.id,
    label: round.number,
    companyId: round.companyId,
    siteId: null,
    partyId: shipment.partyId,
    problems,
    source: {
      purpose: purposeOf('SampleShipment'),
      language,
      currency,
      party: { name: party?.legalName ?? '', address: address ? { line1: address.line1, line2: address.line2, postalCode: address.postalCode, city: address.city, province: address.province, country: address.country } : null },
      deliverTo: address?.name ? { line1: address.line1, line2: address.line2, postalCode: address.postalCode, city: address.city, province: address.province, country: address.country, name: address.name } : null,
      references: [{ kind: 'SAMPLE_ROUND', number: round.number }],
      lines,
      basis: 'NET',
      facts: {
        noCommercialValue: !charged,
        netWeightKg: mass && mass.greaterThan(0) ? mass.toFixed(4) : null,
        origin: style?.originCountry ? [style.originCountry.toUpperCase()] : [],
      },
    },
  }
}

/** A deposit request (prepayment): the amount asked, VAT included, at its order's (or quote's) rate, due on its day. */
async function depositFacts(db: CommandTx, depositRequestId: string): Promise<ProformaFacts> {
  const request = await db.depositRequest.findUnique({ where: { id: depositRequestId }, select: { id: true, companyId: true, partyId: true, quoteVersionId: true, orderId: true, kind: true, currency: true, amount: true, dueDate: true, status: true, fiscalDocument: true } })
  if (!request) throw new NotFoundError(PROFORMA_GONE.DepositRequest)
  const order = request.orderId ? await db.salesOrder.findUnique({ where: { id: request.orderId }, select: { number: true, customerRef: true, customerSeq: true, orderDate: true, billTo: true, language: true, paymentTerms: true } }) : null
  const version = request.quoteVersionId ? await db.quoteVersion.findUnique({ where: { id: request.quoteVersionId }, select: { revision: true, billTo: true, language: true, quote: { select: { number: true, customerSeq: true } } } }) : null
  const vatLine = request.orderId
    ? await db.salesOrderLine.findFirst({ where: { orderId: request.orderId }, select: { vatRatePct: true, vatNature: true }, orderBy: { seq: 'asc' } })
    : request.quoteVersionId
      ? await db.quoteLine.findFirst({ where: { versionId: request.quoteVersionId }, select: { vatRatePct: true, vatNature: true }, orderBy: { seq: 'asc' } })
      : null
  const party = await db.party.findUnique({ where: { id: request.partyId }, select: { legalName: true } })
  const language = paperLanguageOf(order?.language ?? version?.language)
  // A paper that asks for a payment says where to pay it.
  const bank = await companyBankDetails(db, request.companyId)
  const abroad = (await sellerAbroadOf(db, request.companyId)) !== null
  // No invoice of its own: from outside Italy, for a business of the EU whose number is checked, or by the rule it was asked with.
  const noDepositInvoice = abroad || request.fiscalDocument === 'NONE' || (await noDepositInvoiceNow(db, request, serverClock.now()))
  const problems: string[] = []
  if (request.status !== 'OPEN') problems.push(request.status === 'PAID' ? (noDepositInvoice ? said('This deposit is paid: the invoice of the goods takes it off.', 'Questo acconto è pagato: lo toglie la fattura della merce.') : said('This deposit is paid: its invoice is the document now.', 'Questo acconto è pagato: ora il documento è la sua fattura.')) : said(`This deposit request is ${request.status.toLowerCase()}: it asks for no payment.`, 'Questa richiesta di acconto non chiede più un pagamento.'))
  // Undecided VAT (no tax details yet): the amount asked, and that VAT is added later.
  const vatLater = vatLine !== null && vatLine.vatRatePct === null
  const treatment = vatLine ? treatmentOfStored(vatLine.vatRatePct?.toFixed(2) ?? null, vatLine.vatNature, abroad) : null
  if (!treatment && !vatLater) problems.push(said('The order has no VAT the proforma can print the payment with.', 'L’ordine non ha un’IVA con cui la proforma possa stampare il pagamento.'))
  // The office's name of the record (its screens only: the proforma list's label), as before.
  const quoteNumber = version ? `${version.quote.number}/${version.revision}` : null
  // Q2 = A (next round PR-12, D6): the paper names the order and the quote by the customer's own numbers, never SO-… or QT-….
  const names = prepaymentNames({
    order: order ? { customerRef: order.customerRef, customerSeq: order.customerSeq, orderDate: dayOf(order.orderDate) } : null,
    quote: version ? { customerSeq: version.quote.customerSeq, revision: version.revision } : null,
  })
  return {
    recordType: 'DepositRequest',
    recordId: request.id,
    label: order?.number ?? quoteNumber ?? '',
    companyId: request.companyId,
    siteId: null,
    partyId: request.partyId,
    problems,
    source: {
      purpose: purposeOf('DepositRequest'),
      language,
      currency: request.currency,
      party: partyOfSnapshot(order ? await buyerOnPaper(db, { companyId: request.companyId, partyId: request.partyId, billTo: order.billTo }) : version?.billTo, party?.legalName ?? ''),
      references: names.references,
      lines: treatment || vatLater
        ? [{ code: null, description: prepaymentLineText(request.kind, names.on, language), quantity: 1, uom: 'PCS', unitPrice: fromMinorUnits(request.amount, request.currency).toFixed(), treatment }]
        : [],
      basis: vatLater ? 'NET' : 'GROSS',
      ...(vatLater ? { vatLater: true } : {}),
      paymentTerms: order?.paymentTerms ?? null,
      facts: { dueDate: dayOf(request.dueDate), ...(noDepositInvoice ? { noDepositInvoice } : {}) },
      payment: bank ? { method: 'MP05', bank, reference: await transferReferenceOf(db, request.id) } : null,
    },
  }
}
