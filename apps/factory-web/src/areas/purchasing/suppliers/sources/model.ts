import { baseFactor, convertibleUnits, type ItemUnits, type Uom } from '@nexus/factory-domain/product/units/units'
import { countedOver, MAX_LEAD_TIME_DAYS, SOURCE_TEXT } from '@nexus/factory-domain/purchasing/sources/sources'
import type { Tone } from '@nexus/ui/primitives'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { MaterialDetail, MaterialOption } from '../../../_shared/buying/api'
import type { LiveState } from '../../../_shared/buying/hooks'
import type { NewSource, Preference, Source, SourceFields, SourceStatus } from './api'
import { quantityInField, readQuantity, twoWaysPhrase } from '../../../../lib/typed-quantity'

/**
 * Approved sources (SCM-005) on the supplier's Items & prices tab (SCR-057) and the material's Supplier prices (SCR-048):
 * the screens' rules, pure — what this person may do (purchasing.view reads, purchasing.sources.manage keeps, the cost
 * grain shows prices), the views of the list, what a typed cell sends (ONE field per PATCH), the API's refusals in this
 * app's words (a key of `purchasing-sources`, never the API's English), the Add dialog's draft, held reasons, the CSV.
 */

/** Words with their values: a key of `purchasing-sources` and its parameters. */
export interface Say {
  key: string
  params?: Readonly<Record<string, string | number>>
}
export const say = (key: string, params?: Say['params']): Say => (params ? { key, params } : { key })

export interface SourcesCan {
  /** purchasing.view: the sources are Purchasing's. */
  view: boolean
  /** purchasing.sources.manage: add, change, archive and restore. */
  manage: boolean
  /** The cost grain: the supplier's price and the last purchase price. */
  cost: boolean
  /** product.materials.view: the material search of Add a source, the material links. */
  materials: boolean
}

export function sourcesCan(permissions: readonly string[]): SourcesCan {
  const held = new Set(permissions)
  return { view: held.has('purchasing.view'), manage: held.has('purchasing.sources.manage'), cost: held.has('money.cost'), materials: held.has('product.materials.view') }
}

// ---- the list's views ----------------------------------------------------------------------------------------------------

export const SOURCE_VIEWS = ['active', 'archived', 'all'] as const
export type SourceView = (typeof SOURCE_VIEWS)[number]
export const viewStatus = (view: SourceView): SourceStatus | 'ALL' => (view === 'active' ? 'ACTIVE' : view === 'archived' ? 'ARCHIVED' : 'ALL')
export const sourceViewOf = (value: string | null | undefined): SourceView => ((SOURCE_VIEWS as readonly string[]).includes(value ?? '') ? (value as SourceView) : 'active')

export const PREFERENCE_TONE: Readonly<Record<Preference, Tone>> = Object.freeze({ PRIMARY: 'success', BACKUP: 'neutral' })
export const STATUS_TONE: Readonly<Record<SourceStatus, Tone>> = Object.freeze({ ACTIVE: 'success', ARCHIVED: 'neutral' })

/** Primary first, then by material, colour (every colour first) and supplier. */
export function sortedSources(rows: readonly Source[]): Source[] {
  return [...rows].sort(
    (a, b) =>
      a.item.code.localeCompare(b.item.code) ||
      (a.colour?.code ?? '').localeCompare(b.colour?.code ?? '') ||
      (a.preference === b.preference ? 0 : a.preference === 'PRIMARY' ? -1 : 1) ||
      a.supplier.name.localeCompare(b.supplier.name),
  )
}

/** A material's suppliers: active, PRIMARY first, then by supplier. */
export function materialSources(rows: readonly Source[]): Source[] {
  return [...rows]
    .filter((row) => row.status === 'ACTIVE')
    .sort((a, b) => (a.preference === b.preference ? 0 : a.preference === 'PRIMARY' ? -1 : 1) || a.supplier.name.localeCompare(b.supplier.name) || (a.colour?.code ?? '').localeCompare(b.colour?.code ?? ''))
}

