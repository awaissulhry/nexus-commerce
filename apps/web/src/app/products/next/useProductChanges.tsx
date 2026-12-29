'use client'

/**
 * Every change a person makes from the products grid, in one place: the actions of the selection bar and the quick changes in
 * a cell. Each one shows at once where it can, reports the SERVER's count (never the selection's), says what a partial
 * failure left undone, tells the other pages, and has Undo wherever the server can put exactly that back
 * (`quickChangeModel.ts`). Nothing here reaches a channel by itself: a status is Nexus only, a count goes to the channels as
 * from the stock window.
 */
import { useCallback, useMemo, useRef, useState, type MutableRefObject } from 'react'

import type { ProductRow, Tag } from '../_types'
import { undoKeyName, undoPayload } from '@/app/fulfillment/stock/_overview/countModel'
import { sendCount } from '@/app/fulfillment/stock/_overview/overviewApi'
import { useToast } from '@/design-system/components'
import type { GridApi } from '@/design-system/grid'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, type InvalidationType } from '@/lib/sync/invalidation-channel'

import { UNDO_MS, copiedWords, inParts, selectionWords, serverWords, statusSentence, statusUndo, tagUndo, tagsSentence, type CatalogStatus, type StatusChange, type TagChange, type TagsSaved } from './quickChangeModel'
import type { ProductsDatasource } from './productsDatasource'
import { UndoMessage } from './UndoMessage'

/** What the bulk endpoints report back. Every one answers HTTP 200 for a PARTIAL failure: the body is where the truth is. */
interface BulkResult {
  updated?: number; created?: number; withoutFamily?: number; changed?: number; skipped?: number; touched?: number
  changes?: unknown
  products?: Array<{ id: string; sku: string }>
  restored?: string[]
  refused?: Array<{ id: string; sku: string; reason: string }>
  errors?: Array<{ id: string; error: string }>
  error?: string
}

