/**
 * Buying — what the server answers (routes/buying.routes.ts). An amount that is not in the answer (`undefined`) is hidden
 * from this person; `null` is not known. `buyingWords.ts` says both in words, so neither ever becomes 0.
 */
export type Cents = number | null | undefined
export type Language = 'en' | 'it' | 'zh'

export type OrderState = 'draft' | 'waits_for_yes' | 'not_sent' | 'sent' | 'confirmed' | 'new_date' | 'declined' | 'on_the_way' | 'partly_received' | 'received' | 'cancelled'
export type OrderGroup = 'to-send' | 'with-supplier' | 'on-the-way' | 'received' | 'cancelled'
export type OrderView = 'to-send' | 'with-supplier' | 'late' | 'on-the-way' | 'received' | 'all' | 'trash'
export type MailWord = 'ready' | 'no_price' | 'no_mail' | 'change_not_told' | 'change_failed' | 'over_limit' | 'no_supplier' | 'no_address' | 'no_date' | 'off' | 'failed' | 'going' | 'sent' | 'opened' | 'not_opened' | 'by_hand'
export type NextKind = 'pick_supplier' | 'add_price' | 'add_email' | 'send' | 'send_again' | 'by_hand' | 'message' | 'accept_date' | 'change' | 'receive' | 'invoice' | 'check_invoice' | 'order_again' | 'restore'
export interface Photo { name: string; colour: string | null; photoUrl: string | null }

export interface OrderRow {
  id: string; number: string; version: number; kind: string
  supplier: { id: string; name: string; country: string | null; contact: string | null; email: string | null } | null
  warehouse: { id: string; name: string; city: string | null } | null
  state: OrderState; group: OrderGroup; next: NextKind; sentAt: string | null; arrives: string | null
  mail: { word: MailWord; at: string | null; to: string | null; reason: string | null; days: number | null }
  answer: { word: 'not_asked' | 'none' | 'yes' | 'other_date' | 'no'; at: string | null; by: string | null; date: string | null; reason: string | null }
  due: { date: string | null; lateDays: number; cameLateDays: number | null; cameAt: string | null }
  invoice: { state: 'missing' | 'matches' | 'differs' | 'checked'; expectedCents?: Cents; differenceCents?: Cents } | null
  sentBackReason: string | null
  products: Photo[]; productCount: number; pieces: number; received: number; closedShort: number
  totalCents?: Cents; currency: string; euroCents?: Cents
  /** Lines with pieces and without a price. Stands there for people who may not see a price. */
  unpricedLines: number
  /** Pieces that are here and count at an estimate, because the rate or the price was not known. */
  costNotSure: number
  made: { at: string; source: string | null; by: string | null }
  deleted: { at: string; by: string | null } | null
}
export interface CurrencySum { currency: string; orders?: number; cents?: Cents; euroCents?: Cents }
export interface Board {
  rows: OrderRow[]; total: number; page: number; pageSize: number; view: OrderView
  counts: Record<OrderView, number> & { repeat: number }
  numbers: {
    open: CurrencySum[]; onTheWay: { orders: number; pieces: number; next: string | null }; late: { orders: number; longestDays: number; longest: { id: string; number: string } | null }
    receivedThisMonth: { orders: number; byCurrency: CurrencySum[]; lastMonth: number }; invoices: { missing: number; differ: number }
    openNotPriced: number; costNotSure: { orders: number; pieces: number; /** Of the pieces: those that came in before Nexus could say so. */ earlier: number }
  }
  rates: Rate[]; readAt: string
}
export interface Rate { currency: string; perEuro: number | null }

