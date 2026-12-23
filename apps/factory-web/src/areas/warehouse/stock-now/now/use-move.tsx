'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useUndo } from '../../../../lib/undo/use-undo'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { move, readItem, readPlaces, takeActBack, type ItemRef, type StockItem, type StockPlace } from './api'
import { moveBody, moveDraft, moveHeld, problemOf, sourcesOf, thingName, type MoveDraft } from './model'
import { useSay } from './say'
import { MoveWindow } from './view/MoveWindow'

export interface MoveState {
  readonly ref: ItemRef
  readonly item: StockItem | null
  readonly places: readonly StockPlace[]
  readonly failed: boolean
  readonly draft: MoveDraft
  readonly busy: boolean
  readonly problem: string | null
}

/** "Move…": all of it by default, to a place that is typed, scanned or picked. The message carries the Undo. */
export function useMove({ api, onChanged }: { readonly api: ApiClient; readonly onChanged: () => void }) {
  const say = useSay()
  const { t, comma } = say
  const { doneWithUndo } = useUndo()
  const [state, setState] = useState<MoveState | null>(null)
  /** Stock on hold without a lot, moved by a person of Quality: asked once more, with their word. */
  const [stops, setStops] = useState<readonly OverrideWarning[] | null>(null)
  const key = useRef(newIdempotencyKey())
  const read = useRef(0)

  const open = useCallback(
    (ref: ItemRef, source?: string) => {
      const id = ++read.current
      key.current = newIdempotencyKey()
      setStops(null)
      setState({ ref, item: null, places: [], failed: false, draft: moveDraft([], comma), busy: false, problem: null })
      Promise.all([readItem(api, ref), readPlaces(api, ref.siteId)])
        .then(([item, places]) => (id === read.current ? setState((current) => (current ? { ...current, item, places, draft: moveDraft(sourcesOf(item.lying), comma, source) } : current)) : undefined))
        .catch(() => (id === read.current ? setState((current) => (current ? { ...current, failed: true } : current)) : undefined))
    },
    [api, comma],
  )
  const press = async (override?: OverrideInput) => {
    if (!state?.item || state.busy) return
    const { item, draft } = state
    const source = sourcesOf(item.lying).find((entry) => entry.key === draft.source)
    if (!source || moveHeld(source, draft)) return
    setState({ ...state, busy: true, problem: null })
    try {
      const done = await move(api, { ...moveBody(item, source, draft), ...(override ? { override } : {}) }, key.current)
      read.current += 1
      setStops(null)
      setState(null)
      doneWithUndo({
        message: t('move.done', { quantity: done.hides ? t('hides', { count: done.hides }) : say.amount(done.moved, item.item.baseUom), thing: thingName(item), to: done.to.code }),
        undo: async (undoKey) => void (await takeActBack(api, done.actId, null, undoKey)),
        refusal: (error) => said(problemOf('back', error, (value) => value)),
        onAnswer: onChanged,
      })
      onChanged()
    } catch (error) {
      if (!isApiError(error) || error.kind !== 'unavailable') key.current = newIdempotencyKey()
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        setStops(warnings.map((warning) => ({ ...warning, words: warning.code === 'HOLD_PLACE' ? t('move.stop.HOLD_PLACE', { from: source.code }) : warning.code === 'GOOD_GARMENTS' ? t('move.stop.GOOD_GARMENTS') : warning.words })))
        setState((current) => (current ? { ...current, busy: false } : current))
        return
      }
      setStops(null)
      const problem = said(problemOf('move', error, (value) => say.amount(value, item.item.baseUom)))
      setState((current) => (current ? { ...current, busy: false, problem } : current))
      readItem(api, state.ref)
        .then((fresh) => setState((current) => (current ? { ...current, item: fresh } : current)))
        .catch(() => undefined)
    }
  }
  const said = (phrase: { readonly key: string; readonly params?: Record<string, string | number> }): string => t(phrase.key, phrase.params)
  const element: ReactNode = state ? (
    <>
      <MoveWindow state={state} say={say} onDraft={(draft) => setState({ ...state, draft })} onPress={() => void press()} onAgain={() => open(state.ref)} onClose={() => (state.busy ? undefined : setState(null))} />
      {stops ? <DoItAnywayWindow open warnings={stops} onClose={() => setStops(null)} act={{ words: t('move.press'), run: (override) => void press(override), busy: state.busy }} /> : null}
    </>
  ) : null
  return { open, element }
}
