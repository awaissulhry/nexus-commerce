'use client'

import { useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useUndo } from '../../../../lib/undo/use-undo'
import { browserClipboard, tryCopy } from '../../orders/copy-text'
import { takePaidBack, tellPaid } from '../api'
import type { PayRow } from '../model'
import type { DocumentWords } from '../words'
import { firstTicks, isOwed, sumsOf } from './desk'

/**
 * The desk's acts: the ticks (what is late is ticked at the start), "I paid it" for all of them in one press with its Undo, and the take-back
 * of one told before. The server decides again on every press; its words are said when it says no.
 */
export function usePayDesk(input: { readonly api: ApiClient; readonly rows: readonly PayRow[]; readonly ready: boolean; readonly words: DocumentWords; readonly reload: () => void }) {
  const { api, rows, ready, words, reload } = input
  const { t } = words
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [chosen, setChosen] = useState<readonly string[] | null>(null)
  const [telling, setTelling] = useState(false)
  const [takingBack, setTakingBack] = useState<string | null>(null)
  const pressing = useRef(false)
  const ticked = useMemo(() => (ready ? (chosen ?? firstTicks(rows)) : []).filter((key) => rows.some((row) => row.key === key && isOwed(row))), [ready, chosen, rows])
  const refused = (error: unknown) => {
    toast(isApiError(error) && (error.kind === 'conflict' || error.kind === 'not_found' || error.kind === 'forbidden') && error.message ? error.message : t('desk.failed'), 'danger')
    reload()
  }

  const tell = async (paid: readonly PayRow[]) => {
    if (pressing.current || paid.length === 0) return
    pressing.current = true
    setTelling(true)
    try {
      const { noticeIds } = await tellPaid(api, paid.map((row) => row.target), newIdempotencyKey())
      setChosen([])
      doneWithUndo({
        message: paid.length === 1 ? t('desk.saidOne') : t('desk.saidMany', { count: paid.length }),
        undone: t('desk.undone'),
        undo: async (key) => void (await takePaidBack(api, noticeIds, key)),
        onAnswer: reload,
      })
      reload()
    } catch (error) {
      refused(error)
    } finally {
      pressing.current = false
      setTelling(false)
    }
  }
  const takeBack = async (row: PayRow) => {
    if (!row.told || takingBack) return
    setTakingBack(row.key)
    try {
      await takePaidBack(api, [row.told.noticeId])
      toast(t('desk.undone'), 'success')
      reload()
    } catch (error) {
      refused(error)
    } finally {
      setTakingBack(null)
    }
  }
  const copy = async (text: string) => {
    const outcome = await tryCopy(text, browserClipboard())
    toast(t(outcome === 'copied' ? 'desk.copied' : 'desk.notCopied'), outcome === 'copied' ? 'success' : 'danger')
  }
  return {
    ticked,
    telling,
    takingBack,
    /** How many papers are to pay (the tab says it). */
    owed: useMemo(() => sumsOf(rows).papers, [rows]),
    tick: (key: string) => setChosen(ticked.includes(key) ? ticked.filter((one) => one !== key) : [...ticked, key]),
    /** Only this one (a link to one paper). */
    only: (key: string) => setChosen([key]),
    tell,
    takeBack,
    copy,
  }
}