/** One size of a product, with what sold, what is here and what is on the way. */
export interface SizeCell {
  itemId?: string | null; productId: string | null; sku: string; label: string; quantity: number; unitCostCents?: Cents
  /** A person marked it: it costs 0 on purpose. */
  freeOfCharge?: boolean
  /** The server knows no price for it; stands there for people who may not see prices. */
  noPrice?: boolean
  /** What stands in the field while it is typed, or while it cannot be read (typedWhole, typedCents). */
  typed?: string; costTyped?: string
  suggested?: boolean; minimum?: number | null; casePack?: number | null; theirNumber?: string | null; note?: string | null
  received?: number; closedShort?: number
  sold?: number; here?: number; own?: number; fba?: number; toFba?: number; way?: number; nextArrival?: string | null
}
export interface SizeRow { key: string; name: string; colour: string | null; sku: string; photoUrl: string | null; unitCostCents?: Cents; costPerSize?: boolean; lastCostCents?: Cents; lastCostAt?: string | null; /** As in a cell: the text in "Pieces" and in "Cost each". */ totalTyped?: string; costTyped?: string; cells: SizeCell[] }
export interface PlanBlock {
  key: string; order: { id: string; number: string; version: number; status: string } | null
  supplier: { id: string; name: string; country: string | null; contact: string | null; active: boolean; minOrderCents?: Cents; days: number }
  currency: string; warehouseId: string | null; date: string | null; emailTo: string | null; language: Language; paymentTerms?: string | null; notes: string | null
  shipToAddress: unknown; loose: Array<{ sku: string; name: string; quantity: number; unitCostCents?: Cents; freeOfCharge?: boolean; noPrice?: boolean; costTyped?: string }>
  /** Prices that stand in euro at a supplier who sells in another currency: nobody said yet what they are. */
  oldPrices?: number
  rows: SizeRow[]; waiting: Array<{ orderId: string; number: string; pieces: number }>; suggestions: string[]; more: Array<{ key: string; name: string; colour: string | null; productIds: string[] }>
}
export interface Plan {
  blocks: PlanBlock[]; withoutSupplier: Array<{ id: string; name: string; sku: string }>; notFound: string[]
  warehouses: Array<{ id: string; name: string; city: string | null; isDefault: boolean }>; soldDays: number
  limit: { always: boolean; euroCents?: Cents; limitCents?: Cents; askedPerson: string | null; mayApprove: boolean }
  rates: Rate[]; ratesOf: string | null; mail: { on: boolean; switch: string }
}
export interface PlanAsk { productIds?: string[]; supplierIds?: string[]; orderIds?: string[]; again?: boolean; listId?: string; quantities?: Record<string, number>; forSupplier?: { supplierId: string; productIds?: string[]; lines?: FileLine[] } }
export interface FileLine { sku: string; quantity: number; unitCostCents?: number | null }

export interface MailResult {
  state: 'WAITING' | 'SENT' | 'FAILED' | 'OFF' | 'NO_ADDRESS'; reason: string | null; reasonWords: string | null; already: boolean; to: string | null
  language: Language; text: string; english: string | null; fullText?: string; fullEnglish?: string | null; /** Not there for who may not see the money: the link shows every price. */ link?: string; linkUntil: string; at: string | null; withPdf: boolean
}
export interface SendResult {
  key?: string; orderId: string | null; number: string | null; version?: number | null; supplier: { id: string; name: string } | null; pieces: number; totalCents?: Cents; currency: string
  outcome: 'SENT' | 'WAITS_FOR_YES' | 'NOT_SENT' | 'DRAFT' | 'REFUSED'; title: string; words: string; code: string | null; limitCents?: Cents; asked: { to: string | null; name: string | null; mailed: boolean } | null; mail: MailResult | null
}

