import { isApiError, issuePath } from '../../../lib/api/errors'
import type { Locale } from '../../../lib/i18n/locales'
import type { LiveState } from '../../_shared/buying/hooks'
// N33: the filter bar above the list.
import { SUPPLIER_CLAIM_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { addressBar, termOfAddress, valuesIn, withOlder } from '../../../list-frame/filters/model'
import type {
  Claim,
  ClaimCounts,
  ClaimFoundAt,
  ClaimKind,
  ClaimPatch,
  ClaimQuery,
  ClaimRemedy,
  ClaimRow,
  ClaimStatus,
  HideRow,
  LotRecord,
  LotRow,
  PickerReason,
  ReturnAnswer,
  ReturnDdtRequest,
  ReturnGoodsBody,
  ReturnToSupplierBody,
  NewClaimBody,
  SendBody,
  SendCheck,
  SupplierContact,
  TransportBy,
  AnswerBody,
} from './api'
// B-W2b-F51: a refusal names the missing right in words, never its code.
import { rightRef } from '../../../lib/i18n/rights'
import { quantityInField, readQuantity, twoWaysPhrase } from '../../../lib/typed-quantity'

/**
 * Purchasing › Returns & claims (SCR-131; design purchasing.claims), the pure rules every part of the page shares: what
 * this person may do (the permissions and the cost grain), the saved views the tiles and Rows ▾ open (each the API's own
 * filter, as its counts count it), the address, why a band act is held — in this app's words from the claim's facts
 * (mirroring factory-domain purchasing/claims/rules.ts claimActions), never the API's English `actions` — the Claim
 * tab's form, every dialog's draft, what holds it and the body it sends, and every refusal in our words. Words are keys
 * of the `purchasing-claims` catalogue.
 */

// ---- what this person may do -----------------------------------------------------------------------------------------------

export interface ClaimsCan {
  /** purchasing.view: the list, the counts, the record. */
  view: boolean
  /** purchasing.claims.manage: prepare, change, send, answer, close, cancel (the buyer and the warehouse). */
  manage: boolean
  /** purchasing.claims.return: the goods go back (the warehouse). */
  ret: boolean
  /** shipping.ddt.issue: the return DDT the goods travel with. */
  ddtIssue: boolean
  /** The cost grain (money.cost): values and the credit; without it the API drops them and they are not drawn. */
  cost: boolean
  /** inventory.stock.view: find a lot and its hides for Return to supplier; the receipt's number on a chip. */
  stock: boolean
  /** parties.view: the supplier's contacts for a mail with the return. */
  parties: boolean
  threads: boolean
  /** files.read: a return DDT's PDF, a claim's photos and letter. */
  files: boolean
  /** B-W2b-14: files.upload — a photo of what is wrong; files.delete — a draft's photo removed. */
  upload: boolean
  remove: boolean
  /** B-W2b-F58: payables.view — Finance › Supplier invoices, where the supplier's credit note is matched to the claim. */
  payables: boolean
}

export function claimsCan(permissions: readonly string[]): ClaimsCan {
  const held = new Set(permissions)
  return {
    view: held.has('purchasing.view'),
    manage: held.has('purchasing.claims.manage'),
    ret: held.has('purchasing.claims.return'),
    ddtIssue: held.has('shipping.ddt.issue'),
    cost: held.has('money.cost'),
    stock: held.has('inventory.stock.view'),
    parties: held.has('parties.view'),
    threads: held.has('threads.read'),
    files: held.has('files.read'),
    upload: held.has('files.upload'),
    remove: held.has('files.delete'),
    payables: held.has('payables.view'),
  }
}

/**
 * Words with their values: a key of `purchasing-claims` and its parameters. A parameter that starts with `@` is itself a
 * key of the catalogue (`@statusIn.SENT` → "sent, waiting for the supplier"), translated by `say`.
 */
export interface Words {
  key: string
  params?: Readonly<Record<string, string | number>>
}
export const words = (key: string, params?: Words['params']): Words => (params ? { key, params } : { key })

export function say(t: (key: string, params?: Record<string, string | number>) => string, value: Words): string {
  if (!value.params) return t(value.key)
  const params: Record<string, string | number> = {}
  for (const [name, entry] of Object.entries(value.params)) params[name] = typeof entry === 'string' && entry.startsWith('@') ? t(entry.slice(1)) : entry
  return t(value.key, params)
}

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; problem: string } | { status: 'not_found' } | { status: 'forbidden' }

/** A part read beside the page: its value, or why it is missing (both null: still loading). */
export interface Part<T> {
  value: T | null
  problem: string | null
}
export const LOADING: Part<never> = Object.freeze({ value: null, problem: null })
export const ready = <T>(value: T): Part<T> => ({ value, problem: null })

// ---- the list: saved views, filters, the address ---------------------------------------------------------------------------

// N33: `credit` (accepted, for a credit) and `closedMonth`: the rows two of the tiles count.
export const CLAIM_VIEWS = ['open', 'draft', 'sent', 'credit', 'accepted', 'rejected', 'closedMonth', 'closed', 'cancelled', 'all'] as const
export type ClaimView = (typeof CLAIM_VIEWS)[number]
const VIEW_STATUS: Readonly<Partial<Record<ClaimView, ClaimStatus>>> = { draft: 'DRAFT', sent: 'SENT', accepted: 'ACCEPTED', rejected: 'REJECTED', closed: 'CLOSED', cancelled: 'CANCELLED' }

export const viewOf = (value: string | null | undefined): ClaimView | null => ((CLAIM_VIEWS as readonly string[]).includes(value ?? '') ? (value as ClaimView) : null)

export interface ClaimFilters {
  q: string
  /** N33: the filter bar's term (`?f=`); the older `?kind=` is read into it. */
  f: string
  /** A goods receipt's claims (`?receipt=`): every state unless a view says otherwise. */
  receipt: string | null
  /** A lot's claims (`?lot=`): every state unless a view says otherwise. */
  lot: string | null
}

type Params = { get(name: string): string | null } | null

export function filtersOf(params: Params): ClaimFilters {
  const kind = params?.get('kind')
  return {
    q: params?.get('q') ?? '',
    f: withOlder(SUPPLIER_CLAIM_FILTERS, termOfAddress(params), { kind: kind === 'RETURN' || kind === 'CLAIM' ? kind : null }),
    receipt: params?.get('receipt') || null,
    lot: params?.get('lot') || null,
  }
}

/** The view with no `?view=`: the open claims, or every state for one receipt's or one lot's claims. */
export const defaultView = (filters: Pick<ClaimFilters, 'receipt' | 'lot'>): ClaimView => (filters.receipt || filters.lot ? 'all' : 'open')

