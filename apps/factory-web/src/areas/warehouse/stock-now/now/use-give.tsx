'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useUndo } from '../../../../lib/undo/use-undo'
import { give, readItem, takeActBack, type ItemRef, type StockItem } from './api'
import { giveBody, giveDraft, giveHeld, isShade, needKey, problemOf, thingName, type GiveDraft } from './model'
import { useSay } from './say'
import { GiveWindow } from './view/GiveWindow'

export interface GiveState {
  readonly ref: ItemRef
  /** Null: it is read. */
  readonly item: StockItem | null
  readonly failed: boolean
  readonly draft: GiveDraft
  readonly busy: boolean
  readonly problem: string | null
}
const EMPTY: GiveDraft = { needKey: '', amount: '', hideIds: [], overReason: '', shadeAsked: false, shadeReason: '' }

/**
 * "Give to an order…", for every page that shows a material: the numbers are read fresh when it opens, the order that needs it first is
 * chosen, and the press takes it out of the stock. The message carries the Undo.
 */
export function useGive({ api, onChanged }: { readonly api: ApiClient; readonly onChanged: () => void }) {
  const say = useSay()
  const { t, comma } = say
  const { doneWithUndo } = useUndo()
  const [state, setState] = useState<GiveState | null>(null)
  const key = useRef(newIdempotencyKey())
  const read = useRef(0)

  const open = useCallback(
    (ref: ItemRef, orderId?: string) => {
      const id = ++read.current
      key.current = newIdempotencyKey()
      setState({ ref, item: null, failed: false, draft: EMPTY, busy: false, problem: null })
      readItem(api, ref)
        .then((item) => (id === read.current ? setState((current) => (current ? { ...current, item, draft: giveDraft(item, comma, orderId) } : current)) : undefined))
        .catch(() => (id === read.current ? setState((current) => (current ? { ...current, failed: true } : current)) : undefined))
    },
    [api, comma],
  )
  const press = async () => {
    if (!state?.item || state.busy || giveHeld(state.item, state.draft)) return
    const { item, draft } = state
    const need = item.needs.find((entry) => needKey(entry) === draft.needKey)!
    setState({ ...state, busy: true, problem: null })
    try {
      const done = await give(api, giveBody(item, draft), key.current)
      read.current += 1
      setState(null)
      doneWithUndo({
        message: t('give.done', { quantity: say.amount(done.given, done.uom), thing: thingName(item), order: need.number }),
        undo: async (undoKey) => void (await takeActBack(api, done.actId, null, undoKey)),
        refusal: (error) => said(problemOf('back', error, (value) => value)),
        onAnswer: onChanged,
      })
      onChanged()
    } catch (error) {
      // No answer: the same press again is the same give, never a second one.
      if (!isApiError(error) || error.kind !== 'unavailable') key.current = newIdempotencyKey()
      const problem = said(problemOf('give', error, (value) => say.amount(value, item.item.baseUom)))
      setState((current) => (current ? { ...current, busy: false, problem, draft: isShade(error) ? { ...current.draft, shadeAsked: item.may.over } : current.draft } : current))
      readItem(api, state.ref)
        .then((fresh) => setState((current) => (current ? { ...current, item: fresh } : current)))
        .catch(() => undefined)
    }
  }
  const said = (phrase: { readonly key: string; readonly params?: Record<string, string | number> }): string => t(phrase.key, phrase.params)
  const element: ReactNode = state ? <GiveWindow state={state} say={say} onDraft={(draft) => setState({ ...state, draft })} onPress={() => void press()} onAgain={() => open(state.ref)} onClose={() => (state.busy ? undefined : setState(null))} /> : null
  return { open, element }
}
