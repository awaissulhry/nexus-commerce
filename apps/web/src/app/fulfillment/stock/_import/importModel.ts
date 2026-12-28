/**
 * ISR v2 ST-16 — Stock › Import / Export, the pure part (boards S11, S11b, S11P). Framework-free: the tests import it
 * in Node. Each rule has one copy here (the old wizard that shared it was removed at ST-19).
 *
 *   Map       autoMapHeaders (English, Italian, Amazon and eBay headers; a SKU-like header beats a name), headerOrigin
 *             ("Amazon header"), parseQuantityCell (Italian and English separators, whole numbers only), buildRows
 *             (rows kept + rows dropped with their reason), the saved mappings (20 kept, last used first)
 *   Resolve   tier counts, the rows that need a person, the alias entries to save
 *   Preview   rowKind (Change · Unchanged · Skipped · Error, "Qty empty" never becomes 0), the file-does counts,
 *             applyRows (Follow, Buffer, Unit cost and the on-hand the preview saw go to the server — ST-1 §6.3)
 *   Done      failureWords (CHANGED_SINCE_PREVIEW in words), retryRows (the job's own settings), job words
 */

import { typedAmount } from '@/lib/typed-money'
import { keptLong, keptTab } from '@/lib/workspaces/kept'

// ── Types (the API's shapes, apps/api/src/services/stock-import.service.ts) ─────────────────────────────────────────

export type ImportMode = 'ADJUST' | 'SET'
export type ImportTarget = 'WAREHOUSE' | 'CHANNEL' | 'BOTH'
export type ResolutionTier = 'EXACT' | 'ALIAS' | 'CHANNEL_SKU' | 'FUZZY_NAME' | 'BARCODE' | 'UNRESOLVED'
export type WizardStep = 'UPLOAD' | 'MAP' | 'RESOLVE' | 'PREVIEW' | 'APPLY'
export type MapField = 'identifier' | 'quantity' | 'notes' | 'channel' | 'marketplace' | 'follow' | 'buffer' | 'unitCost'

export const STEPS: readonly WizardStep[] = ['UPLOAD', 'MAP', 'RESOLVE', 'PREVIEW', 'APPLY']

export interface ParsedFileResult {
  filename: string
  kind: string
  delimiter: string | null
  headers: string[]
  totalRows: number
  truncated: boolean
  /** All parsed rows (the server parses once, capped at 5000). */
  rows: Record<string, unknown>[]
  preview: Record<string, unknown>[]
}

export interface DroppedRow {
  /** 1-based data row in the file (the header row not counted). */
  line: number
  identifier: string
  rawQty: string
  reason: string
}

export interface FileRow {
  raw: string
  quantity: number
  notes?: string
  channel?: string
  marketplace?: string
  follow?: string
  buffer?: number
  unitCost?: number
}

export interface Candidate { productId: string; sku: string; name: string; score: number }

export interface ResolvedRow extends FileRow {
  productId: string | null
  productName: string | null
  resolvedSku: string | null
  tier: ResolutionTier
  candidates: Candidate[]
  _skipped?: boolean
  _override?: { productId: string; sku: string; name: string }
  /** Save this row's match as an alias when the person moves on (fuzzy and hand-picked rows). */
  _saveAlias?: boolean
}

export interface ChannelListingPreview {
  id: string
  channel: string
  marketplace: string
  current: number
  wouldBe: number
  clamped: boolean
}

export interface PreviewRow extends ResolvedRow {
  currentWarehouseQty: number | null
  wouldBeWarehouseQty: number | null
  currentChannelQty: number | null
  wouldBeChannelQty: number | null
  channelListings: ChannelListingPreview[]
  warnings: string[]
  error: string | null
  /** The product's brand (absent from an older API and from a row without a product). */
  brand?: string | null
  /** Stable index in the preview (row key, inline edit identity). */
  _idx: number
  /** The Qty field was cleared: the row waits for a number (never sent as 0). */
  _qtyEmpty?: boolean
}

export interface JobResult {
  sku: string
  raw: string
  applied: boolean
  error?: string
  warehouseApplied?: boolean
  channelApplied?: boolean
  quantity?: number
  channel?: string
  marketplace?: string
}

export interface ImportJob {
  id: string
  filename: string | null
  fileKind: string | null
  locationCode: string
  mode: string
  target: string
  totalRows: number
  succeeded: number
  failed: number
  skipped: number
  status: string
  appliedAt: string | null
  createdAt: string
  errorSummary?: string | null
  startedAt?: string | null
  progressAt?: string | null
  processedRows?: number | null
  createdBy?: string | null
  revertedByJobId?: string | null
  results?: JobResult[] | null
}