/** `?view=` first, else the API's own `?status=`, else the default. */
export function viewFromAddress(params: Params): ClaimView {
  const view = viewOf(params?.get('view'))
  if (view) return view
  const status = params?.get('status')
  const byStatus = (Object.entries(VIEW_STATUS) as [ClaimView, ClaimStatus][]).find(([, value]) => value === status)
  if (byStatus) return byStatus[0]
  return defaultView(filtersOf(params))
}

/** The API's query for a view and the filters (a tile and its list agree: the counts route counts the same states). */
export function claimQuery(view: ClaimView, filters: ClaimFilters, cursor: string | null = null): ClaimQuery {
  const status = VIEW_STATUS[view]
  return {
    ...(view === 'credit' ? { status: 'ACCEPTED', creditExpected: true } : view === 'closedMonth' ? { status: 'CLOSED', closedThisMonth: true } : status ? { status } : view === 'all' ? { open: false } : {}),
    ...(filters.f ? { f: filters.f } : {}),
    ...(filters.receipt ? { goodsReceiptId: filters.receipt } : {}),
    ...(filters.lot ? { lotId: filters.lot } : {}),
    ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
    ...(cursor ? { cursor } : {}),
  }
}

/** The list's address: the view (left out when it is the default), the filters, and the Return dialog (`?return=1`). */
export function claimsAddress(pathname: string, view: ClaimView, filters: ClaimFilters, options: { returnOpen?: boolean; newOpen?: boolean } = {}): string {
  const query = new URLSearchParams()
  if (view !== defaultView(filters)) query.set('view', view)
  if (filters.receipt) query.set('receipt', filters.receipt)
  if (filters.lot) query.set('lot', filters.lot)
  if (filters.q.trim()) query.set('q', filters.q.trim())
  if (filters.f) query.set('f', filters.f) // N33
  if (options.returnOpen) query.set('return', '1')
  // B-W2b-14: New claim (`?new=1`).
  if (options.newOpen) query.set('new', '1')
  const text = query.toString()
  return `${pathname}${text ? `?${text}` : ''}`
}

// ---- N33: the bar beside the saved rows --------------------------------------------------------------------------------------
export interface ClaimsAddress extends ClaimFilters {
  view: ClaimView
}
/** ONE status is its own saved row; one lot stays the address's `?lot=` (the Return dialog and the opened rows read it). */
export const CLAIMS_BAR = addressBar<typeof SUPPLIER_CLAIM_FILTERS, ClaimsAddress>(SUPPLIER_CLAIM_FILTERS, {
  single: { lot: 'lot' },
  views: {
    key: 'view',
    field: 'status',
    states: { draft: 'DRAFT', sent: 'SENT', accepted: 'ACCEPTED', rejected: 'REJECTED', closed: 'CLOSED', cancelled: 'CANCELLED' },
    all: 'all',
    base: 'open',
    excludes: { credit: ['DRAFT', 'SENT', 'REJECTED', 'CLOSED', 'CANCELLED'], closedMonth: ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'CANCELLED'] },
  },
})
/** The bar changed. A receipt's or a lot's claims open in every state, so taking the status out goes back to that; taking the lot out, to the open ones. */
export function barChanged(here: ClaimsAddress, term: string): ClaimsAddress {
  const next: ClaimsAddress = { ...here, ...CLAIMS_BAR.change(here, term) }
  const states = (text: string) => valuesIn(SUPPLIER_CLAIM_FILTERS, text, 'status').length
  if (states(term) > 0) return next
  const was = defaultView(here)
  const opens = defaultView(next)
  return states(CLAIMS_BAR.term(here)) > 0 || (was !== opens && here.view === was) ? { ...next, view: opens } : next
}
/** The saved rows that are not one status: the Rows menu's. */
export const ROW_VIEWS: readonly ClaimView[] = ['open', 'credit', 'closedMonth', 'all']
// ---- end N33

/** The tiles: named saved filters (design sec:tiles); a count unknown draws '—', 0 is an answer, tiles are never hidden. */
export const TILES: readonly { id: 'open' | 'waiting' | 'credit' | 'closed'; view: ClaimView; count: (counts: ClaimCounts) => number; hint?: string }[] = Object.freeze([
  { id: 'open', view: 'open', count: (counts) => counts.open },
  { id: 'waiting', view: 'sent', count: (counts) => counts.waitingForSupplier },
  { id: 'credit', view: 'credit', count: (counts) => counts.creditExpected, hint: 'tile.creditHint' },
  { id: 'closed', view: 'closedMonth', count: (counts) => counts.closedThisMonth },
])

