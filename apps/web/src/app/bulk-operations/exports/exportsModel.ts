/**
 * Bulk operations › Exports (EXP-1, boards Exports-recent + Exports-new): the words and rules of the page, pure.
 *
 * The server decides what a file holds (money columns follow the rights of the person who made the export, on every
 * run) and who may download it (`downloadMissing`, per viewer); this file only says it in words.
 */

export type ExportWhat = 'products' | 'listings' | 'stock' | 'workbook'
export type ExportFormat = 'csv' | 'xlsx' | 'json' | 'pdf'
export type ExportTab = 'recent' | 'scheduled'

export const PRODUCTS_EXPORT = 'products.export'
export const FINANCIALS_VIEW = 'financials.view'
export const COSTS_VIEW = 'financials.costs.view'

/** Who made an export, as the server says it. */
export type ExportMadeBy = { kind: 'person'; name: string } | { kind: 'schedule'; name: string | null } | { kind: 'unknown' }

/** One export as `GET /api/export-jobs` lists it (never the file). */
export interface ExportJobRow {
  id: string
  jobName: string
  format: string
  targetEntity: string
  columns: unknown
  filters: unknown
  withheldColumns: string[]
  status: string
  rowCount: number
  bytes: number
  errorMessage: string | null
  scheduleId: string | null
  createdAt: string
  completedAt: string | null
  madeBy: ExportMadeBy
  /** The permissions THIS viewer lacks to download the file (empty = they may). */
  downloadMissing: string[]
}

// ── New export: the steps ────────────────────────────────────────────────────

/** The window's steps. A New scheduled export adds When and Delivery before Name (EXP-2); the rest are the same. */
export type StepKey = 'what' | 'columns' | 'rows' | 'format' | 'when' | 'delivery' | 'name'

const STEP_LABEL: Record<StepKey, string> = {
  what: 'What', columns: 'Columns', rows: 'Which rows', format: 'Format', when: 'When', delivery: 'Delivery', name: 'Name',
}

export function stepsFor(kind: 'export' | 'schedule'): { key: StepKey; label: string }[] {
  const keys: StepKey[] = kind === 'schedule'
    ? ['what', 'columns', 'rows', 'format', 'when', 'delivery', 'name']
    : ['what', 'columns', 'rows', 'format', 'name']
  return keys.map((key) => ({ key, label: STEP_LABEL[key] }))
}

/** The main button: "Next: <the next step>", and on the last step "Start export" / "Save schedule". */
export function nextWord(kind: 'export' | 'schedule', index: number): string {
  const steps = stepsFor(kind)
  if (index >= steps.length - 1) return kind === 'schedule' ? 'Save schedule' : 'Start export'
  return `Next: ${steps[index + 1].label.toLowerCase()}`
}

/** The footer's note on the first and the last step. */
export function stepNote(kind: 'export' | 'schedule', index: number): string {
  const last = stepsFor(kind).length - 1
  if (index === 0) return kind === 'schedule' ? 'Nothing runs until you save it.' : 'Nothing is made until the last step.'
  if (index === last) return kind === 'schedule' ? 'It runs when it is next due. Each file shows under Recent.' : 'The file downloads when it is ready. It also stays under Recent.'
  return ''
}

export interface WhatChoice {
  key: ExportWhat
  title: string
  description: string
}

export const WHATS: readonly WhatChoice[] = [
  { key: 'products', title: 'Products', description: 'One row per product or size: SKU, name, brand, prices, stock.' },
  { key: 'listings', title: 'Listings', description: 'One row per channel listing: market, price, quantity, status.' },
  { key: 'stock', title: 'Stock', description: 'One row per SKU and warehouse.' },
  { key: 'workbook', title: 'Catalogue workbook', description: 'One XLSX file with a sheet per channel.' },
]