export interface ApplyProgress {
  jobId: string
  status: string
  total: number
  processed: number
  succeeded: number
  failed: number
  skipped: number
  rowsPerSec: number | null
  etaSeconds: number | null
  errorSummary?: string | null
}

export interface AliasRow {
  id: string
  alias: string
  raw: string
  source: string
  createdAt: string
  product: { id: string; sku: string; name: string }
}

export interface StockLocation { id: string; code: string; name: string; type: string; isActive: boolean }

export const TERMINAL = new Set(['APPLIED', 'PARTIAL', 'FAILED', 'CANCELLED'])
export const MAX_BYTES = 10_000_000
export const ACCEPT = '.csv,.tsv,.txt,.xlsx,.json'

// ── Map: headers ─────────────────────────────────────────────────────────────────────────────────────────────────────

// In PRIORITY order per field. A sku-like header must beat a name-like one: a file with both resolves by SKU.
export const IDENTIFIER_HEADER_TIERS: string[][] = [
  ['sku', 'seller sku', 'merchant sku', 'msku', 'sku1', 'custom label', 'custom label sku',
    'item code', 'item no', 'part no', 'product code', 'code', 'codice', 'codice articolo',
    'articolo', 'riferimento', 'cod'],
  ['asin', 'asin1', 'fnsku', 'item id', 'itemid', 'item number', 'numero oggetto'],
  ['ean', 'ean13', 'barcode', 'gtin', 'upc', 'codice a barre', 'codice ean'],
  ['product name', 'name', 'title', 'item name', 'product title', 'nome', 'nome prodotto',
    'titolo', 'descrizione', 'descrizione articolo'],
]
export const QUANTITY_HEADER_TIERS: string[][] = [
  ['quantity', 'qty', 'quantità', 'quantita', 'qta', 'q tà', 'qtà', 'quantity available',
    'available quantity', 'qty on hand', 'on hand', 'stock qty'],
  ['stock', 'units', 'change', 'delta', 'giacenza', 'pezzi', 'pz', 'disponibilità',
    'disponibilita', 'available', 'inventory', 'count', 'scorte'],
]
export const NOTES_HEADERS = ['notes', 'note', 'comment', 'comments', 'remarks', 'memo', 'commento', 'osservazioni']
export const CHANNEL_HEADERS = ['channel', 'canale']
export const FOLLOW_HEADERS = ['follow', 'sync', 'sync mode', 'mode', 'segui', 'modalità']
export const BUFFER_HEADERS = ['buffer', 'stock buffer', 'riserva', 'scorta di sicurezza']
export const MARKETPLACE_HEADERS = ['marketplace', 'market', 'mercato', 'country', 'paese']
export const UNIT_COST_HEADERS = ['unit cost', 'unitcost', 'cost', 'cost price', 'costo', 'costo unitario', 'prezzo di costo', 'prezzo acquisto']

const AMAZON_HEADERS = new Set(['seller sku', 'sku1', 'asin', 'asin1', 'fnsku', 'quantity available', 'merchant sku', 'msku'])
const EBAY_HEADERS = new Set(['custom label', 'custom label sku', 'item id', 'itemid', 'item number', 'available quantity'])
const ITALIAN_HEADERS = new Set([
  'codice', 'codice articolo', 'articolo', 'riferimento', 'cod', 'numero oggetto', 'codice a barre', 'codice ean', 'nome',
  'nome prodotto', 'titolo', 'descrizione', 'descrizione articolo', 'quantità', 'quantita', 'qta', 'q tà', 'qtà', 'giacenza',
  'pezzi', 'pz', 'disponibilità', 'disponibilita', 'scorte', 'commento', 'osservazioni', 'canale', 'segui', 'modalità',
  'riserva', 'scorta di sicurezza', 'mercato', 'paese', 'costo', 'costo unitario', 'prezzo di costo', 'prezzo acquisto',
])

