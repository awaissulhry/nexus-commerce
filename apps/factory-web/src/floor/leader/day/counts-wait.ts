import { useEffect, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { readCorrections, type CorrectionRow } from '../../tasks/lineview/api'

/**
 * A new count of a basket that waits for a leader's yes ("they reported 40, they say 38 now"): the first page of the leader's phone says it,
 * under the calls. The yes itself, with the PIN, is on the basket's page. A count this person asked for (or scanned) somebody else answers.
 */
export interface CountWaiting {
  readonly id: string
  readonly code: string
  /** The good pieces, as reported and as asked; null: they stay, other numbers change. */
  readonly pieces: { readonly was: number; readonly now: number } | null
  readonly own: boolean
}

/** How many rows stand on the first page; the others follow once these are answered. */
export const COUNTS_SHOWN = 2

/** Those this leader can answer first, each group as the office sends it (the oldest first). */
export const countsWaitingOf = (rows: readonly CorrectionRow[]): CountWaiting[] =>
  [...rows]
    .sort((a, b) => Number(a.own) - Number(b.own))
    .map((row) => ({ id: row.id, code: row.bundle.code, pieces: row.recorded.good === row.asked.good ? null : { was: row.recorded.good, now: row.asked.good }, own: row.own }))

/** Read with the team (`readAt` changes when the team was read again); a read that fails says nothing: the basket's page asks all the same. */
export function useCountsWait(api: ApiClient, online: boolean, readAt: number | null): readonly CountWaiting[] {
  const [rows, setRows] = useState<readonly CountWaiting[]>([])
  useEffect(() => {
    if (!online || readAt === null) return
    let live = true
    void readCorrections(api).then((answer) => {
      if (live) setRows(answer.ok ? countsWaitingOf(answer.value.rows) : [])
    })
    return () => {
      live = false
    }
  }, [api, online, readAt])
  return rows
}