/** The server's entity for each What (`POST /api/export-jobs` `targetEntity`). */
const ENTITY: Record<ExportWhat, string> = { products: 'product', listings: 'channelListing', stock: 'inventory', workbook: 'catalog' }

export const WHAT_WORD: Record<ExportWhat, string> = {
  products: 'Products', listings: 'Listings', stock: 'Stock', workbook: 'Catalogue workbook',
}

export interface ExportColumn {
  id: string
  label: string
  format?: 'currency' | 'date' | 'number' | 'text'
  /** The permission a person needs to see this column (a money column). */
  permission?: string
}

/** The Products file's columns (ids are the server's product fields). */
export const PRODUCT_COLUMNS: readonly ExportColumn[] = [
  { id: 'sku', label: 'SKU' },
  { id: 'name', label: 'Name' },
  { id: 'brand', label: 'Brand' },
  { id: 'productType', label: 'Type' },
  { id: 'status', label: 'Status' },
  { id: 'basePrice', label: 'Base price', format: 'currency' },
  { id: 'costPrice', label: 'Cost price', format: 'currency', permission: COSTS_VIEW },
  { id: 'totalStock', label: 'Stock', format: 'number' },
  { id: 'lowStockThreshold', label: 'Low-stock threshold', format: 'number' },
  { id: 'amazonAsin', label: 'ASIN' },
  { id: 'ean', label: 'EAN' },
  { id: 'upc', label: 'UPC' },
  { id: 'createdAt', label: 'Created', format: 'date' },
  { id: 'updatedAt', label: 'Updated', format: 'date' },
]

/** The Listings file's columns (ids are the server's row keys, `apps/api/src/services/export/export-rows.ts`). */
export const LISTING_COLUMNS: readonly ExportColumn[] = [
  { id: 'sku', label: 'SKU' },
  { id: 'channel', label: 'Channel' },
  { id: 'market', label: 'Market' },
  { id: 'itemId', label: 'Item ID / ASIN' },
  { id: 'price', label: 'Price', format: 'currency' },
  { id: 'quantity', label: 'Quantity', format: 'number' },
  { id: 'listingStatus', label: 'Status' },
  { id: 'productName', label: 'Product name' },
  { id: 'brand', label: 'Brand' },
  { id: 'channelSku', label: 'Channel SKU' },
  { id: 'salePrice', label: 'Sale price', format: 'currency' },
  { id: 'fulfilment', label: 'Fulfilment' },
  { id: 'lastSyncedAt', label: 'Last synced', format: 'date' },
]

/** The Stock file's columns: one row per SKU × location (own warehouses and Amazon FBA, which is only read). */
export const STOCK_COLUMNS: readonly ExportColumn[] = [
  { id: 'sku', label: 'SKU' },
  { id: 'productName', label: 'Product name' },
  { id: 'location', label: 'Location' },
  { id: 'locationType', label: 'Location type' },
  { id: 'quantity', label: 'On hand', format: 'number' },
  { id: 'reserved', label: 'Reserved', format: 'number' },
  { id: 'available', label: 'Available', format: 'number' },
  { id: 'brand', label: 'Brand' },
  { id: 'locationCode', label: 'Location code' },
  { id: 'reorderThreshold', label: 'Reorder point', format: 'number' },
  { id: 'lastUpdatedAt', label: 'Last updated', format: 'date' },
]

const COLUMNS: Record<ExportWhat, readonly ExportColumn[]> = {
  products: PRODUCT_COLUMNS, listings: LISTING_COLUMNS, stock: STOCK_COLUMNS, workbook: [],
}

/** Ticked when a What is picked: the first eight Products columns (the board), the first seven of Listings and Stock. */
export function defaultColumns(what: ExportWhat): readonly string[] {
  return COLUMNS[what].slice(0, what === 'products' ? 8 : 7).map((c) => c.id)
}