/** Lowercase, punctuation to spaces: the key the dictionaries use. */
export function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[_\-./()[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Where a header comes from, for the Map step's third column: "Amazon header", "eBay header", "Italian header". */
export function headerOrigin(header: string | null | undefined): string | null {
  if (!header) return null
  const n = normalizeHeader(header)
  if (AMAZON_HEADERS.has(n)) return 'Amazon header'
  if (EBAY_HEADERS.has(n)) return 'eBay header'
  if (ITALIAN_HEADERS.has(n)) return 'Italian header'
  return null
}

/** The file's header → the field it fills, picked from the dictionaries (each header used once). */
export function autoMapHeaders(headers: string[]): Record<string, string> {
  const result: Record<string, string> = {}
  const taken = new Set<string>()
  const claim = (field: MapField, tiers: string[][]) => {
    for (const tier of tiers) {
      for (const h of headers) {
        if (taken.has(h)) continue
        if (tier.includes(normalizeHeader(h))) {
          result[h] = field
          taken.add(h)
          return
        }
      }
    }
  }
  claim('identifier', IDENTIFIER_HEADER_TIERS)
  claim('quantity', QUANTITY_HEADER_TIERS)
  claim('notes', [NOTES_HEADERS])
  claim('channel', [CHANNEL_HEADERS])
  claim('marketplace', [MARKETPLACE_HEADERS])
  claim('follow', [FOLLOW_HEADERS])
  claim('buffer', [BUFFER_HEADERS])
  claim('unitCost', [UNIT_COST_HEADERS])
  return result
}

/** The header mapped to a field, or ''. */
export function columnFor(colMap: Record<string, string>, field: MapField): string {
  return Object.entries(colMap).find(([, v]) => v === field)?.[0] ?? ''
}

/** Map `field` to `header` ('' = no column); a header fills one field only. */
export function setColumn(colMap: Record<string, string>, field: MapField, header: string): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [h, f] of Object.entries(colMap)) if (f !== field && h !== header) next[h] = f
  if (header) next[header] = field
  return next
}

// ── Map: cells ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A quantity cell to a whole number. Excel numbers, "+5", accounting "(5)", Italian and English separators ("1.234" /
 * "1,234" thousands; "1,5" / "1.5" decimals are refused as "not a whole number"). Letters are a mapping mistake,
 * never guessed.
 */
export function parseQuantityCell(value: unknown): { qty: number } | { reason: string } {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { reason: 'not a number' }
    if (!Number.isInteger(value)) return { reason: 'not a whole number' }
    if (Math.abs(value) > 1_000_000) return { reason: 'out of range' }
    return { qty: value }
  }
  let s = String(value ?? '').trim()
  if (!s) return { reason: 'empty quantity' }
  s = s.replace(/\s/g, '')
  const paren = /^\((.+)\)$/.exec(s)
  if (paren) s = `-${paren[1]}`
  s = s.replace(/^\+/, '')
  if (!/^-?[\d.,]+$/.test(s)) return { reason: 'not a number' }
  const neg = s.startsWith('-')
  const digits = neg ? s.slice(1) : s
  const lastDot = digits.lastIndexOf('.')
  const lastComma = digits.lastIndexOf(',')
  let normalized = digits
  if (lastDot !== -1 && lastComma !== -1) {
    const group = lastDot > lastComma ? ',' : '.'
    normalized = digits.split(group).join('')
    if (group === '.') normalized = normalized.replace(',', '.')
  } else if (lastComma !== -1 || lastDot !== -1) {
    const sep = lastComma !== -1 ? ',' : '.'
    const parts = digits.split(sep)
    const isGrouping = parts.length >= 2 && parts[0].length >= 1 && parts[0].length <= 3 && parts.slice(1).every((p) => p.length === 3)
    normalized = isGrouping ? parts.join('') : parts.join('.')
  }
  const n = Number(neg ? `-${normalized}` : normalized)
  if (!Number.isFinite(n)) return { reason: 'not a number' }
  if (!Number.isInteger(n)) return { reason: 'not a whole number' }
  if (Math.abs(n) > 1_000_000) return { reason: 'out of range' }
  return { qty: n }
}

/**
 * A money cell ("12,50", "€ 12.50", "1.234,56", 12.5) to a number; empty → undefined; no amount, or one that reads two ways
 * ("1.050") → NaN: the row is an error and stays out, because a wrong cost would stay in the value of the stock.
 */
export function parseMoneyCell(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  const read = typedAmount(String(value ?? '').replace(/[€\s]/g, ''))
  return read === null ? undefined : read ?? Number.NaN
}

/** The file named a unit cost and it could not be read (NaN here, `null` once it went through the server as JSON). */
export const costUnread = (r: Pick<FileRow, 'unitCost'>): boolean => r.unitCost !== undefined && !Number.isFinite(r.unitCost)
export const COST_UNREAD = 'Unit cost not read: write it like 25,90 in the file, or leave it empty'

/** What stops this row: an emptied Qty, the server's own words, a unit cost that could not be read. Null: it can go in. */
export function rowError(r: Pick<PreviewRow, 'unitCost' | 'error' | '_qtyEmpty'>): string | null {
  return r._qtyEmpty ? 'Qty empty' : r.error || (costUnread(r) ? COST_UNREAD : null)
}

export interface BuiltRows { rows: FileRow[]; dropped: DroppedRow[] }

