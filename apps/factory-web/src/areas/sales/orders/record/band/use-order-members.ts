'use client'

import { useEffect, useMemo, useState } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { isApiError } from '../../../../../lib/api/errors'
import type { ChatPeople } from '../../../../../lib/chat-panel'
import { chatPanelApiOf } from '../../../../../lib/chat-panel/api'
import type { ChatKey } from '../../../../../lib/chat-panel/model'
import { onPeopleChanged } from '../../../../../lib/chat-panel/profile/bus'
import { useLiveChanges } from '../../../../../record-panels/live'

/**
 * owr-s2-41 step 3 (lead 04's decision (a), LF2/log.md 2026-12-01 09:21–09:22; prototype rec.js:74 `peopleRow` + core.js:486 `membersOf`) —
 * "the people on the order" are the order chat's MEMBERS: S1's ONE people read (`GET /chat/threads/SalesOrder/:id/people`,
 * apps/factory-api/src/platform/threads/chat/people.ts — the office followers of the order and of its request, and its open portal
 * people), read through S1's port (`chatPanelApiOf`, never a copy of the route). The band's faces (BASE's `BandPeopleFaces`, S1's
 * `PeopleFaces`) read the same answer, so the band and the Overview's People card never disagree. `order.people` (the order read's name
 * book: the maker + every actor in the history) stays for history names only.
 *
 * Read again as the band's faces are: on a live thread change of this order (an Add / Take out writes a quiet line), when the stream
 * comes back, and when the chat info of this tab changed its people (S1's `onPeopleChanged`). Out of reach (404 / 403: the order wall,
 * no right to the chat) = `hidden` — no face, and no "Nobody is on this order yet." either (that would not be true for the reader).
 */
export type OrderMembers =
  | { readonly state: 'reading' }
  | { readonly state: 'ready'; readonly people: ChatPeople['people'] }
  | { readonly state: 'hidden' }
  | { readonly state: 'failed' }

export function useOrderMembers(api: ApiClient, orderId: string | null): OrderMembers | null {
  const [members, setMembers] = useState<OrderMembers | null>(null)
  const [tick, setTick] = useState(0)
  const port = useMemo(() => chatPanelApiOf(api, 'office'), [api])
  const chat = useMemo<ChatKey | null>(() => (orderId ? { recordType: 'SalesOrder', recordId: orderId } : null), [orderId])

  useLiveChanges(
    {
      onChange: (change) => {
        if (orderId && change.type.startsWith('thread.') && change.fields.recordType === 'SalesOrder' && change.fields.recordId === orderId) setTick((n) => n + 1)
      },
      onReconnect: () => setTick((n) => n + 1),
    },
    !!orderId,
  )
  useEffect(
    () =>
      onPeopleChanged((changed) => {
        if (orderId && changed.recordType === 'SalesOrder' && changed.recordId === orderId) setTick((n) => n + 1)
      }),
    [orderId],
  )

  useEffect(() => {
    if (!chat) return setMembers(null)
    const abort = new AbortController()
    // A re-read keeps the faces shown until its answer (no flash back to "reading").
    setMembers((now) => (now && now.state === 'ready' ? now : { state: 'reading' }))
    port
      .people(chat, abort.signal)
      .then((answer) => setMembers({ state: 'ready', people: answer.people }))
      .catch((error: unknown) => {
        if (abort.signal.aborted) return
        setMembers(isApiError(error) && (error.status === 404 || error.status === 403) ? { state: 'hidden' } : { state: 'failed' })
      })
    return () => abort.abort()
  }, [port, chat, tick])

  return members
}