/** The columns offered to this person: a money column only to a person who may see it (the server checks again). */
export function offeredColumns(what: ExportWhat, sees: (permission: string) => boolean): ExportColumn[] {
  return COLUMNS[what].filter((c) => !c.permission || sees(c.permission))
}

/** The sheets of a Catalogue workbook a person may pick (the Products sheet is always in it). */
export const WORKBOOK_CHANNELS = [
  { key: 'AMAZON', label: 'Amazon' },
  { key: 'EBAY', label: 'eBay' },
  { key: 'SHOPIFY', label: 'Shopify' },
] as const
export type WorkbookChannel = (typeof WORKBOOK_CHANNELS)[number]['key']

export interface StatusChoice { value: string; label: string }

/** A product's status (Products, Stock, Catalogue workbook). */
export const STATUS_CHOICES: readonly StatusChoice[] = [
  { value: '', label: 'Any status' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'INACTIVE', label: 'Inactive' },
]

/** A listing's status (Listings). */
export const LISTING_STATUS_CHOICES: readonly StatusChoice[] = [
  { value: '', label: 'Any status' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'ENDED', label: 'Ended' },
  { value: 'ERROR', label: 'Error' },
]

export function statusChoices(what: ExportWhat): readonly StatusChoice[] {
  return what === 'listings' ? LISTING_STATUS_CHOICES : STATUS_CHOICES
}

export interface FormatChoice { key: ExportFormat; title: string; description: string }
export const FORMATS: readonly FormatChoice[] = [
  { key: 'csv', title: 'CSV', description: 'Opens in any spreadsheet.' },
  { key: 'xlsx', title: 'XLSX', description: 'An Excel file.' },
  { key: 'json', title: 'JSON', description: 'For another system to read.' },
  { key: 'pdf', title: 'PDF', description: 'A list to print or send.' },
]

export const WORKBOOK_FORMAT_NOTE = 'A Catalogue workbook is always one XLSX file with a sheet per channel.'

/** Why a format cannot be picked for this What. */
export function formatHeld(what: ExportWhat, format: ExportFormat): string | undefined {
  return what === 'workbook' && format !== 'xlsx' ? WORKBOOK_FORMAT_NOTE : undefined
}

/** Everything the window collects. */
export interface ExportDraft {
  what: ExportWhat
  columns: readonly string[]
  channels: readonly WorkbookChannel[]
  status: string
  brand: string
  format: ExportFormat
  name: string
}

/** A one-off file: "Products 2026-12-08". A schedule: "Products schedule" (it makes a file every time). */
export type ExportKind = 'export' | 'schedule'

export function defaultName(what: ExportWhat, today: Date, kind: ExportKind = 'export'): string {
  return kind === 'schedule' ? `${WHAT_WORD[what]} schedule` : `${WHAT_WORD[what]} ${today.toISOString().slice(0, 10)}`
}

export function newDraft(today: Date, kind: ExportKind = 'export'): ExportDraft {
  return {
    what: 'products',
    columns: defaultColumns('products'),
    channels: WORKBOOK_CHANNELS.map((c) => c.key),
    status: 'ACTIVE',
    brand: '',
    format: 'csv',
    name: defaultName('products', today, kind),
  }
}

/** The draft with another What: the workbook is always XLSX; the name follows the What while nobody typed one. */
export function withWhat(draft: ExportDraft, what: ExportWhat, today: Date, kind: ExportKind = 'export'): ExportDraft {
  const named = draft.name.trim() === '' || draft.name === defaultName(draft.what, today, kind)
  const statusKept = statusChoices(what).some((c) => c.value === draft.status)
  return {
    ...draft,
    what,
    columns: what === draft.what ? draft.columns : defaultColumns(what),
    status: statusKept ? draft.status : 'ACTIVE',
    format: what === 'workbook' ? 'xlsx' : draft.format,
    name: named ? defaultName(what, today, kind) : draft.name,
  }
}