export const STATUS_TONE = Object.freeze({ DRAFT: 'neutral', SENT: 'info', ACCEPTED: 'success', REJECTED: 'danger', CLOSED: 'neutral', CANCELLED: 'neutral' } as const)
export const KIND_TONE = Object.freeze({ RETURN: 'warning', CLAIM: 'info' } as const)
export const OPEN_STATUSES: readonly ClaimStatus[] = Object.freeze(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED'])

/** The reason's words in the person's language: the CLAIM list's label (else the tenant's code) and the note. */
export function reasonWords(reason: ClaimRow['reason'], locale: Locale): { label: string | null; note: string | null } {
  const label = (locale === 'it' ? reason.labelIt : reason.labelEn) ?? reason.labelEn ?? reason.labelIt ?? reason.code
  return { label, note: reason.note }
}

// ---- the list page's model ------------------------------------------------------------------------------------------------

export interface ClaimsListModel {
  prefix: string
  can: ClaimsCan
  view: ClaimView
  filters: ClaimFilters
  /** N33: what the filter bar shows. */
  filter?: string
  /** The chip's words for `?receipt=` (null: not known; the chip says "this receipt"). */
  chips: { receipt: string | null }
  rows: { items: ClaimRow[] | null; more: boolean; problem: string | null }
  counts: ClaimCounts | null
  countsProblem: string | null
  asOf: string | null
  live: LiveState
  updates: number
  notice: { tone: 'success' | 'danger' | 'info'; words: Words } | null
  /** Return to supplier, while it is open. */
  ret: ReturnDialogModel | null
  selected?: readonly string[]
  focusRow?: number
  helpOpen?: boolean
  timeZone?: string
}

export interface ClaimsListActions {
  onView?: (view: ClaimView) => void
  onSearch?: (q: string) => void
  /** N33: the bar's new term. */
  onFilter?: (term: string) => void
  onClearFilter?: (filter: 'receipt' | 'all') => void
  onMore?: () => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onOpen?: (id: string) => void
  onExport?: (ids: string[]) => void
  onDismissNotice?: () => void
  onReturn?: (open: boolean) => void
  /** B-W2b-14: New claim opened (`?new=1`) or closed. */
  onNewClaim?: (open: boolean) => void
  onReturnDraft?: (draft: ReturnDraft) => void
  onReturnSearch?: (q: string) => void
  onReturnPick?: (lot: LotRow | null) => void
  onReturnContacts?: () => void
  onReturnCreate?: () => void
  onOpenDdt?: (ddtId: string) => void
}

// ---- the return DDT ---------------------------------------------------------------------------------------------------------

export interface DdtDraft {
  transportBy: TransportBy
  carrier: string
  packages: string
  grossWeightKg: string
  appearance: string
  remarks: string
}
export const NO_DDT: DdtDraft = Object.freeze({ transportBy: 'SENDER', carrier: '', packages: '1', grossWeightKg: '', appearance: '', remarks: '' }) as DdtDraft

/** A typed quantity as the API reads it; '': none, or one that could be two. */
const decimal = (text: string) => readQuantity(text) ?? ''
export const isPositive = (text: string, places = 4) => Number(readQuantity(text, places)) > 0
const isWhole = (text: string) => /^\d+$/.test(text.trim())

/** Why the DDT block is not complete, or null (who carries, the carrier's name, packages, gross weight). */
export function ddtHeld(draft: DdtDraft): Words | null {
  if (draft.transportBy === 'CARRIER' && draft.carrier.trim() === '') return words('ddt.held.carrier')
  if (!isWhole(draft.packages) || Number(draft.packages) < 1) return words('ddt.held.packages')
  if (!isPositive(draft.grossWeightKg, 3)) return twoWaysPhrase(draft.grossWeightKg) ?? words('ddt.held.weight')
  return null
}

export function ddtBody(draft: DdtDraft): ReturnDdtRequest {
  return {
    reason: 'RETURN',
    transportBy: draft.transportBy,
    ...(draft.transportBy === 'CARRIER' ? { carrier: { name: draft.carrier.trim() } } : {}),
    packages: Number(draft.packages.trim()),
    grossWeightKg: decimal(draft.grossWeightKg),
    ...(draft.appearance.trim() ? { appearance: draft.appearance.trim() } : {}),
    ...(draft.remarks.trim() ? { remarks: draft.remarks.trim() } : {}),
  }
}

// ---- Return to supplier (pop:return) -------------------------------------------------------------------------------------------

export interface ReturnDraft {
  /** The lot search as typed. */
  q: string
  /** The lots in stock it found (null: nothing searched yet). */
  found: Part<LotRow[]> | null
  lot: LotRow | null
  /** The lot's stock per place (a lot by quantity). */
  stock: Part<LotRecord['stock']>
  /** A leather lot's hides in stock. */
  hides: Part<HideRow[]>
  hideIds: string[]
  /** How much goes back from each place, by location id (a lot by quantity), in the material's base unit. */
  quantities: Record<string, string>
  reasons: Part<PickerReason[]>
  reasonCode: string
  reasonNote: string
  remedy: ClaimRemedy
  /** E-mail the supplier now (else the goods and their DDT tell it). */
  mail: boolean
  contacts: Part<SupplierContact[]> | null
  contactIds: string[]
  message: string
  ddt: DdtDraft
  /** B-W2b-14 (New claim): where it was found; empty: from the lot's quality state (the API's default). */
  foundAt: ClaimFoundAt | ''
}

export const NO_RETURN: ReturnDraft = Object.freeze({
  q: '',
  found: null,
  lot: null,
  stock: LOADING,
  hides: LOADING,
  hideIds: [],
  quantities: {},
  reasons: LOADING,
  reasonCode: '',
  reasonNote: '',
  remedy: 'CREDIT',
  mail: false,
  contacts: null,
  contactIds: [],
  message: '',
  ddt: NO_DDT,
  foundAt: '',
}) as ReturnDraft

export interface ReturnDialogModel {
  draft: ReturnDraft
  busy: boolean
  problem: Words | null
  result: ReturnAnswer | null
  /**
   * B-W2b-14: 'claim' = New claim (design purchasing.claims page.h#1, W2b): the same lot, goods and reason, no mail and no
   * DDT — a DRAFT claim for credit or replacement that keeps the goods, opened on its record. Default 'return'.
   */
  mode?: 'return' | 'claim'
}

export const isHideLot = (lot: Pick<LotRow, 'item'> | null): boolean => lot?.item.tracking === 'HIDE'

/** A lot just picked: every hide in stock ticked; each place's whole stock typed. */
export function pickedLot(draft: ReturnDraft, lot: LotRow | null): ReturnDraft {
  return { ...draft, lot, stock: LOADING, hides: LOADING, hideIds: [], quantities: {}, contacts: null, contactIds: [] }
}

export function withStock(draft: ReturnDraft, stock: Part<LotRecord['stock']>): ReturnDraft {
  const quantities = stock.value ? Object.fromEntries(stock.value.filter((row) => Number(row.onHand) > 0).map((row) => [row.location.id, quantityInField(row.onHand, 'en')])) : {}
  return { ...draft, stock, quantities }
}

export function withHides(draft: ReturnDraft, hides: Part<HideRow[]>): ReturnDraft {
  return { ...draft, hides, hideIds: hides.value ? hides.value.map((hide) => hide.id) : [] }
}

/** "42.6000" → "42.6" (what the person reads and types). */
export const plain = (text: string): string => (text.includes('.') ? text.replace(/\.?0+$/, '') : text)

/** Why "Create return" is held, in words: the rights first, then the lot, what goes, the reason, the mail, the DDT. */
export function returnHeld(draft: ReturnDraft, can: ClaimsCan): Words | null {
  if (!can.manage) return words('held.permission', { right: rightRef('purchasing.claims.manage') })
  if (!can.ret) return words('held.permission', { right: rightRef('purchasing.claims.return') })
  if (!can.ddtIssue) return words('held.permission', { right: rightRef('shipping.ddt.issue') })
  if (!can.stock) return words('held.permission', { right: rightRef('inventory.stock.view') })
  const goods = goodsAndReasonHeld(draft)
  if (goods) return goods
  if (draft.mail) {
    if (!can.parties) return words('held.permission', { right: rightRef('parties.view') })
    if (!draft.contacts?.value) return words(draft.contacts?.problem ? 'ret.held.contactsFailed' : 'held.loading')
    if (draft.contactIds.length === 0) return words('ret.held.contact')
  }
  return ddtHeld(draft.ddt)
}

/** B-W2b-14: why "Create claim" (New claim) is held: the rights, then the lot, what it is about, the reason. */
export function newClaimHeld(draft: ReturnDraft, can: ClaimsCan): Words | null {
  if (!can.manage) return words('held.permission', { right: rightRef('purchasing.claims.manage') })
  if (!can.stock) return words('held.permission', { right: rightRef('inventory.stock.view') })
  return goodsAndReasonHeld(draft)
}

/** The lot, the goods it is about (hides, or a quantity per place) and the reason: shared by Return to supplier and New claim. */
function goodsAndReasonHeld(draft: ReturnDraft): Words | null {
  const lot = draft.lot
  if (!lot) return words('ret.held.lot')
  if (!lot.supplier) return words('ret.held.noSupplier', { lot: lot.code })
  if (isHideLot(lot)) {
    if (draft.hides.problem) return words('ret.held.readFailed')
    if (!draft.hides.value) return words('held.loading')
    if (draft.hides.value.length === 0) return words('ret.held.noHideInStock', { lot: lot.code })
    if (draft.hideIds.length === 0) return words('ret.held.noHide')
  } else {
    if (draft.stock.problem) return words('ret.held.readFailed')
    if (!draft.stock.value) return words('held.loading')
    const places = draft.stock.value.filter((row) => Number(row.onHand) > 0)
    if (places.length === 0) return words('ret.held.nothingInStock', { lot: lot.code })
    const typed = places.filter((row) => (draft.quantities[row.location.id] ?? '').trim() !== '')
    for (const row of typed) {
      const text = draft.quantities[row.location.id]!
      if (decimal(text) === '') return twoWaysPhrase(text) ?? words('ret.held.quantity', { place: row.location.code })
      if (Number(decimal(text)) > Number(row.onHand)) return words('ret.held.tooMuch', { place: row.location.code, onHand: plain(row.onHand) })
    }
    if (!typed.some((row) => Number(decimal(draft.quantities[row.location.id]!)) > 0)) return words('ret.held.nothing')
  }
  if (draft.reasons.problem) return words('ret.held.reasonsFailed')
  if (!draft.reasonCode) return words('ret.held.reason')
  const reason = draft.reasons.value?.find((entry) => entry.code === draft.reasonCode)
  if (reason?.needsDetail && draft.reasonNote.trim() === '') return words('ret.held.note')
  return null
}

/**
 * B-W2b-14: the body of POST /purchasing/claims for New claim: a CLAIM (the goods stay), from the lot (its hides named, or
 * the whole lot), or one line of the quantity typed over its places; the reason, the remedy, where it was found.
 */
export function newClaimBody(draft: ReturnDraft): NewClaimBody {
  const lot = draft.lot!
  const base = {
    kind: 'CLAIM' as const,
    reasonCode: draft.reasonCode,
    ...(draft.reasonNote.trim() ? { reasonNote: draft.reasonNote.trim() } : {}),
    remedy: draft.remedy,
    ...(draft.foundAt ? { foundAt: draft.foundAt } : {}),
  }
  if (isHideLot(lot)) return { ...base, from: { lotId: lot.id, hideIds: draft.hideIds } }
  const places = (draft.stock.value ?? []).filter((row) => Number(row.onHand) > 0)
  const whole = places.every((row) => Number(decimal(draft.quantities[row.location.id] ?? '')) === Number(row.onHand))
  if (whole) return { ...base, from: { lotId: lot.id } }
  const total = places.reduce((sum, row) => sum + Number(decimal(draft.quantities[row.location.id] ?? '') || 0), 0)
  return { ...base, partyId: lot.supplier?.id, lines: [{ lotId: lot.id, quantity: String(Number(total.toFixed(4))), uom: lot.item.baseUom }] }
}

/** New claim refused, in our words (the lot, the reason; else by kind). */
export function newClaimRefusal(error: unknown): Words {
  const paths = pathsOf(error)
  const text = sentence(error)
  if (isApiError(error) && error.kind === 'forbidden') return words('newClaim.refused.forbidden')
  if (has(paths, 'hideIds')) return words('ret.refused.hideGone')
  if (has(paths, 'from/lotId') || has(paths, 'lotId')) return words(text.includes('another supplier') ? 'ret.refused.otherSupplier' : 'ret.refused.nothingLeft')
  if (has(paths, 'reasonNote')) return words('ret.held.note')
  if (has(paths, 'reasonCode')) return words('ret.refused.reason')
  if (has(paths, 'partyId')) return words('ret.held.noSupplier', { lot: '' })
  return kindWords(error)
}

/** The body of POST /purchasing/claims/returns: the lot (its hides named) or what goes from each place, the reason, the remedy, the mail or none, the DDT. */
export function returnBody(draft: ReturnDraft): ReturnToSupplierBody {
  const lot = draft.lot!
  const base = {
    reasonCode: draft.reasonCode,
    ...(draft.reasonNote.trim() ? { reasonNote: draft.reasonNote.trim() } : {}),
    remedy: draft.remedy,
    mail: draft.mail ? { contactIds: draft.contactIds, ...(draft.message.trim() ? { message: draft.message.trim() } : {}) } : null,
    ddt: ddtBody(draft.ddt),
  }
  if (isHideLot(lot)) return { ...base, from: { lotId: lot.id, hideIds: draft.hideIds } }
  const places = (draft.stock.value ?? []).filter((row) => Number(row.onHand) > 0)
  const whole = places.every((row) => Number(decimal(draft.quantities[row.location.id] ?? '')) === Number(row.onHand))
  if (whole) return { ...base, from: { lotId: lot.id } }
  return {
    ...base,
    lines: places
      .filter((row) => Number(decimal(draft.quantities[row.location.id] ?? '')) > 0)
      .map((row) => ({ lotId: lot.id, quantity: decimal(draft.quantities[row.location.id]!), uom: lot.item.baseUom, fromLocationId: row.location.id })),
  }
}

// ---- refusals in words ---------------------------------------------------------------------------------------------------------

const pathsOf = (error: unknown): string[] => (isApiError(error) ? error.issues.map(issuePath).map((path) => path.replace(/\./g, '/')) : [])
const has = (paths: readonly string[], part: string) => paths.some((path) => path.includes(part))
/** A refusal's sentence, read only to classify it (never drawn). */
const sentence = (error: unknown): string => (isApiError(error) ? [error.english, ...error.issues.map((issue) => issue.message ?? '')].join(' ').toLowerCase() : '')

/** A refused write, by its kind (a path the screen knows has its own words first). */
export function kindWords(error: unknown): Words {
  if (!isApiError(error)) return words('problem.write')
  switch (error.kind) {
    case 'conflict':
      return words('problem.changed')
    case 'forbidden':
    case 'step_up':
      return words('problem.forbidden')
    case 'not_found':
      return words('problem.gone')
    case 'invalid':
      return words('problem.invalid')
    case 'rate_limited':
      return words('problem.slowDown')
    case 'unavailable':
      return words('problem.offline')
    default:
      return words('problem.write')
  }
}

/** A failed read, as a key of the catalogue. */
export function readWords(error: unknown): string {
  if (!isApiError(error)) return 'problem.read'
  if (error.kind === 'forbidden' || error.kind === 'step_up') return 'problem.forbidden'
  if (error.kind === 'unavailable') return 'problem.offline'
  if (error.kind === 'not_found') return 'problem.gone'
  return 'problem.read'
}

/** The DDT's fields a refusal names (who carries, packages, weight), or null. */
function ddtRefusal(paths: readonly string[]): Words | null {
  if (has(paths, 'ddt/transportBy') || has(paths, 'transportBy')) return words('ddt.refused.transport')
  if (has(paths, 'carrier')) return words('ddt.held.carrier')
  if (has(paths, 'grossWeightKg')) return words('ddt.refused.weight')
  if (has(paths, 'packages')) return words('ddt.held.packages')
  if (has(paths, 'ddt')) return words('ddt.refused.other')
  return null
}

/** Return to supplier refused (POST /purchasing/claims/returns), or the goods of a claim (…/:id/return): in our words. */
export function returnRefusal(error: unknown): Words {
  const paths = pathsOf(error)
  const text = sentence(error)
  if (isApiError(error) && error.kind === 'forbidden') return words('ret.refused.forbidden')
  if (text.includes('reserved')) return words('ret.refused.reserved')
  const ddt = ddtRefusal(paths)
  if (ddt) return ddt
  if (has(paths, 'hideIds')) return words('ret.refused.hideGone')
  if (has(paths, 'from/lotId') || has(paths, 'lotId')) return words(text.includes('another supplier') ? 'ret.refused.otherSupplier' : 'ret.refused.nothingLeft')
  if (has(paths, 'reasonNote')) return words('ret.held.note')
  if (has(paths, 'reasonCode')) return words('ret.refused.reason')
  if (has(paths, 'contactIds') || has(paths, 'mail')) return words('ret.refused.mail')
  if (text.includes('places') || text.includes('name the one')) return words('ret.refused.places')
  if (text.includes('not in stock') || text.includes('holds nothing')) return words('ret.refused.nothingLeft')
  if (text.includes('went back already')) return words('ret.refused.gone')
  // The return DDT's own refusals without a path (B-W2a-17's issue): the series' date order, the company's legal details.
  if (text.includes('cannot take the next number') || (text.includes('ddt') && text.includes('series'))) return words('ret.refused.numbering')
  if (text.includes('legal name') || text.includes('registered office') || text.includes('vat number') || text.includes('registro delle imprese')) return words('ret.refused.company')
  if (isApiError(error) && error.kind === 'conflict' && (text.includes('draft') || text.includes('sent or accepted'))) return words('problem.changed')
  return kindWords(error)
}

// ---- the record ------------------------------------------------------------------------------------------------------------------

// ---- B-TH-263 (threads plan TH-6; 08-tabs O-PUR-CLM; the rule of picture 38): tabs 4 → 2. Goods returned and Credit merge into
// "Goods & credit" (two small read-only outcome tabs answering one question for one reader: R-5; every action of both kept: R-6);
// Activity goes (R-ACT: its tools are in the docked thread's "⋯").
export const RECORD_TABS = ['claim', 'goods'] as const
export type RecordTab = (typeof RECORD_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Credit → Goods & credit; Activity → Claim with the thread opened (RecordFrame reads it). */
export const MERGED_TABS: Readonly<Record<string, RecordTab>> = Object.freeze({ credit: 'goods', activity: 'claim' })
export const tabOf = (value: string | null | undefined): RecordTab => {
  const asked = value ?? ''
  if ((RECORD_TABS as readonly string[]).includes(asked)) return asked as RecordTab
  return Object.hasOwn(MERGED_TABS, asked) ? MERGED_TABS[asked]! : 'claim'
}
// ---- end B-TH-263

export type ClaimAct = 'send' | 'answer' | 'returnGoods' | 'close' | 'cancel' | 'removeLines'

/** The lines whose goods are still here (no stock move out yet). */
export const linesLeft = (claim: Pick<Claim, 'lines'>) => claim.lines.filter((line) => line.move === null)

/** The band's main act by state (design "the primary, then ⋯"). */
export function primaryAct(claim: Pick<Claim, 'status' | 'kind' | 'lines'>): ClaimAct | null {
  const goodsLeft = claim.kind === 'RETURN' && linesLeft(claim).length > 0
  switch (claim.status) {
    case 'DRAFT':
    case 'REJECTED':
      return 'send'
    case 'SENT':
      return goodsLeft ? 'returnGoods' : 'answer'
    case 'ACCEPTED':
      return goodsLeft ? 'returnGoods' : 'close'
    default:
      return null
  }
}

/** The other acts the band offers in ⋯, in order (only the ones that may be done now). */
export function otherActs(claim: Claim, can: ClaimsCan): ClaimAct[] {
  const primary = primaryAct(claim)
  return (['answer', 'returnGoods', 'close', 'cancel'] as const).filter((act) => act !== primary && actHeld(claim, act, can) === null)
}

const statusIn = (status: ClaimStatus) => `@statusIn.${status}`

/**
 * Why an act is held now, in words (null: it may be done): the right first, then the claim's facts — the same rules as
 * factory-domain claimActions, said in this app's words.
 */
export function actHeld(claim: Pick<Claim, 'status' | 'kind' | 'lines' | 'remedy' | 'number'>, act: ClaimAct, can: ClaimsCan): Words | null {
  if (act === 'returnGoods') {
    if (!can.ret) return words('held.permission', { right: rightRef('purchasing.claims.return') })
    if (!can.ddtIssue) return words('held.permission', { right: rightRef('shipping.ddt.issue') })
  } else if (!can.manage) return words('held.permission', { right: rightRef('purchasing.claims.manage') })
  const status = claim.status
  switch (act) {
    case 'send':
      if (status !== 'DRAFT' && status !== 'REJECTED') return words('held.send.state', { status: statusIn(status) })
      if (claim.lines.length === 0) return words('held.send.noLines')
      return null
    case 'answer':
      return status === 'SENT' ? null : words('held.answer.state', { status: statusIn(status) })
    case 'close':
      if (status === 'DRAFT') return words('held.close.draft')
      return status === 'SENT' || status === 'ACCEPTED' || status === 'REJECTED' ? null : words('held.close.state', { status: statusIn(status) })
    case 'cancel':
      return status === 'DRAFT' ? null : words(status === 'SENT' || status === 'ACCEPTED' || status === 'REJECTED' ? 'held.cancel.sent' : 'held.cancel.state', { status: statusIn(status) })
    case 'removeLines':
      return status === 'DRAFT' ? null : words('held.lines.state', { status: statusIn(status) })
    case 'returnGoods':
      if (claim.kind !== 'RETURN') return words('held.return.claim')
      if (status === 'DRAFT') return words('held.return.draft')
      if (status !== 'SENT' && status !== 'ACCEPTED') return words('held.return.state', { status: statusIn(status) })
      if (linesLeft(claim).length === 0) return words('held.return.allGone')
      return null
  }
}

/** The remedy is chosen when the claim is sent (a DRAFT may still leave it open). */
export const remedyMissing = (claim: Pick<Claim, 'remedy'>) => claim.remedy === null

// ---- the Claim tab's form (explicit save) -------------------------------------------------------------------------------------

export interface ClaimForm {
  kind: ClaimKind
  foundAt: ClaimFoundAt
  reasonCode: string
  reasonNote: string
  remedy: ClaimRemedy | ''
  /** The credit agreed with the supplier, typed in the currency's units ("18,90"; cost grain). */
  agreed: string
  internalNote: string
}

export type FormField = keyof ClaimForm

const minorText = (minor: number | null | undefined) => (minor === null || minor === undefined ? '' : (minor / 100).toFixed(2))

export function formOf(claim: Claim): ClaimForm {
  return {
    kind: claim.kind,
    foundAt: claim.foundAt,
    reasonCode: claim.reason.code ?? '',
    reasonNote: claim.reason.note ?? '',
    remedy: claim.remedy ?? '',
    agreed: minorText(claim.expectedCreditAmount),
    internalNote: claim.internalNote ?? '',
  }
}

/** The fields the person may change now (the API's rule by state; none without purchasing.claims.manage). */
export function editableFields(claim: Pick<Claim, 'status'>, can: Pick<ClaimsCan, 'manage' | 'cost'>): ReadonlySet<FormField> {
  if (!can.manage) return new Set()
  switch (claim.status) {
    case 'DRAFT':
      return new Set<FormField>(['kind', 'foundAt', 'reasonCode', 'reasonNote', 'remedy', 'internalNote'])
    case 'SENT':
    case 'ACCEPTED':
    case 'REJECTED':
      return new Set<FormField>(can.cost ? ['remedy', 'agreed', 'internalNote'] : ['remedy', 'internalNote'])
    default:
      return new Set<FormField>(['internalNote'])
  }
}

/** Typed money ("18,90", "18.9", "18") → minor units; null when it is no amount. */
export function minorOf(text: string): number | null {
  const cleaned = text.trim().replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null
  return Math.round(Number(cleaned) * 100)
}

/** The fields changed from the claim as read. */
export function changedFields(form: ClaimForm, claim: Claim, can: Pick<ClaimsCan, 'manage' | 'cost'>): FormField[] {
  const base = formOf(claim)
  const editable = editableFields(claim, can)
  return (Object.keys(form) as FormField[]).filter((field) => editable.has(field) && form[field].trim() !== base[field].trim())
}

/** Why Save is held (null: it may save). */
export function formHeld(form: ClaimForm, claim: Claim, can: Pick<ClaimsCan, 'manage' | 'cost'>, reasons: readonly PickerReason[] | null): Words | null {
  if (!can.manage) return words('held.permission', { right: rightRef('purchasing.claims.manage') })
  const changed = changedFields(form, claim, can)
  if (changed.length === 0) return words('form.held.nothing')
  if ((changed.includes('reasonCode') || changed.includes('reasonNote')) && !form.reasonCode) return words('form.held.reason')
  const reason = reasons?.find((entry) => entry.code === form.reasonCode)
  if ((changed.includes('reasonCode') || changed.includes('reasonNote')) && reason?.needsDetail && form.reasonNote.trim() === '') return words('form.held.note')
  if (changed.includes('remedy') && form.remedy === '' && claim.status !== 'DRAFT') return words('form.held.remedy')
  if (changed.includes('agreed') && form.agreed.trim() !== '' && minorOf(form.agreed) === null) return words('form.held.agreed')
  return null
}

/** The PATCH body: the version and only what changed. */
export function formPatch(form: ClaimForm, claim: Claim, can: Pick<ClaimsCan, 'manage' | 'cost'>): ClaimPatch {
  const changed = new Set(changedFields(form, claim, can))
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  return {
    version: claim.version,
    ...(changed.has('kind') ? { kind: form.kind } : {}),
    ...(changed.has('foundAt') ? { foundAt: form.foundAt } : {}),
    ...(changed.has('reasonCode') || changed.has('reasonNote') ? { reasonCode: form.reasonCode, reasonNote: text(form.reasonNote) } : {}),
    ...(changed.has('remedy') ? { remedy: form.remedy === '' ? null : form.remedy } : {}),
    ...(changed.has('agreed') ? { expectedCreditAmount: form.agreed.trim() === '' ? null : minorOf(form.agreed) } : {}),
    ...(changed.has('internalNote') ? { internalNote: text(form.internalNote) } : {}),
  }
}

/** A save refused: the field it names, else by kind. */
export function formRefusal(error: unknown): Words {
  const paths = pathsOf(error)
  if (has(paths, 'body/kind')) return words('form.refused.kind')
  if (has(paths, 'reasonNote')) return words('form.held.note')
  if (has(paths, 'reasonCode')) return words('form.refused.reason')
  if (has(paths, 'remedy')) return words('form.held.remedy')
  if (has(paths, 'expectedCreditAmount')) return words('form.held.agreed')
  if (has(paths, 'goodsReceiptId') || has(paths, 'purchaseOrderId')) return words('form.refused.receipt')
  return kindWords(error)
}

// ---- the record's dialogs ---------------------------------------------------------------------------------------------------------

export interface SendDraft {
  check: Part<SendCheck>
  /** E-mail the supplier on the claim's thread (else: told another way). */
  withMail: boolean
  contactIds: string[]
  cc: string
  subject: string
  message: string
  /** Chosen now when the claim asked for nothing yet. */
  remedy: ClaimRemedy | ''
  /** The photos the supplier gets. */
  photoIds: string[]
}

/** So many photos go to the supplier at most (the API holds the same). */
export const PHOTOS_AT_MOST = 5
/** The photos of the claim a person may send: those that arrived, for who may see files (nobody sends what they cannot look at). */
export const photosToOffer = (claim: Pick<Claim, 'photos'>, can: Pick<ClaimsCan, 'files'>): Claim['photos'] => (can.files ? claim.photos.filter((photo) => photo.status === 'AVAILABLE') : [])

/** Every photo the person may see is ticked; they untick what the supplier should not see. */
export function sendDraftOf(claim: Pick<Claim, 'remedy' | 'photos'>, can: Pick<ClaimsCan, 'files'>): SendDraft {
  return { check: LOADING, withMail: true, contactIds: [], cc: '', subject: '', message: '', remedy: claim.remedy ?? '', photoIds: photosToOffer(claim, can).slice(0, PHOTOS_AT_MOST).map((photo) => photo.id) }
}

/** The check read: the suggested contacts ticked, the standard subject and text in the supplier's language. */
export function withCheck(draft: SendDraft, check: Part<SendCheck>): SendDraft {
  if (!check.value) return { ...draft, check }
  return { ...draft, check, contactIds: check.value.recipients.filter((entry) => entry.suggested).map((entry) => entry.contactId), subject: check.value.subject, message: check.value.message }
}

/** "anna@…; luca@…" → the addresses; the invalid ones apart. */
export function parseCc(text: string): { valid: string[]; invalid: string[] } {
  const parts = [...new Set(text.split(/[;,\s]+/).map((part) => part.trim()).filter(Boolean))]
  const ok = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254
  return { valid: parts.filter(ok).slice(0, 10), invalid: parts.filter((part) => !ok(part)) }
}

export function sendHeld(draft: SendDraft, claim: Pick<Claim, 'status' | 'kind' | 'lines' | 'remedy' | 'number'>, can: ClaimsCan): Words | null {
  const held = actHeld(claim, 'send', can)
  if (held) return held
  if (claim.remedy === null && draft.remedy === '') return words('send.held.remedy')
  if (draft.photoIds.length > PHOTOS_AT_MOST) return words('send.held.photos', { count: PHOTOS_AT_MOST })
  if (!draft.withMail) return null
  if (draft.check.problem) return words('send.held.checkFailed')
  if (!draft.check.value) return words('held.loading')
  if (draft.check.value.recipients.length === 0) return words('send.held.noContacts')
  if (draft.contactIds.length === 0) return words('send.held.noContact')
  const cc = parseCc(draft.cc)
  if (cc.invalid.length > 0) return words('send.held.cc', { list: cc.invalid.join(', ') })
  if (draft.message.trim() === '') return words('send.held.message')
  return null
}

export function sendBody(draft: SendDraft, claim: Pick<Claim, 'version' | 'remedy'>): SendBody {
  const check = draft.check.value
  const cc = parseCc(draft.cc).valid
  return {
    version: claim.version,
    ...(claim.remedy === null && draft.remedy !== '' ? { remedy: draft.remedy } : {}),
    mail:
      draft.withMail && check
        ? {
            contactIds: draft.contactIds,
            ...(cc.length > 0 ? { cc } : {}),
            ...(draft.subject.trim() && draft.subject.trim() !== check.subject ? { subject: draft.subject.trim() } : {}),
            ...(draft.message.trim() !== check.message.trim() ? { message: draft.message.trim() } : {}),
            language: check.language,
          }
        : null,
    ...(draft.photoIds.length > 0 ? { photoIds: draft.photoIds } : {}),
  }
}

export interface AnswerDraft {
  outcome: 'ACCEPTED' | 'REJECTED' | ''
  answer: string
  remedy: ClaimRemedy | ''
  /** The credit agreed (cost grain), typed; empty: the lines' value. */
  agreed: string
}

export const answerDraftOf = (claim: Pick<Claim, 'remedy'>): AnswerDraft => ({ outcome: '', answer: '', remedy: claim.remedy ?? '', agreed: '' })

export function answerHeld(draft: AnswerDraft, claim: Claim, can: ClaimsCan): Words | null {
  const held = actHeld(claim, 'answer', can)
  if (held) return held
  if (draft.outcome === '') return words('answer.held.outcome')
  if (draft.answer.trim() === '') return words('answer.held.words')
  if (draft.outcome === 'ACCEPTED' && draft.remedy !== 'REPLACEMENT' && can.cost && draft.agreed.trim() !== '' && minorOf(draft.agreed) === null) return words('form.held.agreed')
  return null
}

export function answerBody(draft: AnswerDraft, claim: Claim, can: Pick<ClaimsCan, 'cost'>): AnswerBody {
  const agreed = draft.outcome === 'ACCEPTED' && draft.remedy !== 'REPLACEMENT' && can.cost && draft.agreed.trim() !== '' ? minorOf(draft.agreed) : null
  return {
    version: claim.version,
    outcome: draft.outcome as 'ACCEPTED' | 'REJECTED',
    answer: draft.answer.trim(),
    ...(draft.remedy !== '' && draft.remedy !== claim.remedy ? { remedy: draft.remedy } : {}),
    ...(agreed !== null ? { expectedCreditAmount: agreed } : {}),
  }
}

export interface GoodsDraft {
  lineIds: string[]
  ddt: DdtDraft
}

export const goodsDraftOf = (claim: Pick<Claim, 'lines'>): GoodsDraft => ({ lineIds: linesLeft(claim).map((line) => line.id), ddt: NO_DDT })

export function goodsHeld(draft: GoodsDraft, claim: Claim, can: ClaimsCan): Words | null {
  const held = actHeld(claim, 'returnGoods', can)
  if (held) return held
  if (draft.lineIds.length === 0) return words('goods.held.none')
  return ddtHeld(draft.ddt)
}

export const goodsBody = (draft: GoodsDraft, claim: Pick<Claim, 'version'>): ReturnGoodsBody => ({ version: claim.version, lines: draft.lineIds.map((lineId) => ({ lineId })), ddt: ddtBody(draft.ddt) })

export type ClaimDialog =
  | { kind: 'send'; draft: SendDraft }
  | { kind: 'answer'; draft: AnswerDraft }
  | { kind: 'close'; note: string }
  | { kind: 'cancel'; reason: string }
  | { kind: 'removeLines'; lineIds: string[] }
  | { kind: 'returnGoods'; draft: GoodsDraft }
  /** After the goods went back: the DDT and what the return left over-reserved. */
  | { kind: 'returned'; answer: ReturnAnswer }
  /** B-W2b-14: a draft's photo removed. */
  | { kind: 'removePhoto'; fileId: string }

/** Why a simple dialog is held (close, cancel, remove lines). */
export function simpleHeld(dialog: ClaimDialog, claim: Claim, can: ClaimsCan): Words | null {
  switch (dialog.kind) {
    case 'close':
      return actHeld(claim, 'close', can) ?? (dialog.note.trim().length < 3 ? words('close.held.note') : null)
    case 'cancel':
      return actHeld(claim, 'cancel', can) ?? (dialog.reason.trim().length < 3 ? words('cancel.held.reason') : null)
    case 'removeLines':
      return actHeld(claim, 'removeLines', can) ?? (dialog.lineIds.length === 0 ? words('lines.held.none') : null)
    case 'removePhoto':
      return photoRemoveHeld(claim, can)
    default:
      return null
  }
}

/** A dialog's write refused, in our words. */
export function dialogRefusal(open: ClaimDialog, error: unknown, claim: Pick<Claim, 'photos'>): Words {
  const dialog = open.kind
  if (dialog === 'returnGoods') return returnRefusal(error)
  if (dialog === 'removePhoto') return evidenceRefusal(error)
  const paths = pathsOf(error)
  if (dialog === 'send') {
    if (has(paths, 'remedy')) return words('send.held.remedy')
    // Which photo, by the number it has in the window, and why (the API's code).
    const [, at, why] = paths.map((path) => /^body\/photoIds\/(\d+)\/([A-Z_]+)$/.exec(path)).find((found) => found !== null) ?? []
    if (at !== undefined && open.kind === 'send') return words(`send.refused.photo.${why}`, { n: photosToOffer(claim, { files: true }).findIndex((photo) => photo.id === open.draft.photoIds[Number(at)]) + 1 })
    if (has(paths, 'contactIds') || has(paths, 'mail')) return words('send.refused.mail')
    if (has(paths, 'cc')) return words('send.held.cc', { list: '' })
  }
  if (dialog === 'answer' && has(paths, 'expectedCreditAmount')) return words('form.held.agreed')
  if (dialog === 'close' && has(paths, 'note')) return words('close.held.note')
  if (dialog === 'cancel' && has(paths, 'reason')) return words('cancel.held.reason')
  return kindWords(error)
}

export interface ClaimRecordModel {
  prefix: string
  can: ClaimsCan
  tab: RecordTab
  claim: Loaded<Claim>
  live: LiveState
  /** B-TH-263: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  personId?: string | null
  /** Changed by someone else while a dialog or the form was open. */
  changed: { at: string } | null
  notice: { tone: 'success' | 'danger' | 'info'; words: Words } | null
  busy: boolean
  dialog: ClaimDialog | null
  dialogProblem: Words | null
  /** The Claim tab's form while it is being changed (null: as read). */
  form: ClaimForm | null
  formProblem: Words | null
  saving: boolean
  /** The CLAIM reason list (read when the form may change the reason). */
  reasons: Part<PickerReason[]>
  /** Lines ticked on the Claim tab (design cases; the view keeps its own). */
  selected?: readonly string[]
  /** B-W2b-14: photo addresses by file id (absent: loading; null: could not be read); the camera step; an upload running. */
  photos?: Readonly<Record<string, string | null>>
  photoStep?: boolean
  uploading?: boolean
  timeZone?: string
}

// ---- B-W2b-14 (SCM-135): the claim's photos and its letter -----------------------------------------------------------------

export const CLAIM_PHOTO_LIMIT = 20

/** Why "Add a photo" is held: the rights, a settled claim, the limit (the API's photoProblems). */
export function photoAddHeld(claim: Pick<Claim, 'status' | 'photos'>, can: ClaimsCan): Words | null {
  if (!can.manage) return words('held.permission', { right: rightRef('purchasing.claims.manage') })
  if (!can.upload) return words('held.permission', { right: rightRef('files.upload') })
  if (claim.status === 'CLOSED' || claim.status === 'CANCELLED') return words('photos.held.settled', { status: `@statusIn.${claim.status}` })
  if (claim.photos.length >= CLAIM_PHOTO_LIMIT) return words('photos.held.full', { max: CLAIM_PHOTO_LIMIT })
  return null
}

/** Why a photo's Remove is held: only a draft's, with files.delete. */
export function photoRemoveHeld(claim: Pick<Claim, 'status'>, can: ClaimsCan): Words | null {
  if (!can.manage) return words('held.permission', { right: rightRef('purchasing.claims.manage') })
  if (!can.remove) return words('held.permission', { right: rightRef('files.delete') })
  if (claim.status !== 'DRAFT') return words('photos.held.sent')
  return null
}

/** Why "Keep a version" of the letter is held. */
export const letterKeepHeld = (can: ClaimsCan): Words | null => (can.manage ? null : words('held.permission', { right: rightRef('purchasing.claims.manage') }))

/** Why opening a stored photo or letter is held. */
export const fileOpenHeld = (can: ClaimsCan): Words | null => (can.files ? null : words('held.permission', { right: rightRef('files.read') }))

/** A photo or letter act refused, in our words. */
export function evidenceRefusal(error: unknown): Words {
  const text = sentence(error)
  if (isApiError(error) && error.kind === 'forbidden') return words('photos.refused.forbidden')
  if (text.includes('only while it is a draft')) return words('photos.held.sent')
  if (text.includes('photos already')) return words('photos.held.full', { max: CLAIM_PHOTO_LIMIT })
  if (text.includes('no more photos')) return words('photos.refused.settled')
  if (text.includes('legal name') || text.includes('registered office') || text.includes('vat number') || text.includes('registro delle imprese')) return words('letter.refused.letterhead')
  if (isApiError(error) && (error.issues.some((issue) => issuePath(issue).includes('contentType')) || error.issues.some((issue) => issuePath(issue).includes('sizeBytes')))) return words('photos.refused.type')
  if (error instanceof TypeError && !isApiError(error)) return words('photos.refused.store')
  return kindWords(error)
}

export interface ClaimRecordActions {
  onRetry?: () => void
  onReload?: () => void
  onDialog?: (dialog: ClaimDialog | null) => void
  onConfirm?: () => void
  onForm?: (form: ClaimForm | null) => void
  onSave?: () => void
  onOpenDdt?: (ddtId: string) => void
  /** B-W2b-14: the claim's photos and letter. */
  onPhotoStep?: (open: boolean) => void
  onPhoto?: (photo: Blob) => void | Promise<void>
  onPhotos?: (fileIds: readonly string[]) => void
  onKeepLetter?: () => void
  onOpenFile?: (fileId: string) => void
  onCopyNumber?: () => void
  onDismissNotice?: () => void
}
