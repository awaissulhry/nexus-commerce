'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { alwaysProblem, usualUpTo } from '@nexus/factory-domain/planning/settings/always'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { useLocale } from '../../../../lib/i18n/provider'
import { useUndo } from '../../../../lib/undo/use-undo'
import { readAlways, setAlways, type AlwaysNumbers } from '../api'
import { asTyped, typedQuantity } from '../model'
import { AlwaysWindow } from '../view/AlwaysWindow'
import { useBuyingWords } from '../words'
import { wordFor } from '@nexus/factory-domain/product/units/words'

/**
 * "How many do you always want?": one number on a material at a plant. Under it the app asks to buy, up to a second number that the first
 * one fills in. Opened from a row of Buying, from the stock and from the material itself; the Undo writes the numbers of before.
 */
export interface AlwaysAsk {
  readonly siteId: string
  readonly itemId: string
  readonly itemColourId: string | null
}
export interface AlwaysState extends AlwaysAsk {
  readonly numbers: AlwaysNumbers | null
  readonly failed: 'read' | 'write' | null
  readonly always: string
  readonly upTo: string
  /** The person changed "up to" by hand: the first number no longer fills it. */
  readonly ownUpTo: boolean
  /** By lots (a rule somebody set by hand): "up to" is not asked. */
  readonly byLots: boolean
  readonly busy: boolean
}

const numberOf = (numbers: AlwaysNumbers, colourId: string | null) => numbers.numbers.find((entry) => (entry.colour?.id ?? null) === colourId) ?? null

export function useAlways({ api, onChanged }: { readonly api: ApiClient; readonly onChanged: () => void }) {
  const t = useBuyingWords()
  const comma = useLocale() === 'it'
  const { doneWithUndo } = useUndo()
  const [state, setState] = useState<AlwaysState | null>(null)
  const key = useRef(newIdempotencyKey())

  const filled = useCallback(
    (ask: AlwaysAsk, numbers: AlwaysNumbers, exact = false): AlwaysState => {
      // The colour's own number, else the one for every colour; a colour the person picks is taken as picked.
      const own = numberOf(numbers, ask.itemColourId)
      const colourId = exact || own || ask.itemColourId === null || !numberOf(numbers, null)?.always ? ask.itemColourId : null
      const number = numberOf(numbers, colourId)
      return { ...ask, itemColourId: colourId, numbers, failed: null, always: asTyped(number?.always, comma), upTo: asTyped(number?.upTo, comma), ownUpTo: number?.upTo != null, byLots: number?.always != null && number.upTo === null, busy: false }
    },
    [comma],
  )

  const open = useCallback(
    (ask: AlwaysAsk) => {
      key.current = newIdempotencyKey()
      setState({ ...ask, numbers: null, failed: null, always: '', upTo: '', ownUpTo: false, byLots: false, busy: false })
      readAlways(api, ask)
        .then((numbers) => setState((current) => (current ? filled(ask, numbers) : current)))
        .catch(() => setState((current) => (current ? { ...current, failed: 'read' } : current)))
    },
    [api, filled],
  )

  const problem = state ? alwaysProblem({ always: typedQuantity(state.always) ?? '', upTo: state.byLots ? null : (typedQuantity(state.upTo) ?? '') }) : null

  const save = useCallback(
    async (none: boolean) => {
      if (!state?.numbers || state.busy || (!none && problem)) return
      const before = numberOf(state.numbers, state.itemColourId)
      const place = { siteId: state.siteId, itemId: state.itemId, itemColourId: state.itemColourId }
      const next = none ? { always: null } : { always: typedQuantity(state.always), upTo: state.byLots ? null : typedQuantity(state.upTo) }
      setState({ ...state, busy: true, failed: null })
      try {
        await setAlways(api, { ...place, ...next }, key.current)
        setState(null)
        onChanged()
        doneWithUndo({
          message: none ? t('alwaysWindow.gone', { thing: state.numbers.item.name }) : t('alwaysWindow.done', { thing: state.numbers.item.name, quantity: state.always, uom: wordFor(state.always, t(`uom.${state.numbers.item.baseUom}`)) }),
          undo: async (undoKey) => void (await setAlways(api, { ...place, always: before?.always ?? null, upTo: before?.upTo ?? null }, undoKey)),
          onAnswer: onChanged,
        })
      } catch {
        key.current = newIdempotencyKey()
        setState((current) => (current ? { ...current, busy: false, failed: 'write' } : current))
      }
    },
    [api, doneWithUndo, onChanged, problem, state, t],
  )

  const element: ReactNode = state ? (
    <AlwaysWindow
      model={state}
      problem={problem}
      actions={{
        onAlways: (always) => setState({ ...state, always, upTo: state.ownUpTo ? state.upTo : asTyped(usualUpTo(typedQuantity(always) ?? ''), comma), failed: null }),
        onUpTo: (upTo) => setState({ ...state, upTo, ownUpTo: true, failed: null }),
        onColour: (itemColourId) => (state.numbers ? setState(filled({ siteId: state.siteId, itemId: state.itemId, itemColourId }, state.numbers, true)) : undefined),
        onSave: () => void save(false),
        onNone: () => void save(true),
        onClose: () => (state.busy ? undefined : setState(null)),
      }}
    />
  ) : null
  return { open, element }
}