/** Why the step's main button cannot go on, or nothing (When and Delivery: `scheduleStepHeld`). */
export function stepHeld(step: StepKey, draft: ExportDraft, offered: readonly ExportColumn[]): string | undefined {
  if (step === 'columns') {
    if (draft.what === 'workbook') return draft.channels.length === 0 ? 'Pick at least one channel sheet' : undefined
    return pickedColumns(draft, offered).length === 0 ? 'Pick at least one column' : undefined
  }
  if (step === 'name') return draft.name.trim() === '' ? 'Give it a name' : undefined
  return undefined
}

/** The picked columns that are offered, in the list's order. */
export function pickedColumns(draft: ExportDraft, offered: readonly ExportColumn[]): ExportColumn[] {
  const picked = new Set(draft.columns)
  return offered.filter((c) => picked.has(c.id))
}

/** "Status Active · brand Acme", "Any status · any brand". */
export function whichRowsWords(status: string, brand: string, what: ExportWhat = 'products'): string {
  const s = statusChoices(what).find((c) => c.value === status)
  const statusWords = status ? `Status ${s?.label ?? status}` : 'Any status'
  return `${statusWords} · ${brand.trim() ? `brand ${brand.trim()}` : 'any brand'}`
}

/** `POST /api/export-jobs`: the server runs it at once and answers with the finished (or failed) row. */
export function exportBody(draft: ExportDraft, offered: readonly ExportColumn[]): Record<string, unknown> {
  const filters: Record<string, unknown> = {}
  // A Listings file filters on the listing's own status; the others on the product's.
  if (draft.status) filters[draft.what === 'listings' ? 'listingStatus' : 'status'] = draft.status
  if (draft.brand.trim()) filters.brand = draft.brand.trim()
  if (draft.what === 'workbook') {
    return {
      jobName: draft.name.trim(),
      format: 'workbook',
      targetEntity: 'catalog',
      columns: [],
      filters: { ...filters, channels: [...draft.channels] },
    }
  }
  return {
    jobName: draft.name.trim(),
    format: draft.format,
    targetEntity: ENTITY[draft.what],
    columns: pickedColumns(draft, offered).map(({ id, label, format }) => (format ? { id, label, format } : { id, label })),
    filters: Object.keys(filters).length > 0 ? filters : null,
  }
}

// ── Recent: the list ─────────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "Cost price", "Cost price and Min margin", "A, B and C". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

export function isWorkbook(job: Pick<ExportJobRow, 'format' | 'targetEntity'>): boolean {
  return job.format === 'workbook' || job.targetEntity === 'catalog'
}

export function whatOf(job: Pick<ExportJobRow, 'format' | 'targetEntity'>): string {
  if (isWorkbook(job)) return 'Catalogue workbook'
  if (job.targetEntity === 'channelListing') return 'Listings'
  if (job.targetEntity === 'inventory') return 'Stock'
  return 'Products'
}

export function formatOf(job: Pick<ExportJobRow, 'format'>): string {
  return job.format === 'workbook' ? 'XLSX' : job.format.toUpperCase()
}

/** The line a file made without some columns carries (never dropped silently; lead ruling). */
export function withheldLine(job: Pick<ExportJobRow, 'withheldColumns'>): string | null {
  if (!job.withheldColumns?.length) return null
  return `${listWords(job.withheldColumns)} left out: the person who made this export may not see costs.`
}

/** The row's second line under its name: what went in the file. */
export function rowSub(job: Pick<ExportJobRow, 'format' | 'targetEntity' | 'columns' | 'filters' | 'withheldColumns'>): string {
  if (isWorkbook(job)) return 'One sheet per channel'
  const count = Array.isArray(job.columns) ? job.columns.length - (job.withheldColumns?.length ?? 0) : null
  const filters = (job.filters ?? {}) as { status?: unknown; listingStatus?: unknown; brand?: unknown }
  const status = typeof filters.listingStatus === 'string' ? filters.listingStatus : filters.status
  const scope = [
    typeof status === 'string' ? `status ${LISTING_STATUS_CHOICES.find((c) => c.value === status)?.label ?? status}` : null,
    typeof filters.brand === 'string' ? `brand ${filters.brand}` : null,
  ].filter(Boolean).join(' · ')
  const what = whatOf(job).toLowerCase()
  return [count != null ? plural(count, 'column', 'columns') : null, scope || `all ${what}`].filter(Boolean).join(' · ')
}

