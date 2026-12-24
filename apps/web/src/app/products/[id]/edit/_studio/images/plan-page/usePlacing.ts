'use client'

import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import type { MediaOp } from '@nexus/shared/media-plan'

import { apiSend } from '../api'
import { boardOf, ownFirst, skuRow } from './board'
import { setRows, type LayerView, type MediaRead } from './model'
import { placeId, type PlaceLayout, type PlaceRef } from './places'
import { libraryUpdate, placedAsset, placementOps, settledBatches, uploadView, type UploadItem } from './uploadModel'
import type { UploadStore } from './uploadStore'
import type { MediaPlanState, OpsEntry } from './useMediaPlan'

/**
 * Puts uploaded photos in their slots (2026-12-24): the ones dropped on a slot by themselves, the ones of the window after the
 * press — in both cases as soon as all files of the press are in, in one step with one Undo.
 */
export function usePlacing({ read, plan, store, items, place, layouts, onLook, say, refuse, steps }: {
  read: MediaRead; plan: MediaPlanState; store: UploadStore; items: readonly UploadItem[]; place: PlaceRef; layouts: ReadonlyMap<string, PlaceLayout>
  /** Something of the batch needs a person. */
  onLook(): void; say(text: ReactNode, undo?: () => void): void; refuse(message: string): void; steps: number
}) {
  const busy = useRef(false), latest = useRef({ read, plan, place, layouts, onLook, say, refuse })
  latest.current = { read, plan, place, layouts, onLook, say, refuse }

  const putBatch = useCallback(async (batch: readonly UploadItem[]) => {
    const now = latest.current
    const good = batch.filter(i => i.goes !== 'ask' && placedAsset(i)), rest = batch.filter(i => !good.includes(i))
    if (rest.length) { store.patch(rest.map(i => i.key), { batch: null }); now.onLook() }
    if (!good.length) return
    // Their languages first, so that two languages of one chart arrive as one photo.
    const update = libraryUpdate(good)
    if (update.languages.some(l => l.languageTag !== 'zxx') || update.groups.length) {
      const saved = await apiSend<unknown>(`/api/products/${encodeURIComponent(now.read.rootId)}/media/library`, 'PATCH', update)
      if (!saved.ok) throw new Error(saved.message)
    }
    const fresh = await now.plan.reload(true) ?? now.read, groups = new Map<string, { view: LayerView; items: UploadItem[] }>()
    for (const item of good) if (item.goes === 'set') { const view = uploadView(item, now.place), key = JSON.stringify(view); groups.set(key, { view, items: [...(groups.get(key)?.items ?? []), item] }) }
    const entries: OpsEntry[] = []
    let placed = 0
    const names: string[] = [], skipped: string[] = []
    for (const { view, items: list } of groups.values()) {
      const planned = placementOps(fresh, view, list)
      const ops: MediaOp[] = [...ownSku(fresh, view, list, now.layouts), ...planned.ops]
      for (let i = 0; i < ops.length; i += steps) {
        const outcome = await now.plan.edit(view, ops.slice(i, i + steps), `Put ${list.length} photo${list.length === 1 ? '' : 's'} in ${list.length === 1 ? 'its slot' : 'their slots'}`)
        if (!outcome.ok) throw new Error(outcome.message)
        entries.push(outcome.entry)
      }
      placed += planned.sets.reduce((n, x) => n + x.count, 0) + planned.ops.filter(op => op.op === 'swatch').length
      names.push(...planned.sets.map(x => x.label), ...(planned.ops.some(op => op.op === 'swatch') ? ['the swatch'] : [])); skipped.push(...planned.skipped)
    }
    store.drop(good.map(i => i.key), true)
    const kept = good.filter(i => i.goes === 'library').length, where = [...new Set(names)]
    const words = [placed ? `${placed} photo${placed === 1 ? ' is' : 's are'} in ${where.length > 3 ? `${where.length} rows` : where.join(', ')}.` : '', kept ? `${kept} photo${kept === 1 ? ' is' : 's are'} in the library.` : '', skipped.length ? `${skipped.length} ${skipped.length === 1 ? 'was' : 'were'} there already.` : ''].filter(Boolean).join(' ')
    now.say(words || 'The photos are in the library.', entries.length ? () => { for (const entry of [...entries].reverse()) latest.current.plan.undoEdit(entry) } : undefined)
  }, [steps, store])

  useEffect(() => {
    if (busy.current) return
    const batch = settledBatches(items)[0]
    if (!batch) return
    busy.current = true
    putBatch(batch).catch((e: Error) => { store.patch(batch.map(i => i.key), { batch: null }); latest.current.refuse(`${e.message} The photos are in the library.`); latest.current.onLook() })
      .finally(() => { busy.current = false; store.patch([], {}) })
  }, [items, putBatch, store])

  return {
    /** The button of the window: every file goes to its place, now or as soon as it is in. */
    put(list: readonly UploadItem[]) { store.pin(list, latest.current.place); store.patch(list.filter(i => i.status.kind !== 'failed').map(i => i.key), { batch: crypto.randomUUID() }) },
  }
}

/** A size that shows the photos of its colour keeps them when a photo is dropped on its row. */
function ownSku(read: MediaRead, view: LayerView, items: readonly UploadItem[], layouts: ReadonlyMap<string, PlaceLayout>): MediaOp[] {
  const at = view.layer === 'LISTING' ? layouts.get(placeId({ key: view.destination, market: view.market ?? null })) ?? null : null, rows = setRows(read, view, { skus: true })
  const wanted = [...new Set(items.filter(i => i.byHand && i.set.startsWith('sku:') && rows.find(r => r.ref === i.set)?.source === null).map(i => i.set.slice(4)))]
  if (!wanted.length) return []
  const board = boardOf(read, at, null)
  return wanted.flatMap(id => { const row = skuRow(read, at, board, id); return row ? ownFirst(row, board.values.find(v => v.value === row.value) ?? board.common) : [] })
}