/** The rows a search keeps: the material's code or name, the supplier's codes or description (case-insensitive). */
export function sourcesMatching(rows: readonly Source[], q: string): Source[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...rows]
  return rows.filter((row) => {
    const text = [row.item.code, row.item.name, row.colour?.code, row.colour?.name, row.supplierArticleCode, row.supplierColourCode, row.description, row.supplier.name].filter(Boolean).join(' ').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** The lead time in words: the source's own days, else the supplier's usual (or unknown). */
export function leadTimeSay(row: Pick<Source, 'leadTimeDays' | 'supplierLeadTimeDays'>): Say {
  if (row.leadTimeDays !== null) return say('lead.days', { count: row.leadTimeDays })
  if (row.supplierLeadTimeDays !== null) return say('lead.usual', { count: row.supplierLeadTimeDays })
  return say('lead.none')
}

// ---- a cell: what it sends ---------------------------------------------------------------------------------------------------

/** The cells a person types in place (autosave per cell: one field per PATCH). */
export const CELL_FIELDS = ['supplierArticleCode', 'supplierColourCode', 'description', 'purchaseUom', 'unitPrice', 'minOrderQty', 'orderMultiple', 'leadTimeDays', 'preference'] as const
export type CellField = (typeof CELL_FIELDS)[number]

/** A cell's save mark: saving, saved, or refused with its words (composed: the DS CellSaveMark speaks English only). */
export type CellMark = { state: 'saving' } | { state: 'saved' } | { state: 'refused'; words: Say }
export const cellKey = (rowId: string, field: CellField) => `${rowId}:${field}`

/** "12,5" or "12.5" → "12.5"; spaces dropped. */
const plain = (text: string) => text.trim().replace(/\s/g, '').replace(',', '.')

/** The cell's value as it stands on the row (as text, for the input). */
export function cellText(row: Source, field: CellField, locale: 'en' | 'it' = 'en'): string {
  const typed = (value: string | null | undefined) => (value === null || value === undefined ? '' : locale === 'it' ? value.replace('.', ',') : value)
  switch (field) {
    case 'leadTimeDays':
      return row.leadTimeDays === null ? '' : String(row.leadTimeDays)
    case 'unitPrice':
    case 'minOrderQty':
    case 'orderMultiple':
      return typed(row[field])
    default:
      return (row[field] as string | null) ?? ''
  }
}

/**
 * What a typed cell sends: the field and its value (null clears it), nothing when it did not change, or why it cannot be
 * sent (a key of `purchasing-sources`). The API checks again (factory-domain purchasing/sources sourceProblems).
 */
export function cellChange(row: Source, field: CellField, typed: string): { fields: SourceFields } | { nothing: true } | { problem: Say } {
  const text = typed.trim()
  if ([cellText(row, field), cellText(row, field, 'it')].some((value) => value.trim() === text)) return { nothing: true }
  switch (field) {
    case 'supplierArticleCode':
    case 'supplierColourCode':
      if (text.length > SOURCE_TEXT.code) return { problem: say('cell.tooLong', { max: SOURCE_TEXT.code }) }
      return { fields: { [field]: text === '' ? null : text } }
    case 'description':
      if (text.length > SOURCE_TEXT.description) return { problem: say('cell.tooLong', { max: SOURCE_TEXT.description }) }
      return { fields: { description: text === '' ? null : text } }
    case 'purchaseUom':
      return { fields: { purchaseUom: text as Uom } }
    case 'preference':
      return text === 'PRIMARY' || text === 'BACKUP' ? { fields: { preference: text } } : { nothing: true }
    case 'unitPrice': {
      if (text === '') return { fields: { unitPrice: null } }
      const value = readQuantity(text, 6)
      return value !== null ? { fields: { unitPrice: value } } : { problem: twoWaysPhrase(text) ?? say('cell.badPrice') }
    }
    case 'minOrderQty':
    case 'orderMultiple': {
      if (text === '') return { fields: { [field]: null } }
      const value = readQuantity(text)
      return value !== null && Number(value) > 0 ? { fields: { [field]: value } } : { problem: twoWaysPhrase(text) ?? say('cell.badQuantity') }
    }
    case 'leadTimeDays': {
      if (text === '') return { fields: { leadTimeDays: null } }
      const value = plain(text)
      if (!/^\d{1,3}$/.test(value) || Number(value) > MAX_LEAD_TIME_DAYS) return { problem: say('cell.badDays', { max: MAX_LEAD_TIME_DAYS }) }
      return { fields: { leadTimeDays: Number(value) } }
    }
  }
}

/** Why a row's cells are text, not inputs (null: they may be typed in). */
export function rowHeld(row: Pick<Source, 'status'>, can: Pick<SourcesCan, 'manage'>): Say | null {
  if (!can.manage) return say('held.noManage')
  if (row.status === 'ARCHIVED') return say('held.archived')
  return null
}

/** The issue paths of a refused write (`body/unitPrice` → `unitPrice`). */
const pathsOf = (error: unknown): string[] => (isApiError(error) ? error.issues.map(issuePath).map((path) => path.replace(/^body[./]/, '')) : [])

/** A refused cell in words: changed by someone else (read again), a field the API refused, archived, no right, no answer. */
export function cellRefusal(error: unknown, field: CellField): { words: Say; reload: boolean } {
  if (!isApiError(error)) return { words: say('problem.write'), reload: false }
  const paths = pathsOf(error)
  if (error.kind === 'conflict' && paths.includes('version')) return { words: say('cell.changed'), reload: true }
  if (error.kind === 'conflict' && error.code === 'invalid_state') return { words: say('cell.archived'), reload: true }
  if (error.kind === 'invalid') {
    if (paths.includes('purchaseUom')) return { words: say('cell.unitNotConverted'), reload: false }
    if (paths.some((path) => path === field || path.startsWith(`${field}.`))) return { words: say(`cell.refused.${field}`), reload: false }
    return { words: say('problem.invalid'), reload: false }
  }
  if (error.kind === 'forbidden' || error.kind === 'step_up') return { words: say('cell.forbidden'), reload: false }
  if (error.kind === 'not_found') return { words: say('problem.gone'), reload: true }
  if (error.kind === 'unavailable') return { words: say('problem.offline'), reload: false }
  return { words: say('problem.write'), reload: false }
}

// ---- Add a source ----------------------------------------------------------------------------------------------------------

export interface AddDraft {
  materialQuery: string
  materials: MaterialOption[] | null
  materialsProblem: string | null
  material: MaterialDetail | null
  materialProblem: string | null
  /** '' every colour. */
  itemColourId: string
  /** 'company' the address's company; 'every' every company of the tenant. */
  scope: 'company' | 'every'
  purchaseUom: string
  unitPrice: string
  currency: string
  minOrderQty: string
  orderMultiple: string
  leadTimeDays: string
  preference: Preference
  /** Somebody sells us this material as the main one already. */
  hasMain: boolean
  supplierArticleCode: string
  supplierColourCode: string
  description: string
  note: string
  busy: boolean
  problem: Say | null
}

export const newAddDraft = (currency: string): AddDraft => ({
  materialQuery: '',
  materials: null,
  materialsProblem: null,
  material: null,
  materialProblem: null,
  itemColourId: '',
  scope: 'company',
  purchaseUom: '',
  unitPrice: '',
  currency,
  minOrderQty: '',
  orderMultiple: '',
  leadTimeDays: '',
  preference: 'BACKUP',
  hasMain: false,
  supplierArticleCode: '',
  supplierColourCode: '',
  description: '',
  note: '',
  busy: false,
  problem: null,
})

/** The material's units as factory-domain reads them (the shared buying read's shape). */
export function unitsOf(material: Pick<MaterialDetail, 'units'>): ItemUnits {
  return {
    baseUom: material.units.base.uom as Uom,
    purchaseUom: material.units.purchase.uom as Uom,
    purchaseFactor: material.units.purchase.factor,
    consumptionUom: material.units.consumption.uom as Uom,
    consumptionFactor: material.units.consumption.factor,
  }
}

/** The units a supplier may sell this material in (the ones it converts to its base unit). */
export const unitsFor = (material: Pick<MaterialDetail, 'units'>): Uom[] => convertibleUnits(unitsOf(material))

/** The unit the price is for: the picked one, else the material's own. */
export const priceUnit = (draft: Pick<AddDraft, 'material' | 'purchaseUom'>): Uom | null => (draft.purchaseUom || draft.material?.purchaseUom || null) as Uom | null
/**
 * The same price said the other way, so a slip shows: a leather is quoted by its area, and 3.20 for a whole hide, or 160 for one ft², is seen only
 * there. For a unit the stock does not count in: what one of the stock's unit costs then. For the leather's area: what a whole hide costs then, and how
 * big one is. null: nothing typed, a number that can be two, or there is no other way.
 */
export function priceOtherWay(draft: Pick<AddDraft, 'material' | 'purchaseUom' | 'unitPrice'>): { readonly price: string; readonly uom: Uom; readonly size: string | null } | null {
  const unit = priceUnit(draft)
  const typed = readQuantity(draft.unitPrice, 6)
  if (!draft.material || !unit || typed === null || Number(typed) <= 0) return null
  const units = unitsOf(draft.material)
  const factor = baseFactor(unit, units)
  if (!factor || !factor.gt(0)) return null
  if (unit !== units.baseUom && !AREA_UOMS.includes(unit)) return { price: (Number(typed) / factor.toNumber()).toFixed(4), uom: units.baseUom, size: null }
  const hide = baseFactor('HIDE', units)
  return hide && hide.gt(0) ? { price: ((Number(typed) * hide.toNumber()) / factor.toNumber()).toFixed(2), uom: 'HIDE', size: hide.div(factor).toDecimalPlaces(1).toFixed() } : null
}
const AREA_UOMS: readonly Uom[] = ['M2', 'DM2', 'FT2']
/** Four places where they say the same; a small price (one metre of a cone of thread) keeps all it has. */
const inFour = (value: string): string => {
  const four = Number(Number(value).toFixed(4))
  return Math.abs(four - Number(value)) <= Number(value) * 1e-6 ? four.toFixed(4) : value
}
/** The unit picked in the window: what stands typed is counted over with it, as for a line that stands (a number that can be two stays as typed). */
export function inUnit(draft: AddDraft, purchaseUom: string): AddDraft {
  const from = priceUnit(draft)
  const next = { ...draft, purchaseUom }
  const to = priceUnit(next)
  if (!draft.material || !from || !to || from === to) return next
  const typed = { unitPrice: readQuantity(draft.unitPrice, 6), minOrderQty: readQuantity(draft.minOrderQty), orderMultiple: readQuantity(draft.orderMultiple) }
  const over = countedOver({ ...typed, purchaseUom: from }, to, unitsOf(draft.material))
  if (!over) return next
  // As the person writes: with their own decimal mark, no zeros behind.
  const comma = [draft.unitPrice, draft.minOrderQty, draft.orderMultiple].some((text) => text.includes(','))
  const shown = (key: keyof typeof typed) => (typed[key] === null || over[key] === null ? draft[key] : quantityInField(inFour(over[key]!), comma ? 'it' : 'en'))
  return { ...next, unitPrice: shown('unitPrice'), minOrderQty: shown('minOrderQty'), orderMultiple: shown('orderMultiple') }
}
/** A line that stands got another unit and its figures were counted over: the way back sends the old ones themselves. null: the same unit. */
export function unitBack(before: Source, after: Source): SourceFields | null {
  if (before.purchaseUom === after.purchaseUom) return null
  return { purchaseUom: before.purchaseUom, minOrderQty: before.minOrderQty, orderMultiple: before.orderMultiple, ...(before.unitPrice === undefined ? {} : { unitPrice: before.unitPrice }) }
}
/** The unit a material's price is typed for at first: a leather's area (each tannery quotes it), else the material's own ('' in the draft). */
export const usualUnit = (material: Pick<MaterialDetail, 'units' | 'purchaseUom'>): string => {
  const base = material.units.base.uom
  return ['HIDE', 'SIDE'].includes(material.purchaseUom) && base !== material.purchaseUom ? base : ''
}

/** Why "Add" is held (null: it may be sent), in the order a person fills the dialog. */
export function addHeld(draft: AddDraft, can: Pick<SourcesCan, 'manage' | 'cost'>, supplier: { companyId: string | null; companyIdOfAddress: string | null }): Say | null {
  if (!can.manage) return say('held.noManage')
  if (draft.busy) return say('held.busy')
  if (!draft.material) return say('add.held.material')
  if (draft.scope === 'every' && supplier.companyId !== null) return say('add.held.oneCompany')
  if (draft.scope === 'company' && !supplier.companyIdOfAddress) return say('add.held.noCompany')
  if (draft.purchaseUom && !unitsFor(draft.material).includes(draft.purchaseUom as Uom)) return say('cell.unitNotConverted')
  const checks: [string, string, (value: string) => boolean][] = [
    ['unitPrice', draft.unitPrice, (value) => readQuantity(value, 6) !== null],
    ['minOrderQty', draft.minOrderQty, (value) => Number(readQuantity(value)) > 0],
    ['orderMultiple', draft.orderMultiple, (value) => Number(readQuantity(value)) > 0],
    ['leadTimeDays', draft.leadTimeDays, (value) => /^\d{1,3}$/.test(plain(value)) && Number(plain(value)) <= MAX_LEAD_TIME_DAYS],
  ]
  for (const [field, value, valid] of checks) if (value.trim() !== '' && !valid(value)) return (field === 'leadTimeDays' ? null : twoWaysPhrase(value)) ?? say(`cell.refused.${field}`)
  if (draft.unitPrice.trim() !== '' && !can.cost) return say('add.held.noCost')
  if (!/^[A-Za-z]{3}$/.test(draft.currency.trim())) return say('add.held.currency')
  return null
}

/** The body of POST /purchasing/supplier-items from the draft (blank fields left out: the API's defaults apply). */
export function addBody(draft: AddDraft, partyId: string, companyIdOfAddress: string | null): NewSource {
  const text = (value: string) => (value.trim() === '' ? undefined : value.trim())
  const number = (value: string) => (value.trim() === '' ? undefined : (readQuantity(value, 6) ?? undefined))
  return {
    companyId: draft.scope === 'every' ? null : companyIdOfAddress,
    partyId,
    itemId: draft.material!.id,
    ...(draft.itemColourId ? { itemColourId: draft.itemColourId } : {}),
    ...(draft.purchaseUom ? { purchaseUom: draft.purchaseUom as Uom } : {}),
    ...(number(draft.unitPrice) !== undefined ? { unitPrice: number(draft.unitPrice)! } : {}),
    currency: draft.currency.trim().toUpperCase(),
    ...(number(draft.minOrderQty) !== undefined ? { minOrderQty: number(draft.minOrderQty)! } : {}),
    ...(number(draft.orderMultiple) !== undefined ? { orderMultiple: number(draft.orderMultiple)! } : {}),
    ...(number(draft.leadTimeDays) !== undefined ? { leadTimeDays: Number(number(draft.leadTimeDays)) } : {}),
    preference: draft.preference,
    ...(text(draft.supplierArticleCode) ? { supplierArticleCode: text(draft.supplierArticleCode)! } : {}),
    ...(text(draft.supplierColourCode) ? { supplierColourCode: text(draft.supplierColourCode)! } : {}),
    ...(text(draft.description) ? { description: text(draft.description)! } : {}),
    ...(text(draft.note) ? { note: text(draft.note)! } : {}),
  }
}

/** A refused Add in words: a duplicate (409), a role not over every company (403), a field, an archived material or supplier. */
export function addRefusal(error: unknown, scope: AddDraft['scope']): Say {
  if (!isApiError(error)) return say('problem.write')
  const paths = pathsOf(error)
  if (error.kind === 'conflict' && error.code === 'invalid_state') return say('add.refused.archived')
  if (error.kind === 'conflict') return say('add.refused.duplicate')
  if (error.kind === 'forbidden' || error.kind === 'step_up') return scope === 'every' ? say('add.refused.everyCompany') : say('cell.forbidden')
  if (error.kind === 'invalid') {
    if (paths.includes('companyId')) return say('add.refused.company')
    if (paths.includes('partyId')) return say('add.refused.notSupplier')
    if (paths.includes('itemColourId')) return say('add.refused.colour')
    if (paths.includes('purchaseUom')) return say('cell.unitNotConverted')
    const field = (['unitPrice', 'minOrderQty', 'orderMultiple', 'leadTimeDays', 'currency', 'supplierArticleCode', 'supplierColourCode', 'description', 'note'] as const).find((name) => paths.includes(name))
    if (field) return say(`cell.refused.${field}`)
    return say('problem.invalid')
  }
  if (error.kind === 'not_found') return say('add.refused.gone')
  if (error.kind === 'unavailable') return say('problem.offline')
  return say('problem.write')
}

// ---- bulk: archive and restore -----------------------------------------------------------------------------------------------

/** The picked rows each bulk verb reaches: Archive the active ones, Restore the archived ones. */
export function bulkReach(rows: readonly Source[], ids: readonly string[]): { archive: Source[]; restore: Source[] } {
  const picked = rows.filter((row) => ids.includes(row.id))
  return { archive: picked.filter((row) => row.status === 'ACTIVE'), restore: picked.filter((row) => row.status === 'ARCHIVED') }
}

/** A refused archive or restore of one row in words. */
export function bulkRefusal(error: unknown, verb: 'archive' | 'restore'): Say {
  if (!isApiError(error)) return say('problem.write')
  if (error.kind === 'conflict' && pathsOf(error).includes('version')) return say('cell.changed')
  if (error.kind === 'conflict' && error.code === 'invalid_state') return say(`bulk.refused.${verb}State`)
  if (error.kind === 'conflict') return say('bulk.refused.restoreDuplicate')
  if (error.kind === 'forbidden' || error.kind === 'step_up') return say('cell.forbidden')
  if (error.kind === 'not_found') return say('problem.gone')
  if (error.kind === 'unavailable') return say('problem.offline')
  return say('problem.write')
}

export interface BulkOutcome {
  verb: 'archive' | 'restore'
  done: number
  refused: { label: string; words: Say }[]
}

// ---- the CSV -------------------------------------------------------------------------------------------------------------------

const csvCell = (value: string | number | null | undefined): string => {
  const text = value === null || value === undefined ? '' : String(value)
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** The picked rows as a CSV (semicolons, as Italian spreadsheet programs read them); prices only with the cost grain. */
export function sourcesCsv(rows: readonly Source[], cost: boolean, words: (key: string, params?: Say['params']) => string): string {
  const header = ['material', 'colour', 'company', 'articleCode', 'colourCode', 'description', 'unit', ...(cost ? ['price', 'currency'] : []), 'moq', 'multiple', 'lead', 'preference', 'status'].map((column) => words(`csv.${column}`))
  const body = rows.map((row) => [
    row.item.code,
    row.colour?.code ?? words('everyColour'),
    row.company?.code ?? words('everyCompany'),
    row.supplierArticleCode,
    row.supplierColourCode,
    row.description,
    row.purchaseUom,
    ...(cost ? [row.unitPrice ?? '', row.currency] : []),
    row.minOrderQty,
    row.orderMultiple,
    row.leadTimeDays,
    words(`preference.${row.preference}`),
    words(`status.${row.status}`),
  ])
  return [header, ...body].map((line) => line.map(csvCell).join(';')).join('\r\n')
}

// ---- the view models -------------------------------------------------------------------------------------------------------

export type SourcesRead = { status: 'loading' } | { status: 'ready'; rows: Source[]; more: boolean } | { status: 'error'; problem: string }

export type SourcesDialog = { kind: 'add'; draft: AddDraft } | { kind: 'archive'; ids: string[]; reason: string; busy: boolean } | { kind: 'restore'; ids: string[]; busy: boolean } | { kind: 'keys' }

export interface ApprovedSourcesModel {
  prefix: string
  can: SourcesCan
  supplier: { id: string; name: string; companyId: string | null; currency: string; status: string }
  /** The address's company (a new source holds for it, unless "every company"). */
  company: { id: string; code: string } | null
  view: SourceView
  q: string
  read: SourcesRead
  cells: Readonly<Record<string, CellMark>>
  selected: readonly string[]
  dialog: SourcesDialog | null
  notice: { tone: 'success' | 'danger' | 'info' | 'warning'; words: Say } | null
  bulk: BulkOutcome | null
  updates: number
  live: LiveState
  /** Design cases: the focused row. */
  focusRow?: number
}

export interface ApprovedSourcesActions {
  onView?: (view: SourceView) => void
  onSearch?: (q: string) => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onMore?: () => void
  onSelect?: (ids: string[]) => void
  onCell?: (row: Source, field: CellField, typed: string) => void
  onDialog?: (dialog: SourcesDialog | null) => void
  onDismissNotice?: () => void
  onExport?: (ids: string[]) => void
  add?: {
    onChange?: (draft: AddDraft) => void
    onMaterialQuery?: (q: string) => void
    onMaterial?: (id: string | null) => void
    onAdd?: () => void
  }
  onArchive?: () => void
  onRestore?: () => void
}

/** A material's Supplier prices: Purchasing's approved sources of it, read only. */
export interface SupplierPricesModel {
  prefix: string
  can: Pick<SourcesCan, 'view' | 'cost'>
  read: SourcesRead
  /** The material's W1 default supplier (said when it has no approved source). */
  defaultSupplier: { id: string; code: string; name: string } | null
}