export interface StatusWords { words: string; tone: 'success' | 'info' | 'danger' | 'neutral' }
export function statusOf(status: string): StatusWords {
  if (status === 'COMPLETED') return { words: 'Completed', tone: 'success' }
  if (status === 'RUNNING') return { words: 'Running', tone: 'info' }
  if (status === 'PENDING') return { words: 'Waiting', tone: 'neutral' }
  if (status === 'FAILED') return { words: 'Failed', tone: 'danger' }
  return { words: status, tone: 'neutral' }
}

export function rowsOf(job: Pick<ExportJobRow, 'status' | 'rowCount' | 'format' | 'targetEntity'>): string {
  // The workbook builder does not count rows (it says "One sheet per channel"): no number rather than a false 0.
  if (job.status !== 'COMPLETED' || isWorkbook(job)) return '—'
  return job.rowCount.toLocaleString('en-US')
}

export function sizeOf(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function madeByOf(madeBy: ExportMadeBy): { who: string; sub: string | null } {
  if (madeBy.kind === 'person') return { who: madeBy.name, sub: null }
  if (madeBy.kind === 'schedule') return { who: 'Schedule', sub: madeBy.name }
  return { who: 'Not recorded', sub: null }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')

/** "Today" / "Yesterday" / "6 Dec" (and the year when it is not this year), and "14:24", in the browser's time. */
export function whenOf(iso: string, now: Date): { day: string; time: string } {
  const at = new Date(iso)
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOf(now) - startOf(at)) / 86_400_000)
  const day = days === 0
    ? 'Today'
    : days === 1
      ? 'Yesterday'
      : `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === now.getFullYear() ? '' : ` ${at.getFullYear()}`}`
  return { day, time: `${pad(at.getHours())}:${pad(at.getMinutes())}` }
}

/** The right names as the Team page shows them (role editor: group › label). */
const RIGHTS: Record<string, { noun: string; right: string }> = {
  'financials.costs.view': { noun: 'cost', right: "'Costs view' (Financial fields)" },
  'financials.margins.view': { noun: 'margin', right: "'Margins view' (Financial fields)" },
  'financials.fees.view': { noun: 'fee', right: "'Fees view' (Financial fields)" },
}
const rightOf = (permission: string) => RIGHTS[permission] ?? { noun: 'money', right: `'${permission}'` }

export const EXPORT_RIGHT_HELD = "You need 'Export' (Products & catalog) to make an export."

/** Why this viewer cannot download the file, or nothing. */
export function downloadHeld(job: Pick<ExportJobRow, 'status' | 'downloadMissing'>): string | undefined {
  if (job.status === 'RUNNING' || job.status === 'PENDING') return 'Still making the file'
  if (job.status === 'FAILED') return 'No file: this export failed'
  if (job.status !== 'COMPLETED') return 'No file to download'
  if (job.downloadMissing.length > 0) {
    const rights = job.downloadMissing.map(rightOf)
    return `This file has ${listWords(rights.map((r) => r.noun))} columns. You need ${listWords(rights.map((r) => r.right))} to download it.`
  }
  return undefined
}