export interface OrderCosts {
  currency: string; split: 'value' | 'pieces' | 'weight'; noWeight: string[]; rate: { perEuro: number | null; source: 'delivery' | 'stored' | null; at: string | null; missing: string[] }
  extrasEuroCents?: { shipping: number; customs: number; duties: number; insurance: number }; pieces: number; counted: 'ordered' | 'received'; piecesHere: number
  /** Lines without a price: the real cost is not known. */
  noPrice: string[]; piecesNotSure: number; notSure: string[]
  /** Goods that came in without a rate or a price before Nexus could say so, one part for each reason. Their cost changes only by a person's press. newCents null: the rate or the price is still missing. */
  earlier: Array<{ why: 'NO_RATE' | 'NO_PRICE'; skus: string[]; pieces: number; left: number; cameAt: string; /** The delivery has a rate by now. */ rated: boolean; nowCents?: Cents; newCents?: Cents }>
  piece?: { goods: number; shipping: number; customs: number; duties: number; insurance: number; total: number } | null
  changes: Array<{ key: string; name: string; colour: string | null; photoUrl: string | null; pieces: number; nowCents?: Cents; newCents?: Cents; differenceCents?: Cents; priceCents: number | null; profitNowCents?: Cents; profitNewCents?: Cents }>
  usedAt: string | null; piecesAtOldCost: number
  arrivals: Array<{ id: string; reference: string | null; status: string; expectedAt: string | null; arrivedAt: string | null; carrier: string | null; tracking: string | null; trackingUrl: string | null; expected: number; received: number }>
}
export interface OrderFile { id: string; name: string | null; kind?: string; bytes: number | null; at: string; by: string | null; /** null: a paper that says what we pay (invoice, proforma, quote, contract, mail), for a person who may not see that. */ href: string | null }
export interface OrderWindow extends OrderRow {
  editable: boolean; rows: SizeRow[]
  details: {
    warehouseId: string | null; date: string | null; language: Language; languages: Record<string, string>; emailTo: string | null; paymentTerms?: string | null; notes: string | null; theirNumber: string | null
    shipToAddress: unknown; deliverTo: { city: string | null; country: string | null; lines: string[] } | null; minOrderCents?: Cents
    tax: { rule: 'VAT' | 'REVERSE_CHARGE' | 'IMPORT'; ivaRateBp: number; totalNetCents?: Cents; ivaCents?: Cents; totalGrossCents?: Cents } | null
  }
  supplierCard: { id: string; name: string; country: string | null; contact: string | null; phone: string | null; whatsapp: string | null; active: boolean } | null
  /** `approveCents`: the total of this order, for the person who gives the second yes. */
  yes: { approveCents?: Cents; needed: boolean; reason: 'ALWAYS' | 'LIMIT' | 'NO_RATE' | 'NO_PRICE' | null; limitCents?: Cents; euroCents?: Cents; mayApprove: boolean; askedPerson: string | null; sendsAfter: boolean }
  link: { href: string; until: string } | null; /** Until when their link works; the link itself is only for who may send it. */ linkUntil: string | null; newLinkAsked: string | null; mailOn: boolean; pdfHref: string
  costs: OrderCosts
  invoiceForm: {
    state: 'missing' | 'matches' | 'differs' | 'checked'; expectedCents?: Cents; differenceCents?: Cents; number: string | null; cents?: Cents; date: string | null; dueAt: string | null; note: string | null
    savedAt: string | null; checkedAt: string | null; checkedBy: string | null; file: OrderFile | null; fileHeld: string | null
  }
  messages: Array<{ id: string; from: 'us' | 'supplier'; channel: string; kind: string | null; subject: string | null; body: string; amountCents?: Cents; currency: string | null; language: string | null; to: string | null; at: string; by: string | null; state: string | null; reason: string | null }>
  comments: Array<{ id: string; body: string; at: string; by: string | null }>
  files: OrderFile[]
  changes: Array<{
    id: string; version: number; at: string; by: string | null; reason: string | null; fromCents?: Cents; toCents?: Cents
    lines: Array<{ sku: string; piecesFrom: number; piecesTo: number; costFromCents?: Cents; costToCents?: Cents }>; head: { from: Record<string, unknown>; to: Record<string, unknown> }
    supplier: { state: 'open' | 'not_told' | 'waits' | 'yes' | 'no' | 'cancelled' | 'replaced' | 'never_asked'; at: string | null }
  }>
  history: Array<{ key: 'made' | 'asked' | 'approved' | 'sent' | 'opened' | 'answered' | 'received' | 'cost_used' | 'cancelled'; at: string; by: string | null; detail: string | null }>
}

export interface SupplierRow {
  id: string; name: string; countryCode: string | null; country: string | null; currency: string; language: Language; contact: string | null; email: string | null; days: number
  finished: number; onTimePercent: number | null; lateByDays: number | null; spend: { byCurrency: CurrencySum[]; euroCents?: Cents; months: number }; openOrders: { count: number; byCurrency: CurrencySum[]; euroCents?: Cents; late: boolean }
  products: Photo[]; productCount: number; minOrderCents?: Cents; followUp: { id: string; words: string; dueDate: string } | null; state: 'active' | 'new' | 'paused'; toOrder: boolean
}
export interface SupplierBoard {
  rows: SupplierRow[]; total: number; languages: Record<string, string>; counts: { toOrder: number; all: number; made: number; newProducts: number }
  doToday: Array<{ id: string; supplierId: string; supplier: string; words: string; dueDate: string; lateDays: number }>; readAt: string
}
