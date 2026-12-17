'use client'

import { useMemo, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import type { CustomLineFields, DraftRecord } from '../../../../lib/order-draft/schema'
import { modelChoiceOf } from '../../../../lib/order-lines/model'
import { getStyle } from '../../quotes/api'
import { getLeathers } from '../../../products/styles/api'
import { readProblem } from '../model'
import { ADD_LINE_EMPTY, requestLineHeldOf, requestLineOf, styleIdOf, type AddLineRequest, type AddLineState, type AddLineStyle } from '../record/add-line'
import type { AddLineDialogActions } from '../record/view/lines/AddLineDialog'
import { useFlowWords } from '../record/flow-words'

/** A style of the page's list (the customer's catalogue: `findCustomerStyles` + `mapStylesOf`), with its status and the brand it is made for. */
export interface RequestStyle {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly status: string
  readonly brand?: { readonly id: string } | null
}

/** The window as the page draws it (null: closed): its state, what holds "Add the line" and a refusal, in words. */
export interface RequestAddLineWindow {
  readonly state: AddLineState
  readonly held: string | null
  readonly refused: string | null
}

/**
 * owr-s2-addline (plan-S2-addline; P core.js:705 `sheetAddLine`, oplus.js:112-118 `laddModal`, :140-143 `lineAdd`) — the Draft / Sent
 * order's "Add a line" window, its state and its save: the page's styles, ACTIVE only (P oplus.js:44), Your designs · The factory's range;
 * a style picked reads its colours and sizes (getStyle) and its leathers (getLeathers; the only one preset, as P); "New: <kind>" and "As
 * in my message" read nothing. "Add the line" writes the line AT ONCE through the page's `save` (its writeRow(null, …): the office's
 * custom-lines route, a DRAFT's addCustomLine or a SENT order's addSentLine); the window closes and the row shows; a refusal stays in it.
 */
export function useRequestAddLine(input: {
  readonly api: ApiClient
  readonly styles: readonly RequestStyle[] | null
  readonly request: AddLineRequest | null
  readonly save: (fields: CustomLineFields, onError: (error: unknown) => void) => Promise<DraftRecord | null>
  /** A refusal in the page's words (the API's own sentence where it gives one, else the page's). */
  readonly refusal: (error: unknown) => string
}): { readonly open: () => void; readonly window: RequestAddLineWindow | null; readonly actions: AddLineDialogActions } {
  const { api, request, save, refusal } = input
  const to = useT('orders')
  const f = useFlowWords()
  const [state, setState] = useState<AddLineState | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  // P (oplus.js:44 `p.status === 'active'`): the window offers ACTIVE styles only (the page's list holds the open ones).
  const styles = useMemo<readonly AddLineStyle[] | null>(() => (input.styles ? input.styles.filter((style) => style.status === 'ACTIVE').map((style) => ({ id: style.id, code: style.code, name: style.name, brand: style.brand ?? null })) : null), [input.styles])
  const shown = state ? { ...state, styles } : null
  const held = shown ? requestLineHeldOf(shown) : null

  const actions: AddLineDialogActions = {
    onClose: () => setState((known) => (known?.busy ? known : null)),
    onPick: (model) => {
      const choice = modelChoiceOf(model)
      setRefused(null)
      setState((known) => (known ? { ...known, model: choice ? model : '', style: null, leathers: null, leatherId: '', colourwayId: null, problem: null } : known))
      if (choice?.kind !== 'STYLE') return
      const styleId = choice.styleId
      Promise.all([getStyle(api, styleId), getLeathers(api, styleId)])
        .then(([style, read]) => {
          const leathers = read.leathers.map((entry) => ({ valueId: entry.valueId, name: entry.name }))
          // P (oplus.js:47): the one leather when the model offers only one; else "Not decided yet".
          setState((known) => (known && styleIdOf(known.model) === styleId ? { ...known, style, leathers, leatherId: leathers.length === 1 ? leathers[0]!.valueId : '' } : known))
        })
        .catch((error: unknown) => setState((known) => (known && styleIdOf(known.model) === styleId ? { ...known, leathers: [], problem: { key: readProblem(error) } } : known)))
    },
    onField: (field, value) => setState((known) => (known ? { ...known, [field]: value } : known)),
    onAdd: () => {
      if (!shown || shown.busy || held !== null) return
      const fields = requestLineOf(shown, request)
      if (!fields) return
      setState((known) => (known ? { ...known, busy: true } : known))
      setRefused(null)
      let failed: string | null = null
      void save(fields, (error) => {
        failed = refusal(error)
      }).then((next) => {
        if (next) return setState(null)
        setState((known) => (known ? { ...known, busy: false } : known))
        setRefused(failed ?? refusal(null))
      })
    },
  }

  return {
    open: () => {
      setRefused(null)
      setState(ADD_LINE_EMPTY)
    },
    window: shown
      ? {
          state: shown,
          held: shown.busy ? to('held.busy') : held ? f(held.key, held.params) : null,
          refused: refused ?? (shown.problem ? to(shown.problem.key, shown.problem.params) : null),
        }
      : null,
    actions,
  }
}
