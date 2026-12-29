/**
 * FFP.1 — eBay flat-file unsaved-edit draft layer (Amazon parity).
 *
 * Dirty/new rows autosave in this browser per (business, marketplace, familyId) so a
 * reload / tab close / market switch never loses an unsaved edit. The business and the person stand in the name
 * (lib/workspaces/kept.ts): until 25 December 2026 a draft of one business stood over the rows of the next one. On load the
 * draft is merged OVER the server rows: the draft wins for everything the
 * operator can type, while system fields (item ids, listing status, sync
 * state, grouping) always come from the server row.
 */

import type { BaseRow } from '@/components/flat-file/FlatFileGrid.types'
import { keptLong, UNSAVED } from '@/lib/workspaces/kept'

const DRAFT_VERSION = 1
const MAX_DRAFT_ROWS = 500 // safety valve — a draft this large means something is wrong

export interface DraftEntry {
  v: number
  savedAt: number
  rows: BaseRow[]
}

/** The name within the business; `keptLong` puts the business in front. */
export function draftKey(marketplace: string, familyId?: string | null): string {
  return `${UNSAVED}ebay-file:${marketplace}${familyId ? `-family-${familyId}` : ''}`
}

/** Keys that must always come from the SERVER row when merging a draft over it. */
export const SYSTEM_KEYS = [
  'ebay_item_id', 'listing_status', 'sync_status', 'last_pushed_at',
  'platformProductId', '_productId', '_isParent', '_shared', '_readonly',
  ...['it', 'de', 'fr', 'es', 'uk'].flatMap((p) => [
    `${p}_item_id`, `${p}_status`, `${p}_listing_id`,
  ]),
]