/** The file's rows through the mapping: rows kept, and rows dropped with their reason (blank lines ignored). */
export function buildRowsFromParsed(fileRows: Record<string, unknown>[], colMap: Record<string, string>): BuiltRows {
  const col = (f: MapField) => columnFor(colMap, f) || undefined
  const idCol = col('identifier')
  const qtyCol = col('quantity')
  const notesCol = col('notes')
  const channelCol = col('channel')
  const mpCol = col('marketplace')
  const followCol = col('follow')
  const bufferCol = col('buffer')
  const costCol = col('unitCost')
  if (!idCol || !qtyCol) return { rows: [], dropped: [] }
  const rows: FileRow[] = []
  const dropped: DroppedRow[] = []
  fileRows.forEach((row, i) => {
    const raw = String(row[idCol] ?? '').trim()
    const rawQty = String(row[qtyCol] ?? '').trim()
    if (!raw && !rawQty) return
    if (!raw) { dropped.push({ line: i + 1, identifier: '', rawQty, reason: 'empty identifier' }); return }
    const parsed = parseQuantityCell(row[qtyCol])
    if ('reason' in parsed) { dropped.push({ line: i + 1, identifier: raw, rawQty, reason: parsed.reason }); return }
    const text = (c: string | undefined) => (c ? String(row[c] ?? '').trim() : '')
    const bufferText = text(bufferCol)
    const cost = costCol ? parseMoneyCell(row[costCol]) : undefined
    rows.push({
      raw,
      quantity: parsed.qty,
      ...(text(notesCol) ? { notes: text(notesCol) } : {}),
      ...(text(channelCol) ? { channel: text(channelCol).toUpperCase() } : {}),
      ...(text(mpCol) ? { marketplace: text(mpCol).toUpperCase() } : {}),
      ...(text(followCol) ? { follow: text(followCol) } : {}),
      ...(bufferText !== '' ? { buffer: Number(bufferText) } : {}),
      ...(cost !== undefined ? { unitCost: cost } : {}),
    })
  })
  return { rows, dropped }
}

