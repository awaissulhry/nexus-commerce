'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { createRequest, listRequests, moveRequest } from '../../changes/api'
import { readProblem, writeProblem } from '../../changes/model'
import { askBodyOf, askProblemOf, type AsksActions, type AsksCan, type AsksModel, type StyleAsks } from './asks-model'
import type { Read } from './model'

/** The style's asks read at most this many (the API's page; a quiet line says when more exist). */
const ASKS_LIMIT = 50

/**
 * owr-s4-8 step 3 — the container of "Changes asked" (design prototype prod.js prodChanges): it reads the style's change requests
 * (GET /product/change-requests?styleId=, product.changes.view) on every tab of the product (the tab strip's yellow count reads it
 * too), again when a revision moves or the record is read again; it asks for a change (POST /product/change-requests, source OFFICE,
 * product.changes.request) and marks one as done (POST …/:id/move to ACCEPTED, product.changes.manage: today's transition). One write
 * at a time, one Idempotency-Key per attempt; a refusal is said in Products › Changes' own words, never the API's.
 */
export function useAsks({
  api,
  style,
  companyId,
  me,
  can,
  enabled,
  loadKey,
  onChanged,
}: {
  api: ApiClient
  style: { id: string; companyId: string | null } | null
  /** The company the page works in (a style of every company is numbered in it). */
  companyId: string | null
  me: string
  can: AsksCan
  /** The product page shows (not its paper sheet). */
  enabled: boolean
  /** Changes when a revision is started, released or abandoned. */
  loadKey: string | null
  /** After a write: the tab's other parts read again (Products › Changes' table in "More"). */
  onChanged?: () => void
}): { model: AsksModel; actions: AsksActions; reload: () => void } {
  const [part, setPart] = useState<Read<StyleAsks>>({ status: 'idle' })
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<AsksModel['problem']>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const styleId = style?.id ?? null
  const seq = useRef(0)

  const load = useCallback(() => {
    if (!styleId || !can.view) return
    const mine = ++seq.current
    setPart((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    listRequests(api, { tile: 'ALL', styleId }, ASKS_LIMIT)
      .then((list) => mine === seq.current && setPart({ status: 'ready', value: { rows: list.rows, complete: list.complete } }))
      .catch((error: unknown) => mine === seq.current && setPart({ status: 'error', problem: readProblem(error) }))
  }, [api, styleId, can.view])

  useEffect(() => {
    if (enabled) load()
  }, [enabled, loadKey, load])

  const afterWrite = (words: string) => {
    setSaid(words)
    setProblem(null)
    load()
    onChanged?.()
  }

  const actions: AsksActions = {
    onText: (next) => {
      setText(next)
      if (problem?.ns === 'overview') setProblem(null)
      setSaid(null)
    },
    onAsk: () => {
      if (!style || !can.request || busy) return
      const held = askProblemOf(text)
      if (held) {
        setProblem({ ns: 'overview', key: held })
        return
      }
      setBusy(true)
      createRequest(api, askBodyOf(style, companyId, text), newIdempotencyKey())
        .then(() => {
          setText('')
          afterWrite('versions.asks.asked')
        })
        .catch((error: unknown) => setProblem({ ns: 'changes', key: writeProblem(error).key }))
        .finally(() => setBusy(false))
    },
    onDone: (requestId) => {
      if (!can.manage || busy || part.status !== 'ready') return
      const row = part.value.rows.find((entry) => entry.id === requestId)
      if (!row || row.createdById === me) return
      setBusy(true)
      moveRequest(api, row.id, { version: row.version, to: 'ACCEPTED' }, newIdempotencyKey())
        .then(() => afterWrite('versions.asks.marked'))
        .catch((error: unknown) => {
          const refused = writeProblem(error)
          setProblem({ ns: 'changes', key: refused.key })
          // Someone moved it first: the list is read again (it never overwrites).
          if (refused.stale) load()
        })
        .finally(() => setBusy(false))
    },
    onRetry: load,
  }

  return { model: { can, me, part: can.view ? part : { status: 'idle' }, text, problem, busy, said }, actions, reload: load }
}