export function readDraft(key: string): DraftEntry | null {
  try {
    const raw = keptLong.get(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as DraftEntry
    if (parsed?.v !== DRAFT_VERSION || !Array.isArray(parsed.rows)) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * A row carries user content when any non-internal field is non-empty.
 * Blank grid padding rows are born `_isNew + _dirty` (makeBlankRow) — without
 * this check every empty pad row would be persisted and re-appended on each
 * restore.
 */
export function hasUserContent(row: BaseRow): boolean {
  for (const [k, v] of Object.entries(row)) {
    if (k.startsWith('_')) continue
    if (v == null || v === false) continue
    if (typeof v === 'string') { if (v.trim() !== '') return true; continue }
    return true
  }
  return false
}

/** Persist the dirty/new subset; an empty subset clears the draft. */
export function writeDraft(key: string, allRows: BaseRow[]): void {
  try {
    // Shared membership rows carry _readonly (system flag) but ARE legitimately
    // edited via import (Lane-B fields persist to their membership). Excluding
    // them here silently vaporized those edits on any reload before a save —
    // part of the "reverts to the previous version" incident (2026-07-17).
    const dirty = allRows.filter((r) =>
      (r._dirty || r._isNew) &&
      !((r as { _readonly?: boolean; _shared?: boolean })._readonly && !(r as { _shared?: boolean })._shared) &&
      hasUserContent(r))
    if (dirty.length === 0) {
      keptLong.drop(key)
      return
    }
    const entry: DraftEntry = {
      v: DRAFT_VERSION,
      savedAt: Date.now(),
      rows: dirty.slice(0, MAX_DRAFT_ROWS),
    }
    keptLong.set(key, JSON.stringify(entry))
  } catch {
    // localStorage full/blocked — drafts are best-effort, never break editing
  }
}

export function clearDraft(key: string): void {
  keptLong.drop(key)
}

/**
 * Purge specific rows from the draft (by SKU or _rowId). Deleting a row MUST
 * also delete its draft twin — otherwise the draft re-appends it on every
 * reload and the row "comes back again and again" (GALE delete incident,
 * 2026-07-17). An emptied draft is removed entirely.
 */
export function removeRowsFromDraft(
  key: string,
  match: { skus?: Iterable<string>; rowIds?: Iterable<string> },
): number {
  try {
    const draft = readDraft(key)
    if (!draft) return 0
    const skus = new Set([...(match.skus ?? [])].map((s) => s.trim()).filter(Boolean))
    const rowIds = new Set(match.rowIds ?? [])
    const kept = draft.rows.filter((r) => {
      const sku = String(r.sku ?? '').trim()
      if (sku && skus.has(sku)) return false
      if (rowIds.has(r._rowId)) return false
      return true
    })
    const removed = draft.rows.length - kept.length
    if (removed === 0) return 0
    if (kept.length === 0) keptLong.drop(key)
    else keptLong.set(key, JSON.stringify({ ...draft, rows: kept }))
    return removed
  } catch {
    return 0
  }
}

/**
 * Merge draft rows over server rows.
 * - Match by SKU (trimmed, non-empty) first, then by _rowId (blank new rows).
 * - Matched: draft values win, EXCEPT SYSTEM_KEYS which are copied from the
 *   server row; identity (_rowId) stays the server row's so grid prefs
 *   (order, selection) keep working. Row is re-marked _dirty.
 * - Unmatched draft rows (new, never persisted) are appended as-is.
 */
export function mergeDraftRows(
  serverRows: BaseRow[],
  draftRows: BaseRow[],
): { rows: BaseRow[]; restored: number; dropped: number } {
  if (!draftRows.length) return { rows: serverRows, restored: 0, dropped: 0 }

  const bySku = new Map<string, number>()
  const byRowId = new Map<string, number>()
  const byFamSku = new Map<string, number>()
  serverRows.forEach((r, i) => {
    const sku = String(r.sku ?? '').trim()
    if (sku && !bySku.has(sku)) bySku.set(sku, i)
    byRowId.set(r._rowId, i)
    const fam = `${String((r as Record<string, unknown>).parent_sku ?? '').trim()}|${sku}`
    if (sku && !byFamSku.has(fam)) byFamSku.set(fam, i)
  })

  const out = [...serverRows]
  const appended: BaseRow[] = []
  let restored = 0
  let dropped = 0

  for (const draft of draftRows) {
    const sku = String(draft.sku ?? '').trim()
    // Audit C1 (2026-07-18) — ROW IDENTITY FIRST. SKU-first matching re-applied
    // a draft edit to the first row sharing the SKU (with shared SKUs that is
    // routinely the WRONG row — the real cause of "reverts to the previous
    // version" recurring). SKU is only a fallback for rows whose _rowId
    // changed across save (temp ids on newly created rows).
    let idx = byRowId.get(draft._rowId)
    // Incident #27 — GENERATION FENCE. Synthesized identities (planned::…,
    // shared::…) are REGENERATED by the server from durable truth; when such a
    // draft's exact rowId no longer exists (the listing published — planned::
    // became shared::, or an ItemID changed), the draft is a STALE GENERATION.
    // A SKU-fallback overlay here spread whole stale rows (including their
    // empty cells) over fresh server rows — "all my fields went empty after a
    // hard refresh". Server truth wins; the stale draft row is dropped.
    const generated = /^(planned|shared)::/.test(String(draft._rowId ?? ''))
    if (idx == null && generated) {
      // Audit C6/C9 (2026-07-19): before dropping a stale-generation draft,
      // resolve its CURRENT twin by family+sku (publish flips planned:: →
      // shared:: — the edit belongs on the new identity, field-merged).
      const fam = `${String((draft as Record<string, unknown>).parent_sku ?? '').trim()}|${sku}`
      const famIdx = sku ? byFamSku.get(fam) : undefined
      if (famIdx == null) {
        dropped++
        continue
      }
      idx = famIdx
    }
    if (idx == null) idx = sku ? bySku.get(sku) : undefined
    if (idx == null) {
      appended.push({ ...draft, _dirty: true })
      restored++
      continue
    }
    const server = out[idx]
    // Audit C1 (2026-07-19) — FIELD-LEVEL merge: an EMPTY draft cell never
    // blanks a filled server cell (the whole-row spread blanked server-filled
    // fields from stale drafts, then the re-stamped _dirty made the blank
    // permanent on the next save). Deliberate clears persist by SAVING them.
    const merged: BaseRow = { ...server }
    for (const [k, v] of Object.entries(draft)) {
      if (k.startsWith('_')) continue
      if (v == null || v === '') continue
      ;(merged as Record<string, unknown>)[k] = v
    }
    for (const k of SYSTEM_KEYS) {
      if (k in server) merged[k] = server[k]
      else delete merged[k]
    }
    merged._rowId = server._rowId
    merged._dirty = true
    out[idx] = merged
    restored++
  }

  return { rows: [...out, ...appended], restored, dropped }
}
