'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useUndo } from '../../../../lib/undo/use-undo'
import { readCount, readNow, readPlaces, takeActBack, writeCount, type CountScope, type CountWindow as CountFacts, type NowRow, type StockPlace } from './api'
import { countBody, countHeld, differencesOf, EMPTY_COUNT, problemOf, refusalOf, type CountDraft, type FoundLine } from './model'
import { useSay } from './say'
import { CountWindow } from './view/CountWindow'

export interface CountSite {
  readonly id: string
  readonly name: string
  readonly code?: string
}
export interface CountState {
  /** The plants a place is looked for in; one, once the scope is known. */
  readonly sites: readonly CountSite[]
  /** Null: the place is still to say. */
  readonly scope: CountScope | null
  readonly facts: CountFacts | null
  readonly places: readonly StockPlace[]
  readonly failed: boolean
  readonly placeText: string
  readonly draft: CountDraft
  /** "Something else lies here": the box is open, with what fits (a place: things; a material: places). */
  readonly adding: { readonly text: string; readonly things: readonly NowRow[] | null } | null
  readonly busy: boolean
  readonly problem: string | null
}
export interface CountActions {
  readonly onPlaceText: (text: string) => void
  readonly onPlace: (place: StockPlace) => void
  readonly onDraft: (draft: CountDraft) => void
  readonly onAdding: (text: string | null) => void
  readonly onFound: (line: Omit<FoundLine, 'key' | 'counted'>) => void
  readonly onPress: () => void
  readonly onAgain: () => void
  readonly onClose: () => void
}

/**
 * "Count…": a place with all that lies there, or one material wherever it lies. The app says what should be there, the person changes only
 * what is different, and one press writes the count and corrects the stock. A big difference waits for a second person, as it always did.
 */
export function useCount({ api, prefix, onChanged }: { readonly api: ApiClient; readonly prefix: string; readonly onChanged: () => void }) {
  const say = useSay()
  const { t, comma } = say
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [state, setState] = useState<CountState | null>(null)
  const key = useRef(newIdempotencyKey())
  const read = useRef(0)
  const asked = useRef(0)

  const load = useCallback(
    (scope: CountScope) => {
      const id = ++read.current
      setState((current) => (current ? { ...current, scope, facts: null, failed: false } : current))
      readCount(api, scope)
        .then((facts) => (id === read.current ? setState((current) => (current ? { ...current, facts } : current)) : undefined))
        .catch(() => (id === read.current ? setState((current) => (current ? { ...current, failed: true } : current)) : undefined))
    },
    [api],
  )
  /** Plants instead of a scope: the window asks which place first. */
  const open = useCallback(
    (ask: readonly CountSite[] | CountScope) => {
      key.current = newIdempotencyKey()
      const scope = 'siteId' in ask ? ask : null
      const sites = 'siteId' in ask ? [{ id: ask.siteId, name: '' }] : ask
      setState({ sites, scope, facts: null, places: [], failed: false, placeText: '', draft: EMPTY_COUNT, adding: null, busy: false, problem: null })
      Promise.all(sites.map(async (site) => (await readPlaces(api, site.id)).map((place) => (sites.length > 1 ? { ...place, site: site.code ?? site.name } : place))))
        .then((places) => setState((current) => (current ? { ...current, places: places.flat() } : current)))
        .catch(() => (scope ? undefined : setState((current) => (current ? { ...current, failed: true } : current))))
      if (scope) load(scope)
    },
    [api, load],
  )
  const adding = useCallback(
    (siteId: string, text: string | null, things: boolean) => {
      const id = ++asked.current
      setState((current) => (current ? { ...current, adding: text === null ? null : { text, things: current.adding?.things ?? null } } : current))
      if (text === null || !things || text.trim().length < 2) return
      setTimeout(() => {
        if (id !== asked.current) return
        readNow(api, { siteId, q: text })
          .then((found) => (id === asked.current ? setState((current) => (current?.adding ? { ...current, adding: { ...current.adding, things: found.rows.filter((row) => row.item.tracking === 'NONE' && row.hold === null && row.owner === null) } } : current)) : undefined))
          .catch(() => undefined)
      }, 250)
    },
    [api],
  )

  const press = async () => {
    if (!state?.facts || !state.scope || state.busy || countHeld(state.facts, state.draft, comma)) return
    const { scope, facts, draft } = state
    const name = facts.place?.code ?? facts.item?.name ?? ''
    setState({ ...state, busy: true, problem: null })
    try {
      const done = await writeCount(api, countBody(scope, facts, draft, comma), key.current)
      read.current += 1
      setState(null)
      if (done.waits) toast(t(`count.waits.${done.waits}`, { number: done.count.number }), 'info', { duration: 12_000 })
      else if (done.actId === null) toast(t('count.same', { name }), 'success')
      else
        doneWithUndo({
          message: t('count.done', { name, count: done.differences }),
          undo: async (undoKey) => void (await takeActBack(api, done.actId!, null, undoKey)),
          refusal: (error) => said(problemOf('back', error, (value) => value)),
          onAnswer: onChanged,
        })
      onChanged()
    } catch (error) {
      if (!isApiError(error) || error.kind !== 'unavailable') key.current = newIdempotencyKey()
      const problem = said(problemOf('count', error, (value) => value))
      setState((current) => (current ? { ...current, busy: false, problem } : current))
      // Something moved in between: the new numbers come, what was typed stays to be looked at again.
      if (refusalOf(error)) readCount(api, scope).then((fresh) => setState((current) => (current ? { ...current, facts: fresh } : current))).catch(() => undefined)
    }
  }
  const said = (phrase: { readonly key: string; readonly params?: Record<string, string | number> }): string => t(phrase.key, phrase.params)
  const actions: CountActions = {
    onPlaceText: (placeText) => setState((current) => (current ? { ...current, placeText } : current)),
    onPlace: (place) => load({ siteId: place.siteId, placeId: place.id }),
    onDraft: (draft) => setState((current) => (current ? { ...current, draft } : current)),
    onAdding: (text) => state?.scope && adding(state.scope.siteId, text, 'placeId' in state.scope),
    onFound: (line) => setState((current) => (current ? { ...current, adding: null, draft: { ...current.draft, found: [...current.draft.found.filter((entry) => entry.placeId !== line.placeId || entry.itemId !== line.itemId || entry.colourId !== line.colourId), { ...line, key: `${line.placeId}|${line.itemId}|${line.colourId ?? ''}`, counted: '' }] } } : current)),
    onPress: () => void press(),
    onAgain: () => (state?.scope ? load(state.scope) : state ? open(state.sites) : undefined),
    onClose: () => (state?.busy ? undefined : setState(null)),
  }
  const element: ReactNode = state ? <CountWindow state={state} say={say} prefix={prefix} differences={state.facts ? differencesOf(state.facts, state.draft, comma) : 0} actions={actions} /> : null
  return { open, element }
}
