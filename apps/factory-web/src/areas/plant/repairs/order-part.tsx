'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { DEFAULT_TIME_ZONE } from '../../../lib/i18n/format'
import { readProblem, todayIn } from '../../_shared/buying/model'
import { askOptions, askToBuy } from '../../purchasing/requests/ask/api'
import { askBodyOf, askCan, newDraft, sendHeld, sendRefusal, type AskDraft, type AskModel } from '../../purchasing/requests/ask/model'
import { AskDialog } from '../../purchasing/requests/ask/view/AskDialog'
import type { Repair } from './api'

/**
 * "Order the part…" on a repair: the window every office person asks the buyers with (Purchasing › Ask to buy), opened with the repair's
 * place and why. The buyer sees it in their list; the repair then waits for it. It buys nothing by itself.
 */
export function useOrderPart(input: {
  readonly api: ApiClient
  readonly prefix: string
  readonly permissions: readonly string[]
  readonly reasonOf: (repair: Repair) => string
  readonly onAsked: (repair: Repair, asked: { readonly id: string; readonly words: string }) => Promise<void>
}) {
  const { api, prefix, permissions, reasonOf, onAsked } = input
  const can = useMemo(() => askCan(permissions), [permissions])
  const [state, setState] = useState<(Pick<AskModel, 'draft' | 'options' | 'busy' | 'problem'> & { readonly repair: Repair }) | null>(null)
  const key = useRef(newIdempotencyKey())

  const load = useCallback(
    async (siteId: string) => {
      try {
        const value = await askOptions(api, { siteId })
        setState((current) => (current ? { ...current, options: { status: 'ready', value } } : current))
      } catch (error) {
        setState((current) => (current ? { ...current, options: { status: 'error', problem: readProblem(error) } as AskModel['options'] } : current))
      }
    },
    [api],
  )

  const open = useCallback(
    (repair: Repair) => {
      key.current = newIdempotencyKey()
      setState({ repair, draft: { ...newDraft(todayIn(DEFAULT_TIME_ZONE), repair.siteId), reason: reasonOf(repair) }, options: { status: 'loading' }, busy: false, problem: null })
      void load(repair.siteId)
    },
    [load, reasonOf],
  )

  const model: AskModel | null = state ? { draft: state.draft, options: state.options, busy: state.busy, problem: state.problem, prefix, can, shortage: null, offline: false, done: null } : null
  const send = async () => {
    if (!state || !model || sendHeld(model)) return
    setState({ ...state, busy: true, problem: null })
    try {
      const { request } = await askToBuy(api, askBodyOf(state.draft), key.current)
      setState(null)
      await onAsked(state.repair, { id: request.id, words: (request.item?.name ?? request.description ?? '').slice(0, 200) })
    } catch (error) {
      setState((current) => (current ? { ...current, busy: false, problem: sendRefusal(error) } : current))
    }
  }

  const element = model ? (
    <AskDialog
      model={model}
      actions={{
        onDraft: (draft: AskDraft) => setState((current) => (current ? { ...current, draft, problem: null } : current)),
        // The part is for this machine: another place would be another repair.
        onSite: () => undefined,
        onRetry: () => void (state && load(state.repair.siteId)),
        onSend: () => void send(),
        onClose: () => setState(null),
        onAnother: () => setState(null),
      }}
    />
  ) : null
  return { open, element }
}