/** The pill in the page header: how fresh the list is. */
export function freshnessOf(state: { lastFetchedAt: number | null; error: boolean; loading: boolean }, now: number): StatusWords {
  if (state.error) return { words: 'Could not refresh', tone: 'danger' }
  if (state.lastFetchedAt == null) return { words: 'Loading…', tone: 'neutral' }
  const seconds = Math.max(0, Math.round((now - state.lastFetchedAt) / 1000))
  const ago = seconds < 60 ? `${Math.max(seconds, 1)} s` : seconds < 3600 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h`
  return { words: `Updated ${ago} ago`, tone: 'success' }
}

export const REFRESH_CHOICES = [
  { value: '0', label: 'Refresh: off' },
  { value: '5', label: 'Refresh every 5 min' },
  { value: '15', label: 'Refresh every 15 min' },
] as const

export function searchRows<T extends { jobName: string }>(rows: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase()
  return q ? rows.filter((r) => r.jobName.toLowerCase().includes(q)) : [...rows]
}

export function countWords(n: number): string {
  return n === 1 ? 'export' : 'exports'
}

export function deleteLabel(n: number): string {
  return n === 1 ? 'Delete…' : `Delete ${n.toLocaleString('en-US')}…`
}

/** The standard confirm's words for deleting these exports. */
export function deleteQuestion(rows: readonly Pick<ExportJobRow, 'jobName'>[]): { title: string; confirmLabel: string; consequences: string[] } {
  if (rows.length === 1) {
    return {
      title: `Delete the export “${rows[0].jobName}”?`,
      confirmLabel: 'Delete export',
      consequences: ['Removes the file and its row for good.', 'Nothing changes in your products or on any channel.'],
    }
  }
  return {
    title: `Delete ${plural(rows.length, 'export', 'exports')}?`,
    confirmLabel: `Delete ${plural(rows.length, 'export', 'exports')}`,
    consequences: ['Removes the files and their rows for good.', 'Nothing changes in your products or on any channel.'],
  }
}

/** What the toast says after a delete, from the calls' own answers. */
export function deleteResultWords(deleted: number, failed: number): { words: string; tone: 'success' | 'warning' | 'danger' } {
  if (failed === 0) return { words: `${plural(deleted, 'export', 'exports')} deleted.`, tone: 'success' }
  if (deleted === 0) return { words: `Nothing deleted: ${plural(failed, 'export', 'exports')} could not be deleted. Try again.`, tone: 'danger' }
  return { words: `${plural(deleted, 'export', 'exports')} deleted. ${plural(failed, 'export', 'exports')} could not be deleted.`, tone: 'warning' }
}

/** What the toast says when "Start export" comes back. */
export function startResultWords(job: Pick<ExportJobRow, 'jobName' | 'status' | 'rowCount' | 'errorMessage' | 'withheldColumns' | 'format' | 'targetEntity'>): { words: string; tone: 'success' | 'warning' | 'danger' } {
  if (job.status === 'FAILED') return { words: `“${job.jobName}” failed: ${job.errorMessage ?? 'no reason given.'}`, tone: 'danger' }
  if (job.status !== 'COMPLETED') return { words: `“${job.jobName}” is being made. It shows under Recent when it is ready.`, tone: 'success' }
  const rows = isWorkbook(job) ? '' : ` ${plural(job.rowCount, 'row', 'rows')}.`
  const left = withheldLine(job)
  return { words: `“${job.jobName}” is ready.${rows}${left ? ` ${left}` : ''}`, tone: left ? 'warning' : 'success' }
}

/** The file name the server gave the download (`Content-Disposition`), or a safe one from the export's name. */
export function downloadName(disposition: string | null, job: Pick<ExportJobRow, 'jobName' | 'format'>): string {
  const match = disposition?.match(/filename="([^"]+)"/)
  if (match) return match[1]
  const ext = job.format === 'workbook' ? 'xlsx' : job.format
  return `${job.jobName.replace(/[^a-z0-9_-]+/gi, '_')}.${ext}`
}

export function tabOf(param: string | null): ExportTab {
  return param === 'scheduled' ? 'scheduled' : 'recent'
}
