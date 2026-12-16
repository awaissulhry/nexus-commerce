/**
 * ISR v2 ST-14 — the Excel round trip (`?excel=1`, board S18b), as pure functions. No React: the tests import it.
 *
 * SK-3: the preview answers its id and time (`previewId`, `madeAt`, valid 15 minutes); Apply sends that preview, never
 * the file, and the server writes exactly those rows, each re-read at write time — a row someone changed since comes back
 * in `changedSincePreview`, a refused one in `skipped` (FBA, Inactive, Amazon EU split, eBay Pin 0), a failed one in
 * `failed`.
 */
import { channelWord, marketCode } from './syncModel'
import { serverFilterQuery, type SyncParams } from './syncParams'

export interface SheetChange { lane: string; key: string; field: string; from: string; to: string; [k: string]: unknown }
export interface SheetSkip { key: string; reason: string }

export interface ExcelPreview {
  changes: SheetChange[]
  skipped: SheetSkip[]
  previewId: string
  madeAt: string
  validUntil: string | null
}

export interface ExcelApplied {
  applied: number
  recascadeQueued: number
  failed: Array<{ key: string; error: string }>
  skipped: SheetSkip[]
  changedSincePreview: Array<{ key: string; field: string; from: string; now: string | null }>
  /** Rows no warehouse feeds: written, their number kept, nothing sent. Only present when there are any. */
  notCounted?: string[]
}

const arr = <T>(v: unknown, ok: (x: unknown) => boolean): T[] => (Array.isArray(v) ? (v.filter(ok) as T[]) : [])
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object'
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** POST /import/preview's answer, or the reason it is not one. */
export function readPreview(status: number, body: unknown): { preview: ExcelPreview } | { error: string } {
  const b = isObj(body) ? body : {}
  if (status < 200 || status >= 300) return { error: str(b.error) || `The preview did not come (HTTP ${status}).` }
  if (typeof b.previewId !== 'string' || typeof b.madeAt !== 'string') return { error: 'The preview came without its id: preview the file again.' }
  return {
    preview: {
      changes: arr<SheetChange>(b.changes, (c) => isObj(c) && typeof c.key === 'string' && typeof c.field === 'string'),
      skipped: arr<SheetSkip>(b.skipped, (c) => isObj(c) && typeof c.key === 'string'),
      previewId: b.previewId,
      madeAt: b.madeAt,
      validUntil: typeof b.validUntil === 'string' ? b.validUntil : null,
    },
  }
}

export type ApplyAnswer =
  | { kind: 'done'; result: ExcelApplied }
  /** PREVIEW_EXPIRED (410), PREVIEW_MISMATCH (409), PREVIEW_MISSING (400): nothing was written; preview again. */
  | { kind: 'previewAgain'; code: string; sentence: string }
  | { kind: 'failed'; sentence: string }

export function readApply(status: number, body: unknown): ApplyAnswer {
  const b = isObj(body) ? body : {}
  const words = str(b.error) || `HTTP ${status}`
  if (status >= 200 && status < 300) {
    return {
      kind: 'done',
      result: {
        applied: typeof b.applied === 'number' ? b.applied : 0,
        recascadeQueued: typeof b.recascadeQueued === 'number' ? b.recascadeQueued : 0,
        failed: arr(b.failed, (f) => isObj(f) && typeof f.key === 'string'),
        skipped: arr(b.skipped, (f) => isObj(f) && typeof f.key === 'string'),
        changedSincePreview: arr(b.changedSincePreview, (f) => isObj(f) && typeof f.key === 'string'),
        ...(Array.isArray(b.notCounted) && b.notCounted.length ? { notCounted: arr<string>(b.notCounted, (k) => typeof k === 'string') } : {}),
      },
    }
  }
  const code = str(b.code)
  if (code.startsWith('PREVIEW_')) return { kind: 'previewAgain', code, sentence: words }
  return { kind: 'failed', sentence: `Import failed: ${words}` }
}

const FIELD_WORDS: Record<string, string> = { mode: 'Mode', pinnedQty: 'Pin qty', buffer: 'Buffer', routes: 'Routes', until: 'Until' }
export const fieldWords = (field: string): string => FIELD_WORDS[field] ?? field

/** "P-3F9A2C" — a short name for the preview's id. */
export const previewName = (id: string): string => `P-${id.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase()}`

