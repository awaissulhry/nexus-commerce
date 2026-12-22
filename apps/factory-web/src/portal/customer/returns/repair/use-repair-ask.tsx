'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { fetchReturnable } from '../api'
import { startHeld, type WhoActs } from '../model'
import { useReturnWords } from '../words'
import { requestRepair } from './api'
import { askHeld, EMPTY_REPAIR_DRAFT, NS, repairBodyOf, repairDirty, repairHref, repairRefusalKey, repairStartProblems } from './model'
import { RepairAsk, type RepairAskModel } from './RepairAsk'

/**
 * s4 (N28) — "Ask for a repair or alteration" on the customer's Returns & claims, for ReturnsPage.tsx, as its safety report is
 * (../safety/use-safety): why its opener waits (`heldText`), the window (`dialog`) — GET …/returnable for the garments (one order's, when
 * an order opened it), then POST /portal/repairs with one Idempotency-Key per body — and whether typed work waits (`dirty`).
 */
type Ask = Omit<RepairAskModel, 'problems' | 'held'> & { tried: boolean; order: string | null }

export function useRepairAsk(input: { api: ApiClient; prefix: string; who: WhoActs; onSent: () => void }): {
  heldText: string | null
  label: string
  open: (order?: string | null) => void
  dirty: boolean
  dialog: ReactNode
} {
  const { t } = useReturnWords()
  const r = useT(NS)
  const { api } = input
  const [ask, setAsk] = useState<Ask | null>(null)
  const latest = useRef(input)
  latest.current = input
  const writeKey = useRef<{ body: string; key: string } | null>(null)
  /** The newest read of the garments: an older one's answer is left. */
  const turns = useRef(0)

  const readItems = useCallback(
    async (order: string | null) => {
      const turn = (turns.current += 1)
      const put = (part: Pick<Ask, 'state' | 'read'>) => (turn === turns.current ? setAsk((now) => (now ? { ...now, ...part } : now)) : undefined)
      try {
        put({ state: 'ready', read: await fetchReturnable(api, order) })
      } catch {
        put({ state: 'error', read: null })
      }
    },
    [api],
  )

  const open = useCallback(
    (order: string | null = null) => {
      if (startHeld(latest.current.who)) return
      writeKey.current = null
      setAsk({ state: 'loading', read: null, draft: EMPTY_REPAIR_DRAFT, tried: false, busy: false, problem: null, discard: false, sent: null, order })
      void readItems(order)
    },
    [readItems],
  )

  const send = () => {
    if (!ask || askHeld(ask, input.who)) return
    if (Object.keys(repairStartProblems(ask.draft, ask.read)).length > 0) return setAsk({ ...ask, tried: true, problem: null })
    const body = repairBodyOf(ask.draft, ask.read)
    const text = JSON.stringify(body)
    if (writeKey.current?.body !== text) writeKey.current = { body: text, key: newIdempotencyKey() }
    setAsk({ ...ask, busy: true, problem: null })
    requestRepair(api, body, writeKey.current.key)
      .then(({ id, sent }) => {
        writeKey.current = null
        setAsk((now) => (now ? { ...now, busy: false, sent: { number: sent.number, answerBy: sent.answerBy, href: repairHref(latest.current.prefix, id, 'request') } } : now))
        latest.current.onSent()
      })
      .catch((error: unknown) => setAsk((now) => (now ? { ...now, busy: false, problem: repairRefusalKey(error) } : now)))
  }

  const held = startHeld(input.who)
  const dirty = ask !== null && ask.sent === null && repairDirty(ask.draft)
  return {
    heldText: held ? t(held) : null,
    label: r('portal.start.title'),
    open,
    dirty,
    dialog: ask ? (
      <RepairAsk
        model={{ ...ask, problems: ask.tried ? repairStartProblems(ask.draft, ask.read) : {}, held: askHeld(ask, input.who) }}
        actions={{
          onDraft: (patch) => setAsk((now) => (now && !now.busy ? { ...now, problem: null, discard: false, draft: { ...now.draft, ...patch } } : now)),
          onSend: send,
          onClose: () => (ask.busy ? undefined : setAsk(dirty ? { ...ask, discard: true } : null)),
          onDiscard: () => setAsk(null),
          onStay: () => setAsk((now) => (now ? { ...now, discard: false } : now)),
          onRetry: () => {
            setAsk({ ...ask, state: 'loading' })
            void readItems(ask.order)
          },
        }}
      />
    ) : null,
  }
}