/** One write. Its answer, or the sentence of what went wrong. */
export async function sendBulk(path: string, body: Record<string, unknown>): Promise<BulkResult> {
  const res = await fetch(`${getBackendUrl()}/api/products/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
  if (!res) throw new Error(serverWords(null, undefined))
  const answer = (await res.json().catch(() => ({}))) as BulkResult
  if (!res.ok) throw new Error(serverWords(res.status, answer.error))
  return answer
}
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const isParent = (row: ProductRow) => row.parentId === null && (row.childCount ?? 0) > 0

export interface UseProductChangesOptions {
  gridApi: MutableRefObject<GridApi<ProductRow> | null>
  source: Pick<ProductsDatasource<ProductRow>, 'patch'>
  /** After an action that used the selection up. */
  onConsumed: () => void
  /** The number of deleted products may have changed. */
  onDeleted: () => void
}

export function useProductChanges({ gridApi, source, onConsumed, onDeleted }: UseProductChangesOptions) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  /** Tells this page and every other open one. */
  const tell = useCallback((productIds: readonly string[], from: string, type: InvalidationType = 'product.updated') => {
    emitInvalidation({ type, meta: { productIds: [...productIds], source: from } })
  }, [])
  const undoable = useCallback((words: string, undo: () => Promise<void>, tone: 'success' | 'warning' = 'success', done?: string) => {
    toast(<UndoMessage words={words} done={done} onUndo={async () => { try { await undo(); return null } catch (error) { return messageOf(error) } }} />, tone, { duration: UNDO_MS })
  }, [toast])
  /** Shows `values` on a row now, and keeps them over late answers until `settle`. */
  const show = useCallback((id: string, values: Partial<ProductRow>) => {
    const settle = source.patch(id, values)
    const api = gridApi.current
    if (api && !api.isDestroyed()) api.forEachNode((node) => { if (node.data?.id === id) node.setData({ ...node.data, ...values }) })
    return settle
  }, [gridApi, source])

  /** One bulk action at a time, with the bar held meanwhile. */
  const runBulk = useCallback(async (rows: readonly ProductRow[], work: () => Promise<void>) => {
    if (rows.length === 0 || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try { await work() } catch (error) { toast(messageOf(error), 'danger', { duration: UNDO_MS }) } finally { busyRef.current = false; setBusy(false) }
  }, [toast])
  const failures = (answer: BulkResult) => (answer.errors?.length ? ` ${answer.errors.length} failed: ${answer.errors[0].error}` : '')

  const undoStatus = useCallback(async (changes: readonly StatusChange[]) => {
    for (const request of statusUndo(changes)) await sendBulk('bulk-status', request)
    tell(changes.map((c) => c.id), 'undo-status')
  }, [tell])

  const setStatusBulk = useCallback((rows: readonly ProductRow[], status: CatalogStatus, includeChildren: boolean) => runBulk(rows, async () => {
    const answer = await inParts(rows.map((r) => r.id), (productIds) => sendBulk('bulk-status', { productIds, status, includeChildren }))
    const updated = answer.updated ?? 0
    const changes = (answer.changes ?? []) as StatusChange[]
    const words = `${statusSentence(selectionWords(rows), rows.length > 1, status, updated)}.${failures(answer)}`
    tell(rows.map((r) => r.id), 'bulk-status')
    if (updated > 0 && changes.length) undoable(words, () => undoStatus(changes), answer.errors?.length ? 'warning' : 'success')
    else toast(words, answer.errors?.length ? 'danger' : 'neutral')
    onConsumed()
  }), [runBulk, tell, undoable, undoStatus, toast, onConsumed])

  const duplicateBulk = useCallback((rows: readonly ProductRow[]) => runBulk(rows, async () => {
    const answer = await sendBulk('bulk-duplicate', { productIds: rows.map((r) => r.id), includeChildren: true })
    const copies = answer.products ?? []
    tell(copies.map((c) => c.id), 'bulk-duplicate', 'product.created')
    undoable(copiedWords(selectionWords(rows), copies, answer.withoutFamily ?? 0), async () => {
      await sendBulk('bulk-soft-delete', { productIds: copies.map((c) => c.id), includeChildren: false })
      tell(copies.map((c) => c.id), 'undo-duplicate', 'product.deleted')
      onDeleted()
    }, 'success', copies.length === 1 ? 'Undone. The copy is under Deleted.' : 'Undone. The copies are under Deleted.')
    onConsumed()
  }), [runBulk, tell, undoable, onConsumed, onDeleted])

  const deleteBulk = useCallback((rows: readonly ProductRow[]) => runBulk(rows, async () => {
    // Main products first: a family and its sizes go in ONE request, with one time, so that they also come back together.
    const ids = [...rows.filter((r) => r.parentId === null), ...rows.filter((r) => r.parentId !== null)].map((r) => r.id)
    const sizesOf = new Map(rows.map((r) => [r.id, 1 + (r.childCount ?? 0)]))
    const answer = await inParts(ids, (productIds) => sendBulk('bulk-soft-delete', { productIds, includeChildren: true }), (id) => sizesOf.get(id) ?? 1)
    tell(ids, 'bulk-soft-delete', 'product.deleted')
    onDeleted()
    if ((answer.changed ?? 0) === 0) toast('Nothing changed: deleted already.', 'neutral')
    else {
      const notDone = new Set(answer.errors?.map((e) => e.id))
      const gone = rows.filter((r) => !notDone.has(r.id))
      undoable(`Deleted ${selectionWords(gone)}. You find ${gone.length === 1 ? 'it' : 'them'} under Deleted.${failures(answer)}`, async () => {
        const back = await inParts(ids.filter((id) => !notDone.has(id)), (productIds) => sendBulk('bulk-restore', { productIds, withSizes: true }), (id) => sizesOf.get(id) ?? 1)
        tell(ids, 'undo-delete', 'product.created')
        onDeleted()
        if (back.refused?.length) throw new Error(back.refused[0].reason)
      }, answer.errors?.length ? 'warning' : 'success')
    }
    onConsumed()
  }), [runBulk, tell, undoable, toast, onConsumed, onDeleted])

  /** The tag window has saved: says what changed, with its Undo, and tells the other pages. */
  const tagsSaved = useCallback((rows: readonly ProductRow[], saved: TagsSaved) => {
    const words = `${tagsSentence(saved)}.${saved.failed ? ` ${saved.failed}` : ''}`
    const ids = rows.map((r) => r.id)
    tell(ids, 'bulk-tag')
    if (saved.add.length + saved.remove.length === 0) { toast(words, saved.failed ? 'danger' : 'neutral'); return }
    undoable(words, async () => {
      for (const request of [...tagUndo(saved.add, 'add'), ...tagUndo(saved.remove, 'remove')]) await sendBulk('bulk-tag', request)
      tell(ids, 'undo-tag')
    }, saved.failed ? 'warning' : 'success')
  }, [tell, toast, undoable])

  /* ── in a cell ──────────────────────────────────────────────────────────────────────────────── */
  const setStatus = useCallback(async (row: ProductRow, status: CatalogStatus) => {
    const settle = show(row.id, { status })
    try {
      const answer = await sendBulk('bulk-status', { productIds: [row.id], status, includeChildren: isParent(row) })
      if (answer.errors?.length) throw new Error(answer.errors[0].error)
      const changes = (answer.changes ?? []) as StatusChange[]
      undoable(`${statusSentence(selectionWords([row]), false, status, Math.max(1, answer.updated ?? 0))}.`, () => undoStatus(changes))
      settle()
      tell([row.id], 'cell-status')
    } catch (error) {
      settle()
      show(row.id, { status: row.status })()
      toast(`${row.sku} keeps its status: ${messageOf(error)}`, 'danger', { duration: UNDO_MS })
    }
  }, [show, undoable, undoStatus, tell, toast])

  /** The tags each row shows, over quick presses one after the other (the row in the cell is one render behind). */
  const shownTags = useRef(new Map<string, NonNullable<ProductRow['tags']>>())
  const setTag = useCallback(async (row: ProductRow, tag: Tag, on: boolean) => {
    const before = shownTags.current.get(row.id) ?? row.tags ?? []
    const own = { id: tag.id, name: tag.name, color: tag.color, icon: tag.icon }
    const after = on ? [...before.filter((t) => t.id !== tag.id), own] : before.filter((t) => t.id !== tag.id)
    shownTags.current.set(row.id, after)
    const settle = show(row.id, { tags: after })
    const mode = on ? 'add' as const : 'remove' as const
    try {
      const answer = await sendBulk('bulk-tag', { productIds: [row.id], tagIds: [tag.id], mode, includeChildren: isParent(row) })
      const changes = (answer.changes ?? []) as TagChange[]
      settle()
      tell([row.id], 'cell-tag')
      undoable(`${selectionWords([row])}: ${on ? 'tagged' : 'no longer tagged'} “${tag.name}”.`, async () => {
        for (const request of tagUndo(changes, mode)) await sendBulk('bulk-tag', request)
        tell([row.id], 'undo-tag')
      })
    } catch (error) {
      settle()
      const now = shownTags.current.get(row.id) ?? after
      const put = on ? now.filter((t) => t.id !== tag.id) : [...now, own]
      shownTags.current.set(row.id, put)
      show(row.id, { tags: put })()
      toast(`The tag “${tag.name}” was not saved on ${row.sku}: ${messageOf(error)}`, 'danger', { duration: UNDO_MS })
    } finally {
      shownTags.current.delete(row.id)
    }
  }, [show, undoable, tell, toast])

  const stockSaved = useCallback((row: ProductRow, change: { locationId: string; code: string; before: number; after: number }) => {
    const delta = change.after - change.before
    // The stock window's write is done: this only shows it before the re-read brings the server's own numbers.
    show(row.id, { totalStock: Math.max(0, row.totalStock + delta), ...(row.fbmStock != null ? { fbmStock: Math.max(0, row.fbmStock + delta) } : {}) })()
    undoable(`${row.sku} at ${change.code}: ${change.before} → ${change.after}.`, async () => {
      const target = { productId: row.id, locationId: change.locationId }
      const answer = await sendCount(undoPayload(target, change.before, change.after), undoKeyName(target))
      if (answer.kind !== 'saved') throw new Error(answer.kind === 'stale' ? `the count moved to ${answer.current ?? 'another number'} meanwhile.` : answer.sentence)
      emitInvalidation({ type: 'stock.adjusted', id: row.id, meta: { productId: row.id, source: 'undo-count' } })
    })
  }, [show, undoable])

  return useMemo(() => ({ busy, setStatusBulk, duplicateBulk, deleteBulk, tagsSaved, setStatus, setTag, stockSaved, tell }),
    [busy, setStatusBulk, duplicateBulk, deleteBulk, tagsSaved, setStatus, setTag, stockSaved, tell])
}
