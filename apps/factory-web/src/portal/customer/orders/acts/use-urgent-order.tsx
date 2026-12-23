'use client'

import { useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import type { Locale } from '../../../../lib/i18n/locales'
import { useUndo } from '../../../../lib/undo/use-undo'
import { saveUrgentOrder, undoUrgency, type ProductionList } from '../../production/api'
import { keepMine, orderChanged, orderRefusal, toTop, undoRefusal, urgentRowsOf } from '../../production/model'
import { UrgentOrderDialog, type UrgentOrderDialogModel } from '../../production/view/UrgentOrderDialog'

type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/**
 * The customer's urgent orders in its own order: a window with the whole urgent list, moved by drag, keys or buttons, saved at once with an
 * Undo. The list is sent with the time it was read: one that changed meanwhile is read again first, never overwritten.
 */
export function useUrgentOrder(setup: { readonly api: ApiClient; readonly read: ProductionList | null; readonly locale: Locale; readonly t: Translate; readonly held: string | null; readonly reload: () => Promise<ProductionList | null> }): { readonly open: () => void; readonly count: number; readonly window: ReactNode } {
  const { api, read, t, held, reload } = setup
  const { doneWithUndo } = useUndo()
  const [dialog, setDialog] = useState<{ items: string[]; busy: boolean; problem: UrgentOrderDialogModel['problem'] } | null>(null)
  // One key for one list sent: sent again after a lost answer it is the same request.
  const sent = useRef<{ body: string; key: string } | null>(null)
  const keyFor = (body: unknown): string => {
    const text = JSON.stringify(body)
    if (sent.current?.body !== text) sent.current = { body: text, key: newIdempotencyKey() }
    return sent.current.key
  }
  const rows = read?.items ?? []
  const urgent = urgentRowsOf(rows)

  const save = async () => {
    if (!dialog || dialog.busy || !read || held !== null || !orderChanged(dialog.items, rows)) return
    const body = { orderIds: dialog.items, asOf: read.asOf }
    setDialog({ ...dialog, busy: true, problem: null })
    try {
      const answer = await saveUrgentOrder(api, body, keyFor(body))
      setDialog(null)
      const batchId = answer.batchId
      if (batchId) doneWithUndo({ message: t('notice.ordered'), undo: async (key) => void (await undoUrgency(api, batchId, key)), refusal: (error) => undoRefusal(error, t), onAnswer: () => void reload() })
      void reload()
    } catch (error) {
      setDialog((current) => (current ? { ...current, busy: false, problem: orderRefusal(error, t) } : current))
    }
  }
  /** After "changed meanwhile": the list is read again, then its order is taken, or mine where it still holds. */
  const readAgain = async (mine: boolean) => {
    const next = await reload()
    if (next) setDialog((current) => (current ? { items: mine ? keepMine(current.items, next.items) : urgentRowsOf(next.items).map((row) => row.id), busy: false, problem: null } : current))
  }

  return {
    count: urgent.length,
    open: () => setDialog({ items: urgent.map((row) => row.id), busy: false, problem: null }),
    window: dialog ? (
      <UrgentOrderDialog
        model={{ items: dialog.items, busy: dialog.busy, problem: dialog.problem, held: dialog.busy ? t('held.busy') : (held ?? (orderChanged(dialog.items, rows) ? null : t('dialog.unmoved'))) }}
        rows={rows}
        actions={{
          onChange: (items) => setDialog((current) => (current && !current.busy ? { ...current, items, problem: current.problem?.conflict ? current.problem : null } : current)),
          onTop: (id) => setDialog((current) => (current && !current.busy ? { ...current, items: toTop(current.items, id) } : current)),
          onSave: () => void save(),
          onClose: () => setDialog((current) => (current?.busy ? current : null)),
          onLoadTheirs: () => void readAgain(false),
          onKeepMine: () => void readAgain(true),
        }}
      />
    ) : null,
  }
}
