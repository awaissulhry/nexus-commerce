/**
 * One line of an Amazon returns report, whatever its columns are called. The two reports name the same facts in two
 * ways, and until 24 December 2026 only the first was read, so every line of an order we ship was dropped in silence:
 *
 *   Amazon ships (GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA): return-date, order-id, sku, asin, fnsku, product-name,
 *     quantity, fulfillment-center-id, detailed-disposition, reason, status, license-plate-number, customer-comments
 *   we ship (GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE): Order ID, Order date, Return request date, Return request
 *     status, Amazon RMA ID, Merchant RMA ID, Label type, Label cost, Currency code, Return carrier, Tracking ID, Label
 *     to be paid by, ASIN, Merchant SKU, Item Name, Return quantity, Return reason, In policy, Return type, Resolution,
 *     Return delivery date, Order Amount, Order quantity, SafeT …, Refunded Amount
 *
 * A name is compared by its letters and figures only, so "Order ID", "order-id" and "order_id" are one column.
 */
export type AmazonReturnRow = Record<string, string | number | undefined>

export interface ReportLine {
  orderNumber: string | null
  sku: string | null
  quantity: number
  /** The day as the report writes it (part of the line's key). */
  dateText: string | null
  date: Date | null
  reason: string | null
  status: string | null
  comment: string | null
  disposition: string | null
  licensePlate: string | null
  rma: string | null
  deliveredAt: Date | null
  refundedCents: number | null
  currency: string | null
  /** Everything else worth keeping: who pays the label, SAFE-T claim, … (Return.channelData). */
  extra: Record<string, string | number>
}

/** First column that is there wins. */
const COLUMNS = {
  orderNumber: ['orderid', 'amazonorderid'],
  sku: ['sku', 'merchantsku', 'sellersku'],
  quantity: ['quantity', 'returnquantity'],
  date: ['returndate', 'returnrequestdate'],
  reason: ['reason', 'returnreason', 'returnreasoncode'],
  status: ['status', 'returnrequeststatus'],
  comment: ['customercomments', 'buyercomments', 'customercomment'],
  disposition: ['detaileddisposition'],
  licensePlate: ['licenseplatenumber'],
  rma: ['amazonrmaid'],
  deliveredAt: ['returndeliverydate'],
  refunded: ['refundedamount'],
  currency: ['currencycode', 'currency'],
} as const

const EXTRA: Record<string, string> = {
  merchantrmaid: 'merchantRma', labeltype: 'labelType', labelcost: 'labelCost', labeltobepaidby: 'labelPaidBy', labelpaidby: 'labelPaidBy',
  returncarrier: 'carrier', trackingid: 'trackingId', inpolicy: 'inPolicy', returntype: 'returnType', resolution: 'resolution',
  safetclaimid: 'safeTClaimId', safetclaimstate: 'safeTClaimState', safetclaimcreationtime: 'safeTClaimCreatedAt',
  safetclaimreimbursementamount: 'safeTReimbursement', safetactionreason: 'safeTReason', fulfillmentcenterid: 'fulfillmentCenter', asin: 'asin',
}

const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/** "12.50", "12,50" and "1.234,50" → cents. */
export function centsOfText(value: string | null): number | null {
  if (!value) return null
  const text = value.replace(/[^\d.,-]/g, '')
  const n = Number(/,\d{1,2}$/.test(text) ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, ''))
  return Number.isFinite(n) && text ? Math.round(Math.abs(n) * 100) : null
}

/** ISO days, "20-Dec-2026" and the European "20/12/2026". */
export function dayOfText(value: string | null): Date | null {
  if (!value) return null
  const eu = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?:[ T](.*))?$/.exec(value)
  const at = eu ? new Date(`${eu[3]}-${eu[2].padStart(2, '0')}-${eu[1].padStart(2, '0')}T${/^\d{2}:\d{2}/.test(eu[4] ?? '') ? eu[4].slice(0, 5) : '00:00'}:00Z`) : new Date(value)
  return Number.isNaN(at.getTime()) ? null : at
}

export function readReportLine(row: AmazonReturnRow): ReportLine {
  const byName = new Map<string, string>()
  for (const [name, value] of Object.entries(row)) {
    const text = String(value ?? '').trim()
    if (text && !byName.has(key(name))) byName.set(key(name), text)
  }
  const get = (what: keyof typeof COLUMNS): string | null => {
    for (const name of COLUMNS[what]) if (byName.has(name)) return byName.get(name)!
    return null
  }
  const extra: Record<string, string | number> = {}
  for (const [name, as] of Object.entries(EXTRA)) if (byName.has(name)) extra[as] ??= byName.get(name)!
  const refundedCents = centsOfText(get('refunded'))
  if (refundedCents !== null) extra.refundedCents = refundedCents
  const quantity = Math.trunc(Number(get('quantity') ?? 0))
  return {
    orderNumber: get('orderNumber'), sku: get('sku'), quantity: Number.isFinite(quantity) ? quantity : 0,
    dateText: get('date'), date: dayOfText(get('date')), reason: get('reason'), status: get('status'), comment: get('comment'),
    disposition: get('disposition'), licensePlate: get('licensePlate'), rma: get('rma'), deliveredAt: dayOfText(get('deliveredAt')),
    refundedCents, currency: get('currency')?.toUpperCase() ?? null, extra,
  }
}

/** Why a line makes no return, in words for the job log; null when it does. */
export function whyDropped(line: ReportLine): string | null {
  if (!line.orderNumber) return 'no order number'
  if (!line.sku) return 'no SKU'
  if (line.quantity <= 0) return 'no quantity'
  if (!line.dateText && !line.rma && !line.licensePlate) return 'no date'
  return null
}