/** "3 dropped (no SKU)" — the reasons with their counts, most first. */
export function droppedWords(dropped: readonly DroppedRow[]): string {
  const counts = new Map<string, number>()
  for (const d of dropped) counts.set(d.reason, (counts.get(d.reason) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n} ${r === 'empty identifier' ? 'no SKU' : r}`).join(' · ')
}

// ── CSV ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** An RFC-safe CSV cell (quotes, commas, semicolons, new lines). */
export function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const csvLines = (rows: readonly unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n')

/** The CSV template the header button gives. */
export function templateCsv(): string {
  return csvLines([
    ['sku', 'quantity', 'follow', 'buffer', 'unit cost', 'notes'],
    ['GAL-JK-BLK-M', '+5', '', '', '61.20', 'received from supplier'],
    ['GAL-JK-YEL-L', '-2', '', '', '', 'damaged'],
    ['GAL-JK-BLK-L', '12', 'Follow', '2', '', ''],
  ]) + '\r\n'
}

export function droppedCsv(dropped: readonly DroppedRow[]): string {
  return csvLines([['row', 'identifier', 'quantity', 'reason'], ...dropped.map((d) => [d.line, d.identifier, d.rawQty, d.reason])])
}

// ── Saved mappings (localStorage, 20 kept, last used first) ──────────────────────────────────────────────────────────

export const MAPPING_STORE_KEY = 'nexus.stockImport.mappings'
export const WIZARD_SESSION_KEY = 'nexus.stockImport.session'
/** The mappings of this business; one from before the business stood in the name is read until it has its own. */
export const mappingStore = { getItem: (name: string) => keptLong.get(name, name), setItem: (name: string, value: string): void => { keptLong.set(name, value) } }
/** The import on the screen, over a reload: a file of one business never comes back in the next one. */
export const wizardSession = { read: () => keptTab.get(WIZARD_SESSION_KEY), keep: (text: string) => keptTab.set(WIZARD_SESSION_KEY, text), drop: () => keptTab.drop(WIZARD_SESSION_KEY) }
export const MAPPINGS_KEPT = 20

interface KeyValueStore { getItem(key: string): string | null; setItem(key: string, value: string): void }
interface SavedMapping { colMap: Record<string, string>; savedAt: number; filename: string | null }

export function headerSignature(headers: string[]): string {
  return headers.map((h) => h.trim().toLowerCase()).join('')
}

function readStore(store: KeyValueStore | null | undefined): Record<string, SavedMapping> {
  try { return JSON.parse(store?.getItem(MAPPING_STORE_KEY) ?? '{}') ?? {} } catch { return {} }
}

export function loadSavedMapping(headers: string[], store: KeyValueStore | null | undefined): Record<string, string> | null {
  return readStore(store)[headerSignature(headers)]?.colMap ?? null
}

export function saveMapping(headers: string[], colMap: Record<string, string>, filename: string | null, store: KeyValueStore | null | undefined, now = Date.now()): void {
  if (!store) return
  try {
    const all = readStore(store)
    all[headerSignature(headers)] = { colMap, savedAt: now, filename }
    const kept = Object.entries(all).sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, MAPPINGS_KEPT)
    store.setItem(MAPPING_STORE_KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch { /* storage unavailable: not fatal */ }
}

/** The saved mappings, last used first: their file names (the chips under the drop zone). */
export function savedMappingNames(store: KeyValueStore | null | undefined): Array<{ key: string; name: string; columns: string }> {
  return Object.entries(readStore(store))
    .sort((a, b) => b[1].savedAt - a[1].savedAt)
    .map(([key, m]) => ({ key, name: m.filename ?? 'A saved mapping', columns: Object.keys(m.colMap ?? {}).join(' · ') }))
}

// ── Resolve ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export const TIER_ORDER: readonly ResolutionTier[] = ['EXACT', 'ALIAS', 'CHANNEL_SKU', 'BARCODE', 'FUZZY_NAME', 'UNRESOLVED']
export const TIER_WORDS: Record<ResolutionTier, string> = {
  EXACT: 'Exact SKU', ALIAS: 'Alias', CHANNEL_SKU: 'Channel SKU', BARCODE: 'Barcode', FUZZY_NAME: 'Fuzzy', UNRESOLVED: 'Unresolved',
}

/** The tier a row counts under now: a hand-picked product counts as an exact match. */
export const tierOf = (r: ResolvedRow): ResolutionTier => (r._override ? 'EXACT' : r.tier)

/** A row a person still has to look at: a fuzzy match or no match, not skipped, not picked by hand. */
export const needsLook = (r: ResolvedRow) => !r._skipped && !r._override && (r.tier === 'UNRESOLVED' || r.tier === 'FUZZY_NAME')

export function tierCounts(rows: readonly ResolvedRow[]): Record<ResolutionTier, number> & { skipped: number } {
  const out = { EXACT: 0, ALIAS: 0, CHANNEL_SKU: 0, BARCODE: 0, FUZZY_NAME: 0, UNRESOLVED: 0, skipped: 0 }
  for (const r of rows) {
    if (r._skipped) out.skipped++
    else out[tierOf(r)]++
  }
  return out
}

/** Unresolved rows the person has neither picked nor skipped. */
export const openUnresolved = (rows: readonly ResolvedRow[]) => rows.filter((r) => !r._skipped && !r._override && r.tier === 'UNRESOLVED').length

/** The rows that go to the preview: skipped ones left out, a hand-picked product put in. */
export function rowsForPreview(rows: readonly ResolvedRow[]): ResolvedRow[] {
  return rows.filter((r) => !r._skipped).map((r) => (r._override
    ? { ...r, productId: r._override.productId, resolvedSku: r._override.sku, productName: r._override.name, tier: 'EXACT' as ResolutionTier }
    : r))
}

/** The aliases to save before the preview: fuzzy and hand-picked rows whose "save as alias" box is ticked. */
export function aliasEntries(rows: readonly ResolvedRow[]): Array<{ productId: string; raw: string; source: 'IMPORT' }> {
  return rows
    .filter((r) => !r._skipped && r._saveAlias !== false && (r._override || r.tier === 'FUZZY_NAME'))
    .map((r) => ({ productId: (r._override?.productId ?? r.productId) as string, raw: r.raw, source: 'IMPORT' as const }))
    .filter((e) => !!e.productId)
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type RowKind = 'change' | 'unchanged' | 'skipped' | 'error'
export const ROW_KINDS: readonly RowKind[] = ['change', 'unchanged', 'skipped', 'error']
export const KIND_WORDS: Record<RowKind, string> = { change: 'Changes', unchanged: 'Unchanged', skipped: 'Skipped', error: 'Errors' }
export const KIND_TONE = { change: 'success', unchanged: 'neutral', skipped: 'warning', error: 'danger' } as const

/** What a preview row does: an error (the server's, or a cleared Qty), skipped (no product), a change, or nothing. */
export function rowKind(r: PreviewRow, target: ImportTarget): RowKind {
  if (rowError(r)) return 'error'
  if (!r.productId) return 'skipped'
  const whChange = target !== 'CHANNEL' && r.wouldBeWarehouseQty != null && r.wouldBeWarehouseQty !== r.currentWarehouseQty
  const chChange = target !== 'WAREHOUSE' && r.channelListings.some((c) => c.wouldBe !== c.current)
  return whChange || chChange ? 'change' : 'unchanged'
}

/** The row's tag: "Change", "Unchanged", "Skipped", "Qty empty", "Error". */
export function rowTag(r: PreviewRow, target: ImportTarget): { words: string; tone: 'success' | 'neutral' | 'warning' | 'danger' } {
  const kind = rowKind(r, target)
  if (kind === 'error') return { words: r._qtyEmpty ? 'Qty empty' : 'Error', tone: 'danger' }
  return { words: kind === 'change' ? 'Change' : kind === 'unchanged' ? 'Unchanged' : 'Skipped', tone: KIND_TONE[kind] }
}

export function kindCounts(rows: readonly PreviewRow[], target: ImportTarget): Record<RowKind, number> {
  const out: Record<RowKind, number> = { change: 0, unchanged: 0, skipped: 0, error: 0 }
  for (const r of rows) out[rowKind(r, target)]++
  return out
}

/** Errors first, then changes, then the rest (the phone's order; the desktop keeps the file's order). */
export function errorsFirst(rows: readonly PreviewRow[], target: ImportTarget): PreviewRow[] {
  const rank: Record<RowKind, number> = { error: 0, change: 1, unchanged: 2, skipped: 3 }
  return [...rows].sort((a, b) => rank[rowKind(a, target)] - rank[rowKind(b, target)] || a._idx - b._idx)
}

/** The value of the Brand filter for a row whose product has none, or that has no product. */
export const NO_BRAND = '(none)'
const brandKey = (r: Pick<PreviewRow, 'brand'>): string => r.brand?.trim() || NO_BRAND
/** The brands of the file, A to Z, each with its rows; "No brand" last. */
export function previewBrands(rows: readonly PreviewRow[]): Array<{ value: string; label: string }> {
  const by = new Map<string, number>()
  for (const r of rows) by.set(brandKey(r), (by.get(brandKey(r)) ?? 0) + 1)
  return [...by].sort(([a], [b]) => Number(a === NO_BRAND) - Number(b === NO_BRAND) || a.localeCompare(b)).map(([value, n]) => ({ value, label: `${value === NO_BRAND ? 'No brand' : value} · ${n}` }))
}

/** Search (file text, SKU, product), the status and the brand filter of the preview sheet. */
export function filterPreview(rows: readonly PreviewRow[], target: ImportTarget, q: string, kind: RowKind | null, brands: readonly string[] = []): PreviewRow[] {
  const needle = q.trim().toLowerCase()
  return rows.filter((r) => (!kind || rowKind(r, target) === kind)
    && (!brands.length || brands.includes(brandKey(r)))
    && (!needle || [r.raw, r.resolvedSku, r.productName].some((v) => v?.toLowerCase().includes(needle))))
}

/** The Qty field's text: a whole number, or empty (the row then waits: "Qty empty"). Anything else: not taken. */
export function qtyFromText(text: string): { qty: number } | { empty: true } | null {
  const t = text.trim()
  if (t === '') return { empty: true }
  if (!/^[+-]?\d{1,7}$/.test(t)) return null
  return { qty: Number(t) }
}

/** The follow cell in words: Follow → "Yes", Pinned → "No · pinned", Paused → "Paused", empty → null, else unread. */
export function followWords(raw: string | undefined): { words: string; known: boolean } | null {
  const v = String(raw ?? '').trim().toLowerCase()
  if (!v) return null
  if (['follow', 'following', 'segui', 'pool'].includes(v)) return { words: 'Yes', known: true }
  if (['pinned', 'pin', 'fixed', 'bloccato', 'fisso'].includes(v)) return { words: 'No · pinned', known: true }
  if (['paused', 'pause', 'pausa', 'stop'].includes(v)) return { words: 'Paused', known: true }
  return { words: raw!.trim(), known: false }
}

const CHANNEL_NAMES: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
/** "Amazon IT", "eBay DE", "Shopify". */
export function listingName(c: Pick<ChannelListingPreview, 'channel' | 'marketplace'>): string {
  const ch = CHANNEL_NAMES[c.channel] ?? c.channel
  return c.marketplace && c.marketplace !== 'DEFAULT' && c.marketplace !== 'GLOBAL' ? `${ch} ${c.marketplace}` : ch
}

/**
 * The rows apply sends. Everything the server needs to do what the preview showed: Follow, Buffer, Unit cost and notes
 * (the old wizard dropped Follow and Buffer, ST-1 §6.3), and `currentWarehouseQty` = the on-hand the preview saw, so a
 * SET row whose product sold since is refused "changed since the preview" (SK-3, G8). A cleared Qty goes as an error
 * (the server skips it) — never as 0. `skipErrors` leaves the error rows out of the job.
 */
export function applyRows(rows: readonly PreviewRow[], skipErrors: boolean): Array<Record<string, unknown>> {
  return rows
    .filter((r) => !(skipErrors && rowError(r)))
    .map((r) => ({
      raw: r.raw,
      quantity: r.quantity,
      productId: r.productId,
      resolvedSku: r.resolvedSku,
      error: r._qtyEmpty ? 'Qty empty: no number was given, so nothing was written' : rowError(r),
      currentWarehouseQty: r.currentWarehouseQty,
      ...(r.channel ? { channel: r.channel } : {}),
      ...(r.marketplace ? { marketplace: r.marketplace } : {}),
      ...(r.notes ? { notes: r.notes } : {}),
      ...(r.follow ? { follow: r.follow } : {}),
      ...(r.buffer !== undefined ? { buffer: r.buffer } : {}),
      ...(r.unitCost !== undefined && !costUnread(r) ? { unitCost: r.unitCost } : {}),
    }))
}

/** The rows a re-preview sends (the resolved rows with the edited quantities; a cleared Qty keeps its last number). */
export function previewPayload(rows: readonly PreviewRow[]): ResolvedRow[] {
  return rows.map(({ raw, quantity, notes, channel, marketplace, follow, buffer, unitCost, productId, productName, resolvedSku, tier, candidates }) => ({
    raw, quantity, notes, channel, marketplace, follow, buffer, unitCost, productId, productName, resolvedSku, tier, candidates,
  }))
}

export function previewCsv(rows: readonly PreviewRow[], target: ImportTarget): string {
  return csvLines([
    ['input', 'matched_sku', 'product', 'brand', 'quantity', 'current_wh', 'new_wh', 'channel_changes', 'follow', 'buffer', 'unit_cost', 'status', 'messages'],
    ...rows.map((r) => [
      r.raw, r.resolvedSku ?? '', r.productName ?? '', r.brand ?? '', r._qtyEmpty ? '' : r.quantity, r.currentWarehouseQty ?? '', r.wouldBeWarehouseQty ?? '',
      r.channelListings.map((c) => `${listingName(c)} ${c.current}→${c.wouldBe}${c.clamped ? ' (clamped)' : ''}`).join(' | '),
      r.follow ?? '', r.buffer ?? '', r.unitCost ?? '', rowTag(r, target).words,
      [rowError(r), ...r.warnings].filter(Boolean).join(' | '),
    ]),
  ])
}

export function errorsCsv(rows: readonly PreviewRow[]): string {
  return csvLines([['input', 'error'], ...rows.filter((r) => rowError(r)).map((r) => [r.raw, rowError(r)])])
}

// ── Apply and done ───────────────────────────────────────────────────────────────────────────────────────────────────

export const CHANGED_SINCE_PREVIEW = 'CHANGED_SINCE_PREVIEW'

/**
 * A failed row's reason in words. The server's "changed since the preview" refusal (SK-3, G8) reads:
 *   "Changed since the preview: on hand is 5 now, the preview saw 6 (a sale or a receipt since). Nothing was written."
 */
export function failureWords(error: string | null | undefined): string {
  const e = (error ?? '').trim()
  if (!e) return 'Not applied'
  if (e.startsWith(CHANGED_SINCE_PREVIEW)) {
    const m = /on hand is (-?\d+) now, the preview saw (-?\d+)/.exec(e)
    return m
      ? `Changed since the preview: on hand is ${m[1]} now, the preview saw ${m[2]} (a sale or a receipt since). Nothing was written: preview again.`
      : 'Changed since the preview (a sale or a receipt since). Nothing was written: preview again.'
  }
  if (/STALE_ON_HAND/.test(e)) return `${e} (a sale or a receipt since)`
  return e
}

export const changedSincePreview = (results: readonly JobResult[]) => results.filter((r) => !r.applied && (r.error ?? '').startsWith(CHANGED_SINCE_PREVIEW)).length

const MODE_WORDS: Record<string, string> = { SET: 'SET', ADJUST: 'ADJUST' }
const TARGET_WORDS: Record<string, string> = { WAREHOUSE: 'Warehouse', CHANNEL: 'Channel', BOTH: 'Both' }
/** "SET · Both", "ADJUST · Warehouse". */
export const jobModeWords = (j: Pick<ImportJob, 'mode' | 'target'>) => `${MODE_WORDS[j.mode] ?? j.mode} · ${TARGET_WORDS[j.target] ?? j.target}`
/** "Warehouse + channel" (the preview's scope line). */
export const targetWords = (t: ImportTarget) => (t === 'WAREHOUSE' ? 'Warehouse' : t === 'CHANNEL' ? 'Channel' : 'Warehouse + channel')
export const modeWords = (m: ImportMode) => (m === 'SET' ? 'SET (set the count)' : 'ADJUST (add or remove)')
/** The job's short name: "#a1b2c3" (jobs have no running number). */
export const jobRef = (id: string) => `#${id.slice(-6)}`

export type JobState = { words: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info' }
export function jobState(j: Pick<ImportJob, 'status' | 'revertedByJobId'>, revertedAt?: string | null, dayOf?: (at: string) => string): JobState {
  if (j.revertedByJobId && j.revertedByJobId !== 'PENDING') return { words: revertedAt && dayOf ? `Reverted ${dayOf(revertedAt)}` : 'Reverted', tone: 'neutral' }
  switch (j.status) {
    case 'APPLIED': return { words: 'Applied', tone: 'info' }
    case 'PARTIAL': return { words: 'Partial', tone: 'warning' }
    case 'FAILED': return { words: 'Failed', tone: 'danger' }
    case 'CANCELLED': return { words: 'Cancelled', tone: 'neutral' }
    case 'APPLYING': return { words: 'Applying', tone: 'info' }
    default: return { words: j.status.charAt(0) + j.status.slice(1).toLowerCase(), tone: 'neutral' }
  }
}

/** Revert is offered once, on a finished job that wrote something and was not reverted. */
export const canRevert = (j: Pick<ImportJob, 'status' | 'revertedByJobId' | 'succeeded'>) =>
  ['APPLIED', 'PARTIAL', 'CANCELLED'].includes(j.status) && !j.revertedByJobId && j.succeeded > 0

/** "130 applied · 2 failed · 44 to go". */
export function progressWords(p: Pick<ApplyProgress, 'processed' | 'total' | 'succeeded' | 'failed'>): string {
  const left = Math.max(0, p.total - p.processed)
  return `${p.succeeded} applied · ${p.failed} failed · ${left} to go`
}

/** "38 rows/s · about 1 s left". */
export function speedWords(p: Pick<ApplyProgress, 'rowsPerSec' | 'etaSeconds'>): string {
  const parts: string[] = []
  if (p.rowsPerSec != null) parts.push(`${Math.round(p.rowsPerSec)} rows/s`)
  if (p.etaSeconds != null) parts.push(p.etaSeconds >= 90 ? `about ${Math.round(p.etaSeconds / 60)} min left` : `about ${p.etaSeconds} s left`)
  return parts.join(' · ')
}

/**
 * Retry the failed rows with the JOB's own settings (mode, target, location — ST-1 §6.3: the old done screen used the
 * wizard's). The rows keep what the preview carried (Follow, Buffer, Unit cost, notes) when they are still on screen.
 */
export function retryRows(results: readonly JobResult[], shown: readonly FileRow[] = []): FileRow[] {
  const byRaw = new Map(shown.map((r) => [r.raw, r] as const))
  return results
    .filter((r) => !r.applied && typeof r.quantity === 'number')
    .map((r) => {
      const was = byRaw.get(r.raw)
      return {
        ...(was ?? {}),
        raw: r.raw,
        quantity: r.quantity as number,
        ...(r.channel ? { channel: r.channel } : {}),
        ...(r.marketplace ? { marketplace: r.marketplace } : {}),
      }
    })
}

export function jobSettings(j: Pick<ImportJob, 'mode' | 'target' | 'locationCode'>): { mode: ImportMode; target: ImportTarget; locationCode: string } | null {
  if ((j.mode !== 'SET' && j.mode !== 'ADJUST') || !['WAREHOUSE', 'CHANNEL', 'BOTH'].includes(j.target)) return null
  return { mode: j.mode, target: j.target as ImportTarget, locationCode: j.locationCode }
}

// ── Aliases ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "import #a1b2c3" (an alias saved from an import), "by hand", or the source as written. */
export function aliasSource(source: string): string {
  if (source === 'MANUAL') return 'by hand'
  if (source === 'IMPORT') return 'import'
  return source.charAt(0) + source.slice(1).toLowerCase()
}

export function filterAliases(rows: readonly AliasRow[], q: string): AliasRow[] {
  const needle = q.trim().toLowerCase()
  if (!needle) return [...rows]
  return rows.filter((a) => [a.raw, a.product.sku, a.product.name].some((v) => v.toLowerCase().includes(needle)))
}

/** Own locations an import may write: active, never Amazon FBA. */
/** Own locations an import may write: never Amazon FBA; own warehouses first (the default), channel mirrors after. */
export const importLocations = (all: readonly StockLocation[]) => all
  .filter((l) => l.type !== 'AMAZON_FBA' && l.isActive !== false)
  .map((l, i) => ({ l, i }))
  .sort((a, b) => Number(b.l.type === 'WAREHOUSE') - Number(a.l.type === 'WAREHOUSE') || a.i - b.i)
  .map(({ l }) => l)

/** A page of a list. */
export const pageOf = <T>(rows: readonly T[], page: number, size: number): T[] => rows.slice((page - 1) * size, page * size)