/** Whole minutes the preview stays valid (0 = expired). */
export function minutesLeft(p: Pick<ExcelPreview, 'madeAt' | 'validUntil'>, now: number): number {
  const until = p.validUntil ? Date.parse(p.validUntil) : Date.parse(p.madeAt) + 15 * 60_000
  return Number.isFinite(until) ? Math.max(0, Math.ceil((until - now) / 60_000)) : 0
}

/** "Preview: 7 changes, 4 rows skipped". */
export function previewTitle(p: Pick<ExcelPreview, 'changes' | 'skipped'>): string {
  const c = p.changes.length
  const k = p.skipped.length
  return `Preview: ${c} ${c === 1 ? 'change' : 'changes'}, ${k} ${k === 1 ? 'row' : 'rows'} skipped`
}

/** "5 applied · 1 failed · 1 waits for a new preview · 4 skipped". */
export function resultWords(r: ExcelApplied): string {
  return [
    `${r.applied} applied`,
    r.failed.length ? `${r.failed.length} failed` : '',
    r.changedSincePreview.length ? `${r.changedSincePreview.length} ${r.changedSincePreview.length === 1 ? 'waits' : 'wait'} for a new preview` : '',
    r.skipped.length ? `${r.skipped.length} skipped` : '',
    r.notCounted?.length ? `${r.notCounted.length} with no warehouse that feeds them (number kept, nothing sent)` : '',
  ].filter(Boolean).join(' · ')
}

/** The result's bar: applied · failed · waiting · skipped, as parts of the whole. */
export function resultParts(r: ExcelApplied): Array<{ key: 'applied' | 'failed' | 'waiting' | 'skipped'; value: number }> {
  return ([
    { key: 'applied', value: r.applied },
    { key: 'failed', value: r.failed.length },
    { key: 'waiting', value: r.changedSincePreview.length },
    { key: 'skipped', value: r.skipped.length },
  ] as const).filter((p) => p.value > 0).map((p) => ({ ...p }))
}

/** The 5 steps' current index: 2 upload, 3 apply (a preview is open), 4 result. */
export function excelStep(hasPreview: boolean, hasResult: boolean): number {
  return hasResult ? 4 : hasPreview ? 3 : 2
}

/** The export's query: the page's server filters + Lane, or one product (`masterId`). */
export function excelExportQuery(s: Pick<SyncParams, 'channels' | 'markets' | 'modes' | 'q' | 'drift' | 'lanes' | 'master'>): string {
  const p = serverFilterQuery(s)
  if (s.lanes.length) p.set('lane', s.lanes.join(','))
  if (s.master) p.set('masterId', s.master)
  return p.toString()
}

/** "Market: IT, DE · search “GALE”" — the filters an export is scoped to, or null (none: every row). */
export function excelScopeWords(s: Pick<SyncParams, 'channels' | 'markets' | 'modes' | 'q' | 'drift' | 'lanes' | 'master'>, productName?: string | null): string | null {
  if (s.master) return productName ? `${productName} only` : 'this product only'
  const bits = [
    s.channels.length ? `Channel: ${s.channels.map(channelWord).join(', ')}` : '',
    s.markets.length ? `Market: ${s.markets.map(marketCode).join(', ')}` : '',
    s.modes.length ? `Mode: ${s.modes.join(', ')}` : '',
    s.lanes.length ? `Lane: ${s.lanes.join(', ')}` : '',
    s.drift ? 'drift only' : '',
    s.q ? `search “${s.q}”` : '',
  ].filter(Boolean)
  return bits.length ? bits.join(' · ') : null
}

/** The preview as CSV rows (Download the preview). */
export function previewCsvRows(p: Pick<ExcelPreview, 'changes' | 'skipped'>): Array<{ kind: string; target: string; field: string; from: string; to: string }> {
  return [
    ...p.changes.map((c) => ({ kind: 'change', target: c.key, field: fieldWords(c.field), from: c.from, to: c.to })),
    ...p.skipped.map((k) => ({ kind: 'skipped', target: k.key, field: '', from: '', to: k.reason })),
  ]
}

/** A workbook's file name: sync-control-15-dec.xlsx. */
export function workbookName(now: Date): string {
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  return `sync-control-${now.getDate()}-${months[now.getMonth()]}.xlsx`
}
