/**
 * Unsaved rows of the two file pages from the time before 25 December 2026: the business did not stand in their name, so nobody
 * knows whose they are. They are never put over rows by themselves. The page offers them with words (OldDrafts.tsx): look at them,
 * old → new, put some into the sheet as unsaved edits, or throw them away. Pure.
 */
import { longStore, namesIn } from '@/lib/workspaces/kept'
import type { BaseRow } from './FlatFileGrid.types'

export interface OldDraft { /** Where the rows are kept. */ names: string[]; /** Null: the page did not write the day. */ savedAt: number | null; rows: BaseRow[] }
/** One cell: `now` stands in the sheet, `then` in the old draft. */
export interface OldCell { id: string; now: string; then: string }
export interface OldRow { key: string; sku: string; /** The row of this SKU in the sheet; null: this business has none here. */ here: BaseRow | null; cells: OldCell[]; row: BaseRow }

const text = (value: unknown): string => (value === null || value === undefined || value === false ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value).trim())
const typedIn = (row: BaseRow): boolean => !row._ghost && (!!row._dirty || !!row._isNew) && Object.entries(row).some(([id, value]) => !id.startsWith('_') && text(value) !== '')
const read = (store: Storage | null, name: string): unknown => { try { return JSON.parse(store?.getItem(name) ?? 'null') } catch { return null } }
const drop = (store: Storage | null, name: string): void => { try { store?.removeItem(name) } catch { /* closed */ } }
const rowsOf = (value: unknown): BaseRow[] => (Array.isArray(value) ? value.filter((row): row is BaseRow => !!row && typeof row === 'object' && typeof (row as BaseRow)._rowId === 'string') : [])

export function oldEbayDraft(market: string, familyId?: string | null, store = longStore()): OldDraft | null {
  const name = `ff-ebay-draft-${market}${familyId ? `-family-${familyId}` : ''}`
  const kept = read(store, name) as { savedAt?: unknown; rows?: unknown } | null
  const rows = rowsOf(kept?.rows).filter(typedIn)
  return rows.length ? { names: [name], savedAt: typeof kept?.savedAt === 'number' ? kept.savedAt : null, rows } : null
}

/** The Amazon page kept its whole sheet: `ff-rows-<market>-<type or A+B>[-family-<id>]`. A sheet nobody typed in is a copy of the server's rows: it goes. */
export function oldAmazonDraft(market: string, productType: string, familyId?: string | null, store = longStore()): OldDraft | null {
  const start = `ff-rows-${market.toUpperCase()}-`
  const found: OldDraft = { names: [], savedAt: null, rows: [] }
  for (const name of namesIn(store, start)) {
    const [types, family] = name.slice(start.length).split('-family-')
    if ((family ?? null) !== (familyId ?? null) || !types.split('+').includes(productType.toUpperCase())) continue
    const rows = rowsOf(read(store, name)).filter(typedIn)
    if (!rows.length) { drop(store, name); drop(store, `ff-opmigr1-${name}`); continue }
    // "full_update" stood on every pulled row by itself then; today it replaces the whole listing. Nobody chose it here.
    found.rows.push(...rows.map((row) => (row.record_action === 'full_update' && !row._isNew ? { ...row, record_action: 'partial_update' } : row)))
    found.names.push(name)
  }
  return found.rows.length ? found : null
}

/** What each old row says against the sheet of today. `skip`: ids and states, they are always the server's. */
export function compareOld(draft: readonly BaseRow[], sheet: readonly BaseRow[], skuId: 'sku' | 'item_sku', skip: ReadonlySet<string> = new Set()): OldRow[] {
  const bySku = new Map(sheet.flatMap((row) => { const sku = text(row[skuId]); return sku && !row._ghost ? [[sku, row] as const] : [] }))
  return draft.map((row, i) => {
    const sku = text(row[skuId]), here = bySku.get(sku) ?? null
    const cells = Object.keys(row).filter((id) => !id.startsWith('_') && id !== skuId && !skip.has(id)).map((id) => ({ id, now: text(here?.[id]), then: text(row[id]) })).filter((cell) => cell.then !== '' && cell.then !== cell.now)
    return { key: `${row._rowId}#${i}`, sku, here, cells, row }
  }).filter((row) => !row.here || row.cells.length > 0)
}

/** The sheet with the chosen rows in it, as edits that are not saved yet. An empty old cell never empties one of today. */
export function putIn(sheet: readonly BaseRow[], chosen: readonly OldRow[], skip: ReadonlySet<string> = new Set()): BaseRow[] {
  const cells = (one: OldRow) => Object.fromEntries(one.cells.map((cell) => [cell.id, one.row[cell.id]]))
  const bySheetRow = new Map(chosen.flatMap((one) => (one.here ? [[one.here._rowId, one] as const] : [])))
  const added = chosen.filter((one) => !one.here).map((one, i): BaseRow => ({
    ...Object.fromEntries(Object.entries(one.row).filter(([id]) => !id.startsWith('_') && !skip.has(id))), _rowId: `old-${Date.now()}-${i}`, _isNew: true, _dirty: true,
  }) as BaseRow)
  return [...sheet.map((row) => { const one = bySheetRow.get(row._rowId); return one ? { ...row, ...cells(one), _dirty: true } : row }), ...added]
}

/** Takes rows out of the old store; the others may belong to another business and are offered there. `null`: all of them. */
export function forgetOld(draft: OldDraft, gone: readonly OldRow[] | null, store = longStore()): void {
  const ids = gone && new Set(gone.map((one) => one.row._rowId))
  for (const name of draft.names) {
    const kept = read(store, name)
    const list = rowsOf(Array.isArray(kept) ? kept : (kept as { rows?: unknown } | null)?.rows)
    const left = ids ? list.filter((row) => typedIn(row) && !ids.has(row._rowId)) : []
    if (!left.length) { drop(store, name); drop(store, `ff-opmigr1-${name}`); continue }
    try { store?.setItem(name, JSON.stringify(Array.isArray(kept) ? left : { ...(kept as object), rows: left })) } catch { /* full: they are offered again */ }
  }
}
