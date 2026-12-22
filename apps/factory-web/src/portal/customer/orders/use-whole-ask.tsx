'use client'

import { useRef, useState, type ReactNode } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { askRequest, fetchImpact, type ChangeRequest, type ChangeRules, type OrderLine } from './api'
import { impactViewOf, productionAskRefusal, type AskChoice, type ImpactView } from './ask-model'
import { usePageWords } from './page-words'
import { daysMoved, EMPTY_WHOLE, goesAtOnce, ownAddressLines, leftAlready, wholeAskOf, type WholeAskId, type WholeDraft } from './whole-ask'
import { WholeAskWindow } from './view/WholeAskWindow'
import { useOrderWords } from './words'

interface Open {
  readonly id: WholeAskId
  readonly draft: WholeDraft
  readonly step: 'edit' | 'impact'
  readonly view: ImpactView | null
  readonly busy: boolean
  readonly problem: string | null
}

/**
 * "Another day" and "Another address" of one order: what it means is read at the press; with nothing to say it goes at once, else that is
 * shown first. One key for the same ask, so a lost answer never asks twice.
 */
export function useWholeAsk(input: {
  readonly api: ApiClient
  readonly orderId: string
  readonly number: string
  readonly rules: { readonly state: 'loading' | 'ready' | 'error'; readonly read: ChangeRules | null }
  readonly choices: readonly AskChoice[]
  readonly lines: readonly OrderLine[]
  readonly promise: string | null
  readonly today: string
  readonly seesPrices: boolean
  readonly currency: string | null
  readonly onSent: (request: ChangeRequest) => void
  /** Back to "Ask the factory". */
  readonly onBack: () => void
  readonly onReread: () => void
}): { readonly open: (id: WholeAskId) => void; readonly window: ReactNode } {
  const t = usePageWords()
  const words = useOrderWords()
  const [state, setState] = useState<Open | null>(null)
  const slot = useRef<{ readonly body: string; readonly key: string } | null>(null)
  const facts = { today: input.today, promise: input.promise, choices: input.choices, lines: input.lines }
  const ask = state ? wholeAskOf(state.id, state.draft, facts) : null
  const refused = (error: unknown) => {
    const refusal = productionAskRefusal(error)
    // A value the server names is said in its own words; everything else as the other asks say it.
    const own = isApiError(error) && error.kind === 'invalid' ? (error.issues[0]?.message ?? null) : null
    setState((now) => (now ? { ...now, busy: false, step: 'edit', problem: own ?? words.t(refusal.key) } : now))
    if (refusal.reread) input.onReread()
  }
  const send = async () => {
    if (!state || state.busy || !ask || 'missing' in ask) return
    setState({ ...state, busy: true, problem: null })
    try {
      if (state.step === 'edit') {
        const read = await fetchImpact(input.api, input.orderId, ask.body)
        const view = impactViewOf(ask.kind, read.impact, { seesPrices: input.seesPrices, fee: null, money: (minor) => words.money(minor, input.currency), sizesAsked: false })
        if (!goesAtOnce(state.id, view)) return setState((now) => (now ? { ...now, busy: false, step: 'impact', view } : now))
      }
      const body = JSON.stringify(ask.body)
      if (slot.current?.body !== body) slot.current = { body, key: newIdempotencyKey() }
      const { request } = await askRequest(input.api, input.orderId, ask.body, slot.current.key)
      slot.current = null
      setState(null)
      input.onSent(request)
    } catch (error) {
      refused(error)
    }
  }
  const own = ownAddressLines(input.lines)
  const blocked = state?.step === 'impact' && state.view?.headline.tone === 'danger' ? words.t(state.view.headline.key) : null
  return {
    open: (id) => {
      slot.current = null
      setState({ id, draft: EMPTY_WHOLE, step: 'edit', view: null, busy: false, problem: null })
    },
    window: state ? (
      <WholeAskWindow
        model={{
          id: state.id,
          number: input.number,
          state: input.rules.read ? 'ready' : input.rules.state === 'error' ? 'error' : 'loading',
          draft: state.draft,
          step: state.step,
          impact: state.view ? { state: 'ready', view: state.view } : null,
          busy: state.busy,
          held: state.busy ? words.t('held.busy') : !input.rules.read ? words.t('held.busy') : ask && 'missing' in ask ? t(ask.missing) : blocked,
          problem: state.problem,
          today: input.today,
          promise: input.promise,
          moved: state.id === 'DAY' ? daysMoved(state.draft.day, input.promise) : null,
          addresses: input.rules.read?.addresses ?? [],
          ownLines: own.length > 0 ? own.map((line) => line.seq).join(', ') : null,
          left: state.id === 'ADDRESS' ? leftAlready(input.lines) : 0,
        }}
        actions={{
          onDraft: (draft) => setState((now) => (now && !now.busy ? { ...now, draft, problem: null } : now)),
          onSend: () => void send(),
          onBack: () => {
            if (state.step === 'impact') return setState({ ...state, step: 'edit', view: null })
            setState(null)
            input.onBack()
          },
          onClose: () => setState((now) => (now?.busy ? now : null)),
          onRetry: input.onReread,
        }}
      />
    ) : null,
  }
}
